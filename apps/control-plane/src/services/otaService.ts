import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import YAML from 'yaml';
import type { OtaRelease, ReleaseStatus } from '@agentdesk/shared-types';
import { badRequest, conflict, notFound } from '../lib/errors.js';
import {
  compareVersions,
  isEligibleForRollout,
  isPathInside,
  sanitizeFileName,
} from '../lib/rollout.js';
import type { AppConfig } from '../config.js';
import type { DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

interface ReleaseRow {
  id: string;
  version: string;
  platform: string;
  channel: 'stable' | 'beta';
  release_notes: string;
  installer_object_key: string;
  blockmap_object_key: string;
  latest_yml_object_key: string;
  sha512: string;
  file_size_bytes: string | number;
  is_force_update: boolean;
  rollout_percentage: number;
  rollout_dept_ids: string[];
  status: ReleaseStatus;
  published_at: Date | null;
  created_at: Date;
}

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function basenameOf(key: string): string {
  return key.split('/').filter(Boolean).pop() ?? '';
}

export function mapRelease(row: ReleaseRow): OtaRelease {
  return {
    id: row.id,
    version: row.version,
    platform: row.platform,
    channel: row.channel,
    releaseNotes: row.release_notes,
    sha512: row.sha512.trim(),
    fileSizeBytes: Number(row.file_size_bytes),
    isForceUpdate: row.is_force_update,
    rolloutPercentage: row.rollout_percentage,
    rolloutDeptIds: row.rollout_dept_ids ?? [],
    status: row.status,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    installerName: basenameOf(row.installer_object_key),
    blockmapName: row.blockmap_object_key ? basenameOf(row.blockmap_object_key) : null,
  };
}

export interface UploadPart {
  filename: string;
  buffer: Buffer;
}

export interface CreateReleaseInput {
  version: string;
  channel: 'stable' | 'beta';
  releaseNotes?: string;
  installer: UploadPart;
  blockmap?: UploadPart;
  latestYml?: UploadPart;
}

export class OtaService {
  constructor(
    private readonly pool: DbPool,
    private readonly config: AppConfig,
  ) {}

  private releaseDir(version: string): string {
    return path.join(this.config.otaStorageDir, 'releases', version);
  }

  async create(
    input: CreateReleaseInput,
    actor: { id: string; name: string },
    ip?: string,
  ): Promise<OtaRelease> {
    if (!VERSION_RE.test(input.version)) {
      throw badRequest('VERSION_INVALID', '版本号必须符合 x.y.z 语义化格式');
    }
    if (input.channel !== 'stable' && input.channel !== 'beta') {
      throw badRequest('CHANNEL_INVALID', 'channel 只能是 stable 或 beta');
    }
    const installerName = sanitizeFileName(input.installer.filename);
    if (!installerName || !/\.(exe|msi|dmg|zip|AppImage)$/i.test(installerName)) {
      throw badRequest('INSTALLER_INVALID', '安装包文件名非法或类型不受支持');
    }
    const blockmapName = input.blockmap ? sanitizeFileName(input.blockmap.filename) : null;
    if (input.blockmap && !blockmapName) {
      throw badRequest('BLOCKMAP_INVALID', 'blockmap 文件名非法');
    }

    const sha512 = createHash('sha512').update(input.installer.buffer).digest('base64');
    const size = input.installer.buffer.length;

    if (input.latestYml) {
      let parsed: unknown;
      try {
        parsed = YAML.parse(input.latestYml.buffer.toString('utf8'));
      } catch {
        throw badRequest('LATEST_YML_INVALID', 'latest.yml 不是合法 YAML');
      }
      const doc = (parsed ?? {}) as {
        sha512?: unknown;
        files?: Array<{ url?: unknown; sha512?: unknown }>;
      };
      const expected = doc.files?.find((f) => f.url === installerName)?.sha512 ?? doc.sha512;
      if (typeof expected === 'string' && expected.trim() !== sha512) {
        throw badRequest('SHA512_MISMATCH', '安装包 SHA512 与 latest.yml 不一致', {
          expected: expected.trim(),
          actual: sha512,
        });
      }
    }

    const duplicates = await this.pool.query('SELECT 1 FROM ota_releases WHERE version=$1', [
      input.version,
    ]);
    if (duplicates.rowCount && duplicates.rowCount > 0) {
      throw conflict('VERSION_EXISTS', `OTA 版本 ${input.version} 已存在`);
    }

    const dir = this.releaseDir(input.version);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, installerName), input.installer.buffer);
    if (blockmapName && input.blockmap) {
      writeFileSync(path.join(dir, blockmapName), input.blockmap.buffer);
    }
    const latestYml = [
      `version: ${input.version}`,
      'files:',
      `  - url: ${installerName}`,
      `    sha512: ${sha512}`,
      `    size: ${size}`,
      `path: ${installerName}`,
      `sha512: ${sha512}`,
      `releaseDate: '${new Date().toISOString()}'`,
      '',
    ].join('\n');
    writeFileSync(path.join(dir, 'latest.yml'), latestYml, 'utf8');

    const rel = (name: string) => `releases/${input.version}/${name}`;
    const res = await this.pool.query<ReleaseRow>(
      `INSERT INTO ota_releases (
         version, platform, channel, release_notes, installer_object_key,
         blockmap_object_key, latest_yml_object_key, sha512, file_size_bytes,
         status, published_by
       ) VALUES ($1,'win32-x64',$2,$3,$4,$5,$6,$7,$8,'draft',$9)
       RETURNING *`,
      [
        input.version,
        input.channel,
        input.releaseNotes ?? '',
        rel(installerName),
        blockmapName ? rel(blockmapName) : '',
        rel('latest.yml'),
        sha512,
        size,
        actor.id,
      ],
    );
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'ota.upload',
      targetType: 'ota_release',
      targetId: res.rows[0]!.id,
      riskLevel: 'medium',
      detail: { version: input.version, channel: input.channel, sha512, size },
      ipAddress: ip,
    });
    return mapRelease(res.rows[0]!);
  }

  /**
   * Pull the latest GitHub Release of a repo and register the Windows installer
   * as an OTA release. This lets the company workstation fetch new builds from
   * GitHub without manually re-uploading files into the admin console.
   */
  async syncFromGitHub(
    input: { repo?: string | null; tag?: string | null; channel?: 'stable' | 'beta'; autoPublish?: boolean },
    actor: { id: string; name: string },
    ip?: string,
  ): Promise<{ created: boolean; release: OtaRelease; reason?: string }> {
    const repo = (input.repo ?? this.config.otaGithubRepo ?? '').trim();
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
      throw badRequest('GITHUB_REPO_INVALID', 'GitHub 仓库格式必须为 owner/name');
    }
    const tag = (input.tag ?? '').trim();
    if (tag && !/^[A-Za-z0-9._/-]+$/.test(tag)) {
      throw badRequest('GITHUB_TAG_INVALID', 'GitHub tag 含非法字符');
    }

    const headers: Record<string, string> = {
      accept: 'application/vnd.github+json',
      'user-agent': 'bluejay-control-plane',
      'x-github-api-version': '2022-11-28',
    };
    if (this.config.githubToken) headers.authorization = `Bearer ${this.config.githubToken}`;

    type GithubRelease = {
      tag_name?: string;
      body?: string;
      assets?: Array<{
        id?: number;
        name?: string;
        browser_download_url?: string;
        size?: number;
      }>;
    };
    const listUrl = tag
      ? `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`
      : `https://api.github.com/repos/${repo}/releases?per_page=15`;
    const metaRes = await fetch(listUrl, { headers, signal: AbortSignal.timeout(20_000) });
    if (!metaRes.ok) {
      throw badRequest('GITHUB_SYNC_FAILED', `GitHub Release 读取失败（HTTP ${metaRes.status}）`);
    }
    const payload = (await metaRes.json()) as GithubRelease | GithubRelease[];
    // Without an explicit tag, pick the newest release that actually carries an
    // installer (admin-only or docs-only releases are skipped).
    const candidates = Array.isArray(payload) ? payload : [payload];
    const meta =
      candidates.find((r) =>
        (r.assets ?? []).some(
          (a) => /\.(exe|msi)$/i.test(a.name ?? '') && !/\.blockmap$/i.test(a.name ?? ''),
        ),
      ) ?? candidates[0];
    if (!meta) {
      throw badRequest('GITHUB_NO_RELEASE', '该仓库没有可同步的 Release');
    }
    const assets = (meta.assets ?? []).filter(
      (a): a is { id?: number; name: string; browser_download_url: string; size?: number } =>
        Boolean(a.name && a.browser_download_url),
    );
    if (assets.length === 0) {
      throw badRequest('GITHUB_NO_ASSETS', '该 GitHub Release 不含可下载资产');
    }

    const ymlAsset = assets.find((a) => /^latest.*\.ya?ml$/i.test(a.name));
    const installerAsset = assets.find(
      (a) => /\.(exe|msi)$/i.test(a.name) && !/\.blockmap$/i.test(a.name),
    );
    if (!installerAsset) {
      throw badRequest('GITHUB_NO_INSTALLER', 'Release 中未找到 .exe / .msi 安装包');
    }
    if ((installerAsset.size ?? 0) > 500 * 1024 * 1024) {
      throw badRequest('INSTALLER_TOO_LARGE', '安装包超过 500 MB 上限');
    }
    const blockmapAsset = assets.find((a) => a.name === `${installerAsset.name}.blockmap`);

    const download = async (asset: {
      id?: number;
      name: string;
      browser_download_url: string;
    }) => {
      // Prefer the API asset endpoint: it works on networks where only
      // api.github.com is reachable (github.com itself may be blocked).
      const url = asset.id
        ? `https://api.github.com/repos/${repo}/releases/assets/${asset.id}`
        : asset.browser_download_url;
      const res = await fetch(url, {
        headers: {
          accept: 'application/octet-stream',
          'user-agent': 'bluejay-control-plane',
          ...(this.config.githubToken ? { authorization: `Bearer ${this.config.githubToken}` } : {}),
        },
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok) {
        throw badRequest('GITHUB_DOWNLOAD_FAILED', `下载 ${asset.name} 失败（HTTP ${res.status}）`);
      }
      return Buffer.from(await res.arrayBuffer());
    };

    let latestYml: UploadPart | undefined;
    let version = (meta.tag_name ?? '').trim().replace(/^v/i, '');
    if (ymlAsset) {
      latestYml = { filename: ymlAsset.name, buffer: await download(ymlAsset) };
      try {
        const parsed = YAML.parse(latestYml.buffer.toString('utf8')) as { version?: unknown };
        if (typeof parsed?.version === 'string' && parsed.version.trim()) {
          version = parsed.version.trim();
        }
      } catch {
        throw badRequest('LATEST_YML_INVALID', 'GitHub Release 中的 latest.yml 不是合法 YAML');
      }
    }
    if (!VERSION_RE.test(version)) {
      throw badRequest('VERSION_INVALID', `无法从 Release 解析合法版本号（得到 ${version || '空'}）`);
    }

    const existing = await this.pool.query<ReleaseRow>(
      'SELECT * FROM ota_releases WHERE version=$1',
      [version],
    );
    if (existing.rows[0]) {
      return {
        created: false,
        release: mapRelease(existing.rows[0]),
        reason: `版本 ${version} 已存在，跳过同步`,
      };
    }

    const installer: UploadPart = {
      filename: installerAsset.name,
      buffer: await download(installerAsset),
    };
    const blockmap: UploadPart | undefined = blockmapAsset
      ? { filename: blockmapAsset.name, buffer: await download(blockmapAsset) }
      : undefined;

    const release = await this.create(
      {
        version,
        channel: input.channel === 'beta' ? 'beta' : 'stable',
        releaseNotes: (meta.body ?? '').slice(0, 4000),
        installer,
        blockmap,
        latestYml,
      },
      actor,
      ip,
    );

    if (input.autoPublish) {
      const published = await this.updateRollout(
        release.id,
        { rolloutPercentage: 100, rolloutDeptIds: [], isForceUpdate: false },
        actor,
        ip,
      );
      await writeAudit(this.pool, {
        actorId: actor.id,
        actorName: actor.name,
        action: 'ota.github_sync',
        targetType: 'ota_release',
        targetId: release.id,
        riskLevel: 'high',
        detail: { repo, tag: meta.tag_name ?? tag, version, autoPublish: true },
        ipAddress: ip,
      });
      return { created: true, release: published };
    }

    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'ota.github_sync',
      targetType: 'ota_release',
      targetId: release.id,
      riskLevel: 'medium',
      detail: { repo, tag: meta.tag_name ?? tag, version, autoPublish: false },
      ipAddress: ip,
    });
    return { created: true, release };
  }

  async list(): Promise<OtaRelease[]> {
    const res = await this.pool.query<ReleaseRow>('SELECT * FROM ota_releases ORDER BY created_at DESC');
    return res.rows.map(mapRelease);
  }

  async updateRollout(
    id: string,
    input: { rolloutPercentage: number; rolloutDeptIds: string[]; isForceUpdate: boolean },
    actor: { id: string; name: string },
    ip?: string,
  ): Promise<OtaRelease> {
    const pct = Math.trunc(Number(input.rolloutPercentage));
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
      throw badRequest('ROLLOUT_INVALID', 'rolloutPercentage 必须在 0-100 之间');
    }
    const deptIds = input.rolloutDeptIds ?? [];
    if (deptIds.some((d) => !UUID_RE.test(d))) {
      throw badRequest('DEPARTMENT_ID_INVALID', 'rolloutDeptIds 含非法 UUID');
    }
    const res = await this.pool.query<ReleaseRow>(
      `UPDATE ota_releases
       SET rollout_percentage=$2,
           rollout_dept_ids=$3,
           is_force_update=$4,
           status = CASE WHEN $2 >= 100 THEN 'published'
                         WHEN $2 > 0 THEN 'rolling_out'
                         ELSE 'draft' END,
           published_at = CASE WHEN $2 > 0 AND published_at IS NULL THEN NOW() ELSE published_at END
       WHERE id=$1
       RETURNING *`,
      [id, pct, deptIds, Boolean(input.isForceUpdate)],
    );
    const row = res.rows[0];
    if (!row) throw notFound('OTA 版本不存在');
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'ota.rollout',
      targetType: 'ota_release',
      targetId: id,
      riskLevel: pct === 100 ? 'high' : 'medium',
      detail: { rolloutPercentage: pct, rolloutDeptIds: deptIds, isForceUpdate: input.isForceUpdate },
      ipAddress: ip,
    });
    return mapRelease(row);
  }

  async rollback(
    id: string,
    actor: { id: string; name: string },
    ip?: string,
  ): Promise<OtaRelease> {
    const res = await this.pool.query<ReleaseRow>(
      `UPDATE ota_releases SET status='rolled_back'
       WHERE id=$1 AND status IN ('rolling_out','published')
       RETURNING *`,
      [id],
    );
    let row = res.rows[0];
    if (!row) {
      const existing = await this.pool.query<ReleaseRow>('SELECT * FROM ota_releases WHERE id=$1', [id]);
      if (!existing.rows[0]) throw notFound('OTA 版本不存在');
      row = existing.rows[0];
      if (row.status === 'rolled_back') return mapRelease(row);
      throw conflict('ROLLBACK_NOT_ALLOWED', '仅已发布或灰度中的版本可回滚');
    }
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'ota.rollback',
      targetType: 'ota_release',
      targetId: id,
      riskLevel: 'high',
      detail: { version: row.version },
      ipAddress: ip,
    });
    return mapRelease(row);
  }

  async checkForDevice(input: {
    version?: string;
    deviceId?: string;
    departmentId?: string | null;
    channel?: 'stable' | 'beta';
  }): Promise<{
    available: boolean;
    version?: string;
    force?: boolean;
    downloadUrl?: string;
    sha512?: string;
  }> {
    const channel = input.channel === 'beta' ? 'beta' : 'stable';
    const res = await this.pool.query<ReleaseRow>(
      `SELECT * FROM ota_releases
       WHERE channel=$1 AND status IN ('rolling_out','published') AND rollout_percentage > 0`,
      [channel],
    );
    const candidates = res.rows.filter((row) => {
      if (input.version && compareVersions(row.version, input.version) <= 0) return false;
      return isEligibleForRollout({
        deviceId: input.deviceId ?? null,
        departmentId: input.departmentId ?? null,
        rolloutPercentage: row.rollout_percentage,
        rolloutDeptIds: row.rollout_dept_ids ?? [],
      });
    });
    candidates.sort((a, b) => compareVersions(b.version, a.version));
    const best = candidates[0];
    if (!best) return { available: false };
    return {
      available: true,
      version: best.version,
      force: best.is_force_update,
      downloadUrl: `/api/ota/${basenameOf(best.installer_object_key)}`,
      sha512: best.sha512.trim(),
    };
  }

  async latestForDevice(input: {
    deviceId?: string;
    departmentId?: string | null;
    channel?: 'stable' | 'beta';
  }): Promise<ReleaseRow | null> {
    const channel = input.channel === 'beta' ? 'beta' : 'stable';
    const res = await this.pool.query<ReleaseRow>(
      `SELECT * FROM ota_releases
       WHERE channel=$1 AND status IN ('rolling_out','published') AND rollout_percentage > 0`,
      [channel],
    );
    const candidates = res.rows.filter((row) =>
      isEligibleForRollout({
        deviceId: input.deviceId ?? null,
        departmentId: input.departmentId ?? null,
        rolloutPercentage: row.rollout_percentage,
        rolloutDeptIds: row.rollout_dept_ids ?? [],
      }),
    );
    candidates.sort((a, b) => compareVersions(b.version, a.version));
    return candidates[0] ?? null;
  }

  renderLatestYml(row: ReleaseRow): string {
    const installerName = basenameOf(row.installer_object_key);
    const releaseDate = row.published_at ?? row.created_at;
    return [
      `version: ${row.version}`,
      'files:',
      `  - url: ${installerName}`,
      `    sha512: ${row.sha512.trim()}`,
      `    size: ${Number(row.file_size_bytes)}`,
      `path: ${installerName}`,
      `sha512: ${row.sha512.trim()}`,
      `releaseDate: '${new Date(releaseDate).toISOString()}'`,
      '',
    ].join('\n');
  }

  async resolveFile(
    file: string,
  ): Promise<{ absolutePath: string; filename: string; contentType: string }> {
    const safe = sanitizeFileName(file);
    if (!safe) throw badRequest('FILE_NAME_INVALID', '非法的文件名');
    const res = await this.pool.query<ReleaseRow>(
      `SELECT * FROM ota_releases
       WHERE regexp_replace(installer_object_key, '^.*/', '') = $1
          OR regexp_replace(blockmap_object_key, '^.*/', '') = $1
       ORDER BY created_at DESC LIMIT 1`,
      [safe],
    );
    const row = res.rows[0];
    if (!row) throw notFound('OTA 文件不存在');
    const installer = basenameOf(row.installer_object_key) === safe;
    const key = installer ? row.installer_object_key : row.blockmap_object_key;
    const absolutePath = path.resolve(this.config.otaStorageDir, ...key.split('/'));
    if (!isPathInside(this.config.otaStorageDir, absolutePath)) {
      throw badRequest('PATH_TRAVERSAL_BLOCKED', '文件路径越界');
    }
    if (!existsSync(absolutePath)) throw notFound('OTA 文件不存在');
    const real = realpathSync(absolutePath);
    if (!isPathInside(realpathSync(this.config.otaStorageDir), real)) {
      throw badRequest('PATH_TRAVERSAL_BLOCKED', '文件路径越界');
    }
    const contentType = safe.endsWith('.yml')
      ? 'text/yaml; charset=utf-8'
      : 'application/octet-stream';
    return { absolutePath: real, filename: safe, contentType };
  }
}
