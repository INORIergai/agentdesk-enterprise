import { existsSync } from 'node:fs';
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import type { UserProfile } from '@agentdesk/shared-types';
import type { AppConfig } from '../config.js';
import type { DbPool } from '../db/pool.js';
import { writeAudit } from '../db/audit.js';

/** 已解析的、可直接用于调用 LLM 网关的有效配置（apiKey 可能来自数据库或环境变量）。 */
export interface ResolvedLlm {
  baseUrl: string | null;
  apiKey: string | null;
  model: string;
  source: 'database' | 'env' | 'none';
}

/** 面向浏览器的脱敏视图：永不包含 API Key 明文，仅给出是否已配置与尾部提示。 */
export interface PublicLlmSettings {
  baseUrl: string | null;
  model: string;
  apiKeyConfigured: boolean;
  apiKeyHint: string | null;
  source: 'database' | 'env' | 'none';
}

export interface LlmSettingsInput {
  baseUrl?: string | null;
  model?: string;
  /** undefined=保持不变；null 或空串=清除；其他=写入新密钥 */
  apiKey?: string | null;
}

export interface LlmTestResult {
  ok: boolean;
  status: number | null;
  message: string;
  latencyMs: number;
}

const KEY_BASE_URL = 'llm.base_url';
const KEY_MODEL = 'llm.model';
const KEY_API_KEY = 'llm.api_key';

/**
 * 运行期设置服务：管理端可在线配置模型网关（地址 / 模型 / API Key），无需改 .env。
 * 安全约束：
 *  - API Key 使用 AES-256-GCM 加密后入库，密钥由 MANDATE_HMAC_SECRET 派生；
 *  - 任何接口、日志都不会回传明文，仅返回“是否已配置 + 末四位提示”；
 *  - 明文仅在控制面进程内用于出站调用。
 */
export class SettingsService {
  constructor(
    private readonly pool: DbPool,
    private readonly config: AppConfig,
  ) {}

  private cipherKey(): Buffer {
    // 从服务端独有密钥派生稳定密钥；更换 MANDATE_HMAC_SECRET 会使旧密文失效（需重新填写 Key）。
    return scryptSync(this.config.mandateHmacSecret, 'agentdesk:llm-settings:v1', 32);
  }

  private encrypt(plain: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.cipherKey(), iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
  }

  private decrypt(payload: string): string | null {
    try {
      const parts = payload.split(':');
      if (parts.length !== 4 || parts[0] !== 'v1') return null;
      const [, ivB64, tagB64, encB64] = parts;
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.cipherKey(),
        Buffer.from(ivB64!, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(tagB64!, 'base64'));
      const out = Buffer.concat([
        decipher.update(Buffer.from(encB64!, 'base64')),
        decipher.final(),
      ]);
      return out.toString('utf8');
    } catch {
      return null;
    }
  }

  private async loadRaw(): Promise<Record<string, string>> {
    const res = await this.pool.query<{ key: string; value: string }>(
      "SELECT key, value FROM app_settings WHERE key LIKE 'llm.%'",
    );
    const map: Record<string, string> = {};
    for (const row of res.rows) map[row.key] = row.value;
    return map;
  }

  /** 解析出站调用所需的有效配置：数据库覆盖优先，其次环境变量。 */
  async resolveLlm(): Promise<ResolvedLlm> {
    const raw = await this.loadRaw();
    const hasDb = Object.keys(raw).length > 0;
    const baseUrl =
      raw[KEY_BASE_URL] !== undefined ? raw[KEY_BASE_URL]!.trim() || null : this.config.llmBaseUrl;
    const model =
      (raw[KEY_MODEL] ?? '').trim() || this.config.llmModel || 'internal-fast';
    let apiKey: string | null;
    if (raw[KEY_API_KEY] !== undefined) {
      apiKey = raw[KEY_API_KEY] ? this.decrypt(raw[KEY_API_KEY]) : null;
    } else {
      apiKey = this.config.llmApiKey;
    }
    const source: ResolvedLlm['source'] = hasDb
      ? 'database'
      : this.config.llmBaseUrl
        ? 'env'
        : 'none';
    return { baseUrl, apiKey, model, source };
  }

  /**
   * 出站调用专用：在容器内把指向宿主机 LAN/loopback 的地址改写为 host.docker.internal。
   * 只用于控制面自己的模型调用；下发给客户端的策略仍使用 resolveLlm 原值。
   * 可用 BLUEJAY_LLM_CONTAINER_HOST 覆盖目标主机名。
   */
  async resolveLlmForEgress(): Promise<ResolvedLlm> {
    const resolved = await this.resolveLlm();
    return { ...resolved, baseUrl: normalizeEgressBaseUrl(resolved.baseUrl) };
  }

