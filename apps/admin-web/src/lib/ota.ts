import type { OtaRelease } from '@agentdesk/shared-types';

/** OTA 发布相关的纯逻辑：灰度边界、latest.yml 解析与 SHA512 校验。 */

export function clampRollout(input: number | string): number {
  const n = typeof input === 'number' ? input : Number.parseFloat(input);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, Math.round(n)));
}

export function rolloutLabel(pct: number): string {
  const v = clampRollout(pct);
  if (v === 0) return '已暂停放量';
  if (v === 100) return '全量发布';
  return `灰度 ${v}%`;
}

export function rolloutTone(pct: number): 'muted' | 'accent' | 'success' {
  const v = clampRollout(pct);
  if (v === 0) return 'muted';
  if (v === 100) return 'success';
  return 'accent';
}

const SEMVER_RE = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

export function isSemverVersion(version: string): boolean {
  return SEMVER_RE.test(version.trim());
}

export function normalizeVersion(version: string): string {
  return version.trim().replace(/^v/i, '');
}

export function validateInstallerName(name: string): string | null {
  if (!name) return '请选择安装包文件';
  if (!/\.(exe|msi)$/i.test(name)) return '安装包必须是 .exe 或 .msi';
  return null;
}

export function validateBlockmapName(name: string): string | null {
  if (!name) return null;
  if (!/\.blockmap$/i.test(name)) return '差分块文件必须以 .blockmap 结尾';
  return null;
}

export function validateLatestYmlName(name: string): string | null {
  if (!name) return '请选择 latest.yml';
  if (!/^latest\.ya?ml$/i.test(name)) return '清单文件名必须为 latest.yml';
  return null;
}

export interface LatestYmlFile {
  url: string;
  sha512?: string;
  size?: number;
}

export interface ParsedLatestYml {
  version: string | null;
  path: string | null;
  files: LatestYmlFile[];
}

/**
 * 解析 electron-updater 的 latest.yml（不引入 YAML 依赖）。
 * 只关心 version / path / files[].url|sha512|size，容忍未知字段与注释。
 */
