/**
 * Manifest 的 tools.allow/deny 使用连接器键（如 mcp:local-filesystem:workspace），
 * 而桌面 Local MCP Guard 校验的是具体的本地工具名。签发 Mandate 时把前者展开成后者，
 * 保证「Manifest 单一事实源」与「本地工具白名单」语义一致；未识别的键原样保留。
 */

const FS_READONLY = ['local-filesystem.list', 'local-filesystem.read'];
const FS_WORKSPACE = [...FS_READONLY, 'local-filesystem.write_output'];

export function expandLocalTools(keys: string[]): string[] {
  const out = new Set<string>();
  for (const key of keys) {
    out.add(key);
    if (key === 'mcp:local-filesystem:readonly') {
      for (const tool of FS_READONLY) out.add(tool);
    } else if (key === 'mcp:local-filesystem:workspace') {
      for (const tool of FS_WORKSPACE) out.add(tool);
    }
  }
  return [...out];
}
