/**
 * DSH profile patch 生成器（M1）。
 *
 * 目标：在不改 DSH 源码的前提下，用一份 patch 满足三条红线——
 *   1. 零外链：遥测 / 账号 / 远程访问 / 插件市场 / 推荐 全部 disabled；
 *   2. 工具面收敛：只放行白名单内的工具，其余一律 disabled；
 *   3. 模型走内网网关：apiKeyEnv 引用凭证，明文不进配置文件。
 *
 * 重要：patch 是「整行替换 config」，只写 disabled 会把原 config 丢掉，
 * 因此带 config 的行必须写全 name 与 config（实测踩过这个坑）。
 *
 * 行 id 取自 `dsh --profile sdk --dump-config` 的真实输出（0.2.2-rc.5）。
 */

/**
 * 能力分组 → DSH patch 行 id。
 * 注意 tool-fs 同时提供 read/write/edit，无法只放行其中之一；
 * 因此 M1 只读阶段必须整组禁用，M4 写阶段才整组放行。
 */
export const DSH_TOOL_GROUPS: Record<string, string[]> = {
  /** 读写编辑同一插件，无法拆分 */
  fs: ['tool-fs'],
  fs_search: ['tool-fs-search'],
  pwsh: ['tool-pwsh'],
  bash: ['tool-bash'],
  web: ['tool-web'],
  present: ['present'],
  ask_user: ['tool-ask-user'],
  todo: ['tool-todo'],
  skill: ['tool-skill'],
  subagent: ['tool-subagent', 'tool-subagent-control', 'tool-subagent-fork', 'tool-agent-team'],
  workflow: ['tool-workflow'],
  schedule: ['tool-schedule'],
  goal: ['tool-goal'],
  jobs: ['tool-jobs'],
  working_directory: ['tool-working-directory'],
  office: ['tool-office', 'workspace-dependencies', 'skill-office'],
  plugin_manager: ['plugin-manager', 'tool-plugin-manager'],
};

/**
 * 无论白名单怎么配都永久禁用的分组：出站网络与插件安装会破坏内网红线。
 * web = web_fetch（可访问公网）；plugin_manager 可执行 pnpm 安装脚本。
 */
export const PERMANENTLY_DENIED_GROUPS = ['web', 'plugin_manager'] as const;

/** M1 只读对话阶段：工具全禁用，模型只能对话，不能产生任何副作用。 */
export const M1_ALLOWED_GROUPS: string[] = [];

/** patch 中「非工具」但必须显式关闭的行（零外链）。 */
export const ZERO_EGRESS_ROWS: Array<{ id: string; name: string; config?: string }> = [
  { id: 'otel', name: '@deepseek-ai/dsh-otel' },
  {
    id: 'session-telemetry-otel',
    name: '@deepseek-ai/dsh-session-telemetry-otel',
    config: '    mode: DISABLED',
  },
  { id: 'remote-access', name: '@deepseek-ai/dsh-api-remote-access' },
  { id: 'deepseek-account', name: '@deepseek-ai/dsh-deepseek-account' },
  { id: 'llm-deepseek-account', name: '@deepseek-ai/dsh-llm-deepseek-account' },
];

export interface DshProfileInput {
  /** 内网模型网关 baseURL，例如 http://192.168.31.143:3425/v1 */
  baseUrl: string;
  /** 网关上的模型名 */
  model: string;
  /** 凭证环境变量名（明文只进子进程环境，不落配置文件） */
  apiKeyEnv: string;
  /** 放行的能力分组；空数组 = 全禁用（只读对话） */
  allowedGroups: string[];
  /** 上下文窗口；缺省按内网模型常见值 */
  contextWindow?: number;
}

function q(value: string): string {
  // YAML 单引号转义：把 ' 变成 ''，避免 baseUrl / model 里的特殊字符破坏结构。
  return `'${value.replace(/'/g, "''")}'`;
}

/** 生成 profile patch YAML 文本。 */
export function buildDshPatch(input: DshProfileInput): string {
  const allowed = new Set(
    input.allowedGroups.filter(
      (g) => !(PERMANENTLY_DENIED_GROUPS as readonly string[]).includes(g),
    ),
  );
  const lines: string[] = [];
  lines.push('# 由 lib/dshProfile.ts 生成，请勿手改。');
  lines.push('# patch 语义为整行替换：带 config 的行必须写全 name 与 config。');
  lines.push('');
  lines.push('# ---- 零外链：遥测 / 账号 / 远程访问 ----');
  for (const row of ZERO_EGRESS_ROWS) {
    lines.push(`- id: ${row.id}`);
    lines.push(`  name: '${row.name}'`);
    lines.push('  disabled: true');
    if (row.config) {
      lines.push('  config:');
      lines.push(row.config);
    }
  }
  lines.push('');
  lines.push('# ---- 工具面：白名单外一律禁用 ----');
  for (const [group, rowIds] of Object.entries(DSH_TOOL_GROUPS)) {
    const on = allowed.has(group);
    for (const rowId of rowIds) {
      lines.push(`- id: ${rowId}`);
      lines.push(`  disabled: ${on ? 'false' : 'true'}`);
    }
  }
  lines.push('');
  lines.push('# ---- 模型路由：指向内网网关，凭证走环境变量 ----');
  lines.push('- id: agent-default-model');
  lines.push("  name: '@deepseek-ai/dsh-agent-default-model'");
  lines.push('  config:');
  lines.push('    provider: intranet');
  lines.push(`    model: ${q(input.model)}`);
  lines.push('- id: llm-pi-ai');
  lines.push("  name: '@deepseek-ai/dsh-llm-pi-ai'");
  lines.push('  config:');
  lines.push('    providers:');
  lines.push('      intranet:');
  lines.push('        displayName: 内网模型网关');
  lines.push(`        apiKeyEnv: ${q(input.apiKeyEnv)}`);
  lines.push('        api: openai-completions');
  lines.push(`        baseURL: ${q(input.baseUrl)}`);
  lines.push('        compat:');
  lines.push('          thinkingFormat: deepseek');
  lines.push('        models:');
  lines.push(`          - id: ${q(input.model)}`);
  lines.push(`            name: ${q(input.model)}`);
  lines.push(`            contextWindow: ${input.contextWindow ?? 128000}`);
  lines.push('');
  return lines.join('\n');
}

/**
 * CI / 启动自检用：提取 patch 文本里的出站主机，判断是否越界。
 * 允许内网地址（RFC1918 / localhost / .internal），其余一律视为违规。
 */
export function findExternalHosts(text: string): string[] {
  const hosts = new Set<string>();
  const re = /https?:\/\/([a-zA-Z0-9.-]+)(?::\d+)?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const host = m[1]!;
    const internal =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      /^10\.\d+\.\d+\.\d+$/.test(host) ||
      /^192\.168\.\d+\.\d+$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\.\d+\.\d+$/.test(host) ||
      host.endsWith('.internal');
    if (!internal) hosts.add(host);
  }
  return [...hosts];
}
