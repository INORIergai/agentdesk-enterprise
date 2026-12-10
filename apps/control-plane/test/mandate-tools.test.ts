import { describe, expect, it } from 'vitest';
import { expandLocalTools } from '../src/lib/mandateTools.js';

describe('expandLocalTools', () => {
  it('把 readonly 连接器键展开为只读本地工具', () => {
    const out = expandLocalTools(['mcp:local-filesystem:readonly', 'mcp:dify-workflow:kb']);
    expect(out).toContain('mcp:local-filesystem:readonly');
    expect(out).toContain('local-filesystem.list');
    expect(out).toContain('local-filesystem.read');
    expect(out).not.toContain('local-filesystem.write_output');
    expect(out).toContain('mcp:dify-workflow:kb');
  });

  it('把 workspace 连接器键展开为读写本地工具', () => {
    const out = expandLocalTools(['mcp:local-filesystem:workspace']);
    expect(out).toEqual(
      expect.arrayContaining([
        'mcp:local-filesystem:workspace',
        'local-filesystem.list',
        'local-filesystem.read',
        'local-filesystem.write_output',
      ]),
    );
  });

  it('未识别的键原样保留且不重复', () => {
    const out = expandLocalTools(['custom:thing', 'custom:thing']);
    expect(out).toEqual(['custom:thing']);
  });
});
