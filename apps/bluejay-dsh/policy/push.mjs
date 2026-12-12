/**
 * 策略下发到实例：网关按账号解析有效策略 → 写入该用户实例 profile 的策略补丁文件。
 *
 * 生效机制：
 *   - 重写 profiles/<name>/bluejay.policy.yml（只含策略推导出的工具面）
 *   - DSH web profile 的 hmr 条目默认启用（config.root: []），监听 profile 目录与用户 patch，
 *     文件变化后自动重新组合 → 无需重启实例。
 *   - 未启用 HMR 的组合（headless/sdk）在下次启动时加载即生效。
 * 幂等：内容未变化则不写，避免无谓重载。
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DSH_TOOL_GROUPS, PERMANENTLY_DENIED_GROUPS, policyToolGroups } from '../src/profile.mjs';

// HMR 只监听 profile 的 cordis.patch.yml 与 $DSH_HOME/cordis.patch.yml；
// 因此策略必须写进 cordis.patch.yml 才能热生效。
const POLICY_FILE = 'cordis.patch.yml';

export function policyFileFor(dshHome, profileName = 'bluejay') {
  return join(dshHome, 'profiles', profileName, POLICY_FILE);
}

/** 只输出工具面的补丁：白名单外一律禁用，web/plugin_manager 永禁。 */
export function buildPolicyOnlyPatch(allowedGroups) {
  const allow = new Set((allowedGroups || []).filter((g) => !PERMANENTLY_DENIED_GROUPS.includes(g)));
  const L = ['# 由 policy/push.mjs 生成（运行时策略下发），请勿手改。', '# 仅工具面：白名单外一律禁用。'];
  for (const [group, ids] of Object.entries(DSH_TOOL_GROUPS)) {
    const on = allow.has(group);
    for (const id of ids) { L.push('- id: ' + id); L.push('  disabled: ' + (on ? 'false' : 'true')); }
  }
  L.push('');
  return L.join('\n');
}

/** 写策略到 profile 的 cordis.patch.yml（保留非 Bluejay 段落）。 */
export function writePolicyFile(dshHome, policy, profileName = 'bluejay') {
  const file = policyFileFor(dshHome, profileName);
  const groups = policyToolGroups(policy);
  const block = buildPolicyOnlyPatch(groups);
  mkdirSync(dirname(file), { recursive: true });
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const next = mergeBlock(prev, block);
  if (prev === next) return { changed: false, file, groups };
  writeFileSync(file, next);
  return { changed: true, file, groups, digest: createHash('sha256').update(next).digest('hex').slice(0, 12) };
}

const BEGIN = '# >>> bluejay policy (managed) >>>';
const END = '# <<< bluejay policy <<<';

/**
 * 生成受管内容。cordis.patch.yml 是 Bluejay 专属补丁层（模板为 `[]`），
 * 因此整体接管：识别并去掉空数组文档与既有受管块，再输出单一受管块。
 */
export function mergeBlock(prev, block) {
  const wrapped = BEGIN + '\n' + block + END + '\n';
  if (prev == null) return wrapped;
  const i = prev.indexOf(BEGIN), j = prev.indexOf(END);
  if (i >= 0 && j > i) return prev.slice(0, i) + wrapped + prev.slice(j + END.length + 1);
  // 去掉纯空文档标记（如模板里的 `[]`），避免与列表块形成两个 YAML 文档
  const stripped = prev
    .split('\n')
    .filter((line) => line.trim() !== '[]')
    .join('\n');
  const rest = stripped.replace(/\s*$/, '');
  return (rest ? rest + '\n' : '') + wrapped;
}

/** 批量下发到多个实例 home。 */
export function pushPolicies(targets) {
  return targets.map((t) => ({ home: t.home, ...writePolicyFile(t.home, t.policy, t.profile || 'bluejay') }));
}
