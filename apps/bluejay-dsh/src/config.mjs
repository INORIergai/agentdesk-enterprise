/**
 * 运行时环境解析：DSH CLI、每用户 DSH_HOME、模型网关参数。
 * 多用户形态 = A（每用户独立 DSH 进程 + 独立 DSH_HOME）。
 */
import { existsSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = resolve(fileURLToPath(new URL('.', import.meta.url))); // .../apps/bluejay-dsh/src
export const APP_ROOT = resolve(HERE, '..'); // .../apps/bluejay-dsh

/** 定位 dsh CLI 的 bin.js：显式 env → 本包依赖 → 仓库内 PoC（仅开发回退）。 */
export function resolveDshBin() {
  const candidates = [];
  if (process.env.BLUEJAY_DSH_BIN) candidates.push(process.env.BLUEJAY_DSH_BIN);
  candidates.push(join(APP_ROOT, 'node_modules/@deepseek-ai/dsh/lib/bin.js'));
  candidates.push(resolve(APP_ROOT, '../../tmp/dsh-probe/node_modules/@deepseek-ai/dsh/lib/bin.js'));
  for (const c of candidates) if (existsSync(c)) return c;
  throw new Error('找不到 dsh CLI。请在 apps/bluejay-dsh 执行 pnpm install，或设置 BLUEJAY_DSH_BIN。');
}

/** 每用户独立 DSH_HOME。默认 %LOCALAPPDATA%/Bluejay/dsh-home/<user>。 */
export function resolveDshHome(user) {
  if (process.env.BLUEJAY_DSH_HOME) return resolve(process.env.BLUEJAY_DSH_HOME);
  const u = sanitize(user || userInfo().username || 'default');
  const root = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  return join(root, 'Bluejay', 'dsh-home', u);
}

function sanitize(s) { return String(s).replace(/[^A-Za-z0-9._-]/g, '_'); }

/** 模型网关参数（内网默认可被环境变量覆盖）。 */
export function llmDefaults() {
  return {
    baseUrl: process.env.BLUEJAY_LLM_BASE_URL || 'http://192.168.31.143:3425/v1',
    model: process.env.BLUEJAY_LLM_MODEL || 'auto/deepseek-v4.1-flash',
    apiKeyEnv: 'INTRANET_LLM_API_KEY',
    contextWindow: 128000,
  };
}

/** 品牌：构建 profile 与浏览器标题（不做 slot 插件时的保底）。 */
export function brandEnv() {
  return {
    DSH_CLIENT_BUILD_PROFILE: process.env.DSH_CLIENT_BUILD_PROFILE || 'bluejay',
    DSH_CLIENT_TITLE: process.env.DSH_CLIENT_TITLE || 'Bluejay',
  };
}
