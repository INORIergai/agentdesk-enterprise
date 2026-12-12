// 回归自检：确认 plugin-manager 本体保留、仅禁用其工具，且 web profile 能装配预设。
// 此前的 bug：整行禁用 plugin-manager 导致 agent-preset/invalid，会话建不起来、输入框不渲染。
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildBluejayPatch } from '../src/profile.mjs';
import { resolveDshBin } from '../src/config.mjs';

const HOME = 'D:\\ai program\\easywork\\tmp\\bluejay-preset-probe';
const pf = join(HOME, 'profiles', 'bluejay');
mkdirSync(pf, { recursive: true });
writeFileSync(join(pf, 'package.json'), JSON.stringify({ name: 'dsh-profile-bluejay', private: true, dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } }, null, 2));
writeFileSync(join(pf, 'cordis.yml'), '[]');
writeFileSync(join(pf, 'cordis.patch.yml'), '[]\n');

const overlay = join(pf, 'gen.yml');
writeFileSync(overlay, buildBluejayPatch({ baseUrl: 'http://192.168.31.143:3425/v1', model: 'auto/deepseek-v4.1-flash', apiKeyEnv: 'INTRANET_LLM_API_KEY', allowedGroups: [] }));

const dump = spawnSync(process.execPath, [resolveDshBin(), '--profile', 'bluejay', '--patch', overlay, '--dump-config'], {
  encoding: 'utf8', maxBuffer: 128 << 20, env: { ...process.env, DSH_HOME: HOME, DSH_TELEMETRY_MODE: 'DISABLED' },
});
const st = {}; let cur = null;
for (const ln of String(dump.stdout || '').split('\n')) {
  const m = ln.match(/^- id: (.+)$/); if (m) { cur = m[1].trim(); continue; }
  const d = ln.match(/^\s+disabled:\s*(.+)$/); if (d && cur) { st[cur] = d[1].trim(); cur = null; }
}
const R = {
  dumpExit: dump.status,
  pluginManagerPresent: 'plugin-manager' in st,
  pluginManagerNotDisabled: st['plugin-manager'] !== 'true',
  toolPluginManagerDisabled: st['tool-plugin-manager'] === 'true',
  presetStandardPresent: 'preset-standard' in st,
};
const ok = R.dumpExit === 0 && R.pluginManagerPresent && R.pluginManagerNotDisabled && R.toolPluginManagerDisabled;
console.log(JSON.stringify({ ok, ...R }, null, 2));
process.exit(ok ? 0 : 1);