export function parseLatestYml(text: string): ParsedLatestYml {
  const result: ParsedLatestYml = { version: null, path: null, files: [] };
  const lines = text.split(/\r?\n/);
  let inFiles = false;
  let current: LatestYmlFile | null = null;

  const unquote = (v: string) => v.trim().replace(/^["']|["']$/g, '');

  for (const rawLine of lines) {
    const line = rawLine.replace(/\s+#.*$/, '');
    if (!line.trim() || /^\s*#/.test(line)) continue;

    if (/^files\s*:/.test(line)) {
      inFiles = true;
      continue;
    }
    if (/^\S/.test(line)) {
      if (inFiles) {
        inFiles = false;
        current = null;
      }
      const m = /^([A-Za-z]+)\s*:\s*(.*)$/.exec(line);
      if (m) {
        if (m[1] === 'version') result.version = unquote(m[2]) || null;
        if (m[1] === 'path') result.path = unquote(m[2]) || null;
      }
      continue;
    }

    if (!inFiles) continue;
    const urlMatch = /^\s*-\s+url\s*:\s*(.+)$/.exec(line);
    if (urlMatch) {
      current = { url: unquote(urlMatch[1]) };
      result.files.push(current);
      continue;
    }
    if (!current) continue;
    const shaMatch = /^\s+sha512\s*:\s*(.+)$/.exec(line);
    if (shaMatch) current.sha512 = unquote(shaMatch[1]);
    const sizeMatch = /^\s+size\s*:\s*(\d+)\s*$/.exec(line);
    if (sizeMatch) current.size = Number(sizeMatch[1]);
  }

  return result;
}

export type DigestFn = (bytes: ArrayBuffer) => Promise<ArrayBuffer>;

const defaultDigest: DigestFn = async (bytes) => {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('当前环境不支持 WebCrypto SHA-512');
  return subtle.digest('SHA-512', bytes);
};

export function toBase64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    binary += String.fromCharCode(...view.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export interface ShaCheckResult {
  status: 'match' | 'mismatch' | 'unverifiable';
  expected?: string;
  actual?: string;
  message: string;
  sizeMatches?: boolean;
}

/**
 * 用 latest.yml 中声明的 sha512 校验本地安装包。
 * 状态：match 一致；mismatch 不一致（阻断提交）；unverifiable 清单缺少 sha512 或无法计算。
 */
export async function verifyInstallerSha(
  installer: { name: string; bytes: ArrayBuffer },
  ymlText: string,
  digest: DigestFn = defaultDigest,
): Promise<ShaCheckResult> {
  let parsed: ParsedLatestYml;
  try {
    parsed = parseLatestYml(ymlText);
  } catch {
    return { status: 'unverifiable', message: 'latest.yml 无法解析' };
  }

  const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;
  const entry =
    parsed.files.find((f) => baseName(f.url) === installer.name) ??
    (parsed.files.length === 1 ? parsed.files[0] : undefined);

  if (!entry) {
    return { status: 'unverifiable', message: 'latest.yml 中未找到与该安装包匹配的文件条目' };
  }
  if (!entry.sha512) {
    return { status: 'unverifiable', message: 'latest.yml 缺少 sha512 字段，无法校验' };
  }

  let actual: string;
  try {
    actual = toBase64(await digest(installer.bytes));
  } catch (err) {
    return {
      status: 'unverifiable',
      message: `无法计算 SHA512：${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const sizeMatches =
    entry.size === undefined ? undefined : entry.size === installer.bytes.byteLength;

  if (actual === entry.sha512) {
    return {
      status: 'match',
      expected: entry.sha512,
      actual,
      sizeMatches,
      message: 'SHA512 与 latest.yml 声明一致',
    };
  }
  return {
    status: 'mismatch',
    expected: entry.sha512,
    actual,
    sizeMatches,
    message: 'SHA512 与 latest.yml 不一致，安装包可能被篡改或清单不匹配',
  };
}

export function latestYmlVersionMismatch(ymlText: string, version: string): string | null {
  const parsed = parseLatestYml(ymlText);
  if (!parsed.version) return null;
  if (normalizeVersion(parsed.version) !== normalizeVersion(version)) {
    return `latest.yml 声明版本 ${parsed.version} 与表单版本 ${version} 不一致`;
  }
  return null;
}

export type ReleaseStatusCode = OtaRelease['status'];

export function releaseStatusLabel(status: ReleaseStatusCode): string {
  switch (status) {
    case 'rolling_out':
      return '灰度中';
    case 'published':
      return '已全量发布';
    case 'rolled_back':
      return '已回滚';
    default:
      return '草稿';
  }
}

export interface ReleaseFormInput {
  version: string;
  channel: 'stable' | 'beta';
  releaseNotes: string;
  rolloutPercentage: number;
  isForceUpdate: boolean;
  installerName: string;
  latestYmlName: string;
  blockmapName: string;
}

export function validateReleaseForm(form: ReleaseFormInput): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.version.trim()) {
    errors.version = '请填写版本号';
  } else if (!isSemverVersion(form.version)) {
    errors.version = '版本号需为 semver，例如 1.3.1 或 v1.3.1';
  }
  if (!form.releaseNotes.trim()) {
    errors.releaseNotes = '请填写更新日志';
  } else if (form.releaseNotes.length > 500) {
    errors.releaseNotes = '更新日志不得超过 500 字';
  }
  const installerError = validateInstallerName(form.installerName);
  if (installerError) errors.installer = installerError;
  const ymlError = validateLatestYmlName(form.latestYmlName);
  if (ymlError) errors.latestYml = ymlError;
  const blockmapError = validateBlockmapName(form.blockmapName);
  if (blockmapError) errors.blockmap = blockmapError;
  if (form.channel !== 'stable' && form.channel !== 'beta') {
    errors.channel = '通道必须为 stable 或 beta';
  }
  return errors;
}
