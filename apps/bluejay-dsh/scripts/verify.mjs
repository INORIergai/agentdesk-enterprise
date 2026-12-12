// Bluejay step-1 自检：dump-config 断言零外链 / 工具全禁用 / 内网模型 / 官方品牌已禁用。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveDshBin, resolveDshHome, llmDefaults, brandEnv } from '../src/config.mjs';
import { buildBluejayPatch, findExternalHosts, DSH_TOOL_GROUPS } from '../src/profile.mjs';

const homeArgs = process.argv.includes('--home') ? process.argv[process.argv.indexOf('--home') + 1] : 'verify';
const DSH_HOME = process.env.BLUEJAY_DSH_HOME || resolveDshHome(homeArgs);
const profileDir = join(DSH_HOME, 'profiles', 'bluejay');
mkdirSync(profileDir, { recursive: true });

// 1) 材料化 profile（bundles = dsh-base + dsh-web-app）
const pkgPath = join(profileDir, 'package.json');
writeFileSync(pkgPath, JSON.stringify({
  name: 'dsh-profile-bluejay', private: true, dependencies: {},
  dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } },
}, null, 2));
writeFileSync(join(profileDir, 'cordis.yml'), '# dsh profile root — empty; tree composed from bundles + patches.\n[]\n');
writeFileSync(join(profileDir, 'pnpm-workspace.yaml'), 'packages:\n  - .\nnodeLinker: hoisted\n');

// 2) 生成 overlay
const llm = llmDefaults();
const patch = buildBluejayPatch({ ...llm, allowedGroups: [] });
const overlay = join(profileDir, 'bluejay.generated.yml');
writeFileSync(overlay, patch);

// 3) dump-config
const r = spawnSync(process.execPath, [
  resolveDshBin(), '--profile', 'bluejay', '--patch', overlay, '--dump-config',
], {
  cwd: APP_ROOT_CWD(), encoding: 'utf8', maxBuffer: 128 * 1024 * 1024,
  env: { ...process.env, DSH_HOME, DSH_TELEMETRY_MODE: 'DISABLED', ...brandEnv() },
});
function APP_ROOT_CWD() { return join(process.cwd()); }
const out = (r.stdout || '') + (r.stderr || '');
if (r.status !== 0) { console.log(JSON.stringify({ ok: false, stage: 'dump', status: r.status, tail: out.slice(-1500) }, null, 2)); process.exit(1); }

// 4) 解析
const externalHosts = findExternalHosts(out);
const lines = out.split('\n');
const toolState = {};
let currentId = null;
for (const ln of lines) {
  const m = ln.match(/^- id: (.+)$/);
  if (m) { currentId = m[1].trim(); continue; }
  if (!currentId) continue;
  const d = ln.match(/^\s+disabled:\s*(.+)$/);
  if (d) { toolState[currentId] = d[1].trim(); currentId = null; }
}
const allToolIds = Object.values(DSH_TOOL_GROUPS).flat();
const presentToolIds = allToolIds.filter((id) => id in toolState);
const toolLeaks = presentToolIds.filter((id) => toolState[id] !== 'true');
const missingIds = allToolIds.filter((id) => !(id in toolState));
const brandDisabled = toolState['ui-brand-official'] === 'true';
const providerIntranet = /provider:\s*intranet/.test(out) || /model:\s*'?auto\/deepseek-v4.1-flash'?/.test(out);

const result = {
  ok: externalHosts.length === 0 && toolLeaks.length === 0 && brandDisabled && providerIntranet,
  presentToolIds,
  externalHosts,
  toolLeaks,
  missingIds,
  brandDisabled,
  providerIntranet,
  home: DSH_HOME,
};
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 2);