  async publicLlm(): Promise<PublicLlmSettings> {
    const resolved = await this.resolveLlm();
    return {
      baseUrl: resolved.baseUrl,
      model: resolved.model,
      apiKeyConfigured: Boolean(resolved.apiKey),
      apiKeyHint: resolved.apiKey ? `••••${resolved.apiKey.slice(-4)}` : null,
      source: resolved.source,
    };
  }

  private async upsert(key: string, value: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, value],
    );
  }

  private async remove(key: string): Promise<void> {
    await this.pool.query('DELETE FROM app_settings WHERE key = $1', [key]);
  }

  async updateLlm(actor: UserProfile, input: LlmSettingsInput, ip?: string): Promise<PublicLlmSettings> {
    if (input.baseUrl !== undefined) {
      await this.upsert(KEY_BASE_URL, (input.baseUrl ?? '').trim());
    }
    if (input.model !== undefined) {
      await this.upsert(KEY_MODEL, input.model.trim());
    }
    let keyAction: 'set' | 'cleared' | 'unchanged' = 'unchanged';
    if (input.apiKey !== undefined) {
      const trimmed = (input.apiKey ?? '').trim();
      if (trimmed) {
        await this.upsert(KEY_API_KEY, this.encrypt(trimmed));
        keyAction = 'set';
      } else {
        await this.remove(KEY_API_KEY);
        keyAction = 'cleared';
      }
    }
    await writeAudit(this.pool, {
      actorId: actor.id,
      actorName: actor.name,
      action: 'settings.llm.update',
      targetType: 'settings',
      targetId: 'llm',
      riskLevel: 'high',
      detail: {
        baseUrl: input.baseUrl !== undefined ? (input.baseUrl ?? '').trim() || null : 'unchanged',
        model: input.model ?? 'unchanged',
        apiKey: keyAction,
      },
      ipAddress: ip,
    });
    return this.publicLlm();
  }

  /** 轻量连通性探测：向 {baseUrl}/models 发起 GET（带 Authorization），用于管理端“测试连接”。 */
  async testLlm(): Promise<LlmTestResult> {
    // 与管理端展示的地址可能不同：容器内会归一到 host.docker.internal，
    // 否则「测试连接」会在容器部署下永远失败。
    const resolved = await this.resolveLlmForEgress();
    if (!resolved.baseUrl) {
      return { ok: false, status: null, message: '尚未配置模型网关地址（可先用 Mock 模式本地演示）', latencyMs: 0 };
    }
    const url = `${resolved.baseUrl.replace(/\/$/, '')}/models`;
    const started = Date.now();
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: resolved.apiKey ? { authorization: `Bearer ${resolved.apiKey}` } : {},
        signal: AbortSignal.timeout(8000),
      });
      const latencyMs = Date.now() - started;
      if (res.ok) {
        return { ok: true, status: res.status, message: '模型网关连通正常', latencyMs };
      }
      return {
        ok: false,
        status: res.status,
        message: `网关返回 HTTP ${res.status}${res.status === 401 || res.status === 403 ? '（API Key 可能无效）' : ''}`,
        latencyMs,
      };
    } catch (err) {
      const cause = (err as { cause?: { code?: string } }).cause?.code;
      const detail = cause ? `${(err as Error).message} / ${cause}` : (err as Error).message;
      return {
        ok: false,
        status: null,
        message: `无法连接模型网关（${url}）：${detail}`,
        latencyMs: Date.now() - started,
      };
    }
  }
}

/**
 * 容器内出口地址归一：宿主 LAN / loopback 地址在容器里不可达（防火墙拒绝），
 * Docker Desktop 提供 host.docker.internal 到宿主回环的映射。非容器环境原样返回。
 */
export function normalizeEgressBaseUrl(url: string | null): string | null {
  if (!url) return url;
  if (!existsSync('/.dockerenv')) return url;
  const target = process.env.BLUEJAY_LLM_CONTAINER_HOST || 'host.docker.internal';
  try {
    const u = new URL(url);
    const h = u.hostname;
    const loopback = h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
    const private_ = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
    if (!loopback && !private_) return url;
    if (h === target) return url;
    u.hostname = target;
    return u.toString().replace(/\/$/, '');
  } catch {
    return url;
  }
}
