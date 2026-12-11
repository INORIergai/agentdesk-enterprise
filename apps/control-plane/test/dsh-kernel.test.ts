import { describe, expect, it } from 'vitest';
import {
  buildDshPatch,
  findExternalHosts,
  M1_ALLOWED_GROUPS,
  PERMANENTLY_DENIED_GROUPS,
  DSH_TOOL_GROUPS,
  ZERO_EGRESS_ROWS,
} from '../src/lib/dshProfile.js';
import { splitAssistantMessage } from '../src/services/dshRuntime.js';
import { dshUsageCostCny, remainingDshBudgetCny } from '../src/services/dshKernel.js';

const BASE = {
  baseUrl: 'http://192.168.31.143:3425/v1',
  model: 'auto/deepseek-v4.1-flash',
  apiKeyEnv: 'INTRANET_LLM_API_KEY',
  allowedGroups: M1_ALLOWED_GROUPS,
};

describe('buildDshPatch · 零外链', () => {
  it('生成的 patch 不含任何非内网主机', () => {
    expect(findExternalHosts(buildDshPatch(BASE))).toEqual([]);
  });

  it('关闭全部遥测、账号与远程访问行', () => {
    const patch = buildDshPatch(BASE);
    for (const row of ZERO_EGRESS_ROWS) {
      const block = patch.split('\n').slice(patch.split('\n').indexOf(`- id: ${row.id}`));
      const idx = patch.indexOf(`- id: ${row.id}`);
      expect(idx).toBeGreaterThan(-1);
      const after = patch.slice(idx, idx + 200);
      expect(after).toContain('disabled: true');
    }
  });

  it('遥测行写全 config，避免整行替换丢配置', () => {
    const patch = buildDshPatch(BASE);
    const idx = patch.indexOf('- id: session-telemetry-otel');
    expect(patch.slice(idx, idx + 200)).toContain('mode: DISABLED');
  });

  it('模型路由指向内网网关且凭证走环境变量', () => {
    const patch = buildDshPatch(BASE);
    expect(patch).toContain("baseURL: 'http://192.168.31.143:3425/v1'");
    expect(patch).toContain("apiKeyEnv: 'INTRANET_LLM_API_KEY'");
    expect(patch).toContain('api: openai-completions');
    // 明文密钥不得出现在配置文件里。
    expect(patch).not.toMatch(/sk-[A-Za-z0-9]{16,}/);
  });

  it('网关地址含单引号时不会破坏 YAML 结构', () => {
    const patch = buildDshPatch({ ...BASE, baseUrl: "http://192.168.1.1/v1'x" });
    expect(patch).toContain("''x'");
  });
});

describe('buildDshPatch · 工具面收敛', () => {
  it('M1 白名单为空时所有工具行均 disabled', () => {
    const patch = buildDshPatch(BASE);
    for (const rowIds of Object.values(DSH_TOOL_GROUPS)) {
      for (const rowId of rowIds) {
        const idx = patch.indexOf(`- id: ${rowId}\n`);
        expect(idx).toBeGreaterThan(-1);
        expect(patch.slice(idx).split('\n')[1]).toContain('disabled: true');
      }
    }
  });

  it('放行某分组时只有该分组的行被启用', () => {
    const patch = buildDshPatch({ ...BASE, allowedGroups: ['fs_search'] });
    const state = (rowId: string) =>
      patch.slice(patch.indexOf(`- id: ${rowId}\n`)).split('\n')[1];
    expect(state('tool-fs-search')).toContain('disabled: false');
    expect(state('tool-fs')).toContain('disabled: true');
    expect(state('tool-pwsh')).toContain('disabled: true');
  });

  it('永久禁用的分组即使显式放行也不会启用', () => {
    const patch = buildDshPatch({ ...BASE, allowedGroups: ['web', 'plugin_manager', 'fs_search'] });
    const state = (rowId: string) =>
      patch.slice(patch.indexOf(`- id: ${rowId}\n`)).split('\n')[1];
    expect(state('tool-web')).toContain('disabled: true');
    expect(state('plugin-manager')).toContain('disabled: true');
    expect(state('tool-plugin-manager')).toContain('disabled: true');
    // 未被永久禁用的分组照常生效。
    expect(state('tool-fs-search')).toContain('disabled: false');
  });

  it('永久禁用清单覆盖出站网络与插件安装', () => {
    expect(PERMANENTLY_DENIED_GROUPS).toEqual(['web', 'plugin_manager']);
  });
});

describe('findExternalHosts', () => {
  it('内网地址视为合规', () => {
    expect(
      findExternalHosts(
        'http://localhost:3001 https://10.0.0.5/v1 http://192.168.31.143:3425/v1 http://172.20.1.1 https://a.internal/v1',
      ),
    ).toEqual([]);
  });

  it('公网域名被判为越界', () => {
    expect(findExternalHosts('https://dsh-otel-collector.deepseeksvc.com/v1/logs')).toEqual([
      'dsh-otel-collector.deepseeksvc.com',
    ]);
  });
});

describe('DSH 预算口径', () => {
  const rates = { promptPer1kCny: 0.002, completionPer1kCny: 0.006 };
  it('按输入/输出 token 与费率折算成本', () => {
    expect(dshUsageCostCny(1000, 500, rates)).toBe(0.005);
    expect(dshUsageCostCny(0, 0, rates)).toBe(0);
  });

  it('剩余预算：任务覆盖优先，其次 manifest，最后兜底 3 元', () => {
    expect(remainingDshBudgetCny(5, 3, 1)).toBe(4);
    expect(remainingDshBudgetCny(null, 3, 1)).toBe(2);
    expect(remainingDshBudgetCny(null, null, 1)).toBe(2);
  });

  it('已超支时返回负数，供调用方直接拦截', () => {
    expect(remainingDshBudgetCny(2, 3, 2.5)).toBe(-0.5);
  });
});

describe('splitAssistantMessage', () => {
  it('按 reasoning / text 类型拆分（PoC 实测结构）', () => {
    const out = splitAssistantMessage({
      message: {
        content: [
          { type: 'reasoning', text: '用户问 1+1，不需要工具。' },
          { type: 'text', text: '1+1等于2。' },
        ],
      },
    });
    expect(out.reasoning).toBe('用户问 1+1，不需要工具。');
    expect(out.text).toBe('1+1等于2。');
  });

  it('未标注 type 时首块按推理处理，避免把思考当回复', () => {
    const out = splitAssistantMessage({
      message: { content: [{ text: '先想一下' }, { text: '正式回答' }] },
    });
    expect(out.reasoning).toBe('先想一下');
    expect(out.text).toBe('正式回答');
  });

  it('空消息返回空串而不是抛错', () => {
    expect(splitAssistantMessage({})).toEqual({ reasoning: '', text: '' });
  });
});
