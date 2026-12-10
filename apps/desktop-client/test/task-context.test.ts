import { describe, expect, it } from 'vitest';
import { buildTaskContext } from '../src/renderer/src/lib/runs-store';
import { emptyConfig } from '../src/renderer/src/lib/workbench-store';

describe('runs-store · task context', () => {
  it('injects sandbox directory, autonomy mode and budget', () => {
    const context = buildTaskContext({
      ...emptyConfig(),
      skillKeys: ['local-doc-extract'],
      workspaceDir: 'D:\\work\\课题评审',
      mode: 'ask',
      budgetCny: 2,
    });
    expect(context).toContain('工作目录（沙箱，读写限制在此目录内）：D:\\work\\课题评审');
    expect(context).toContain('自主度：询问（先确认计划）');
    expect(context).toContain('任何模式下高风险动作都必须人工审批');
    expect(context).toContain('单任务预算上限 ¥2');
    expect(context).toContain('启用的 Skills：local-doc-extract');
  });

  it('omits the workspace line when none is selected', () => {
    const context = buildTaskContext(emptyConfig());
    expect(context).not.toContain('工作目录（沙箱');
    expect(context).toContain('自主度：自主');
  });

  it('mentions loaded plugins by display name, not only keys', () => {
    const context = buildTaskContext(
      { ...emptyConfig(), pluginKeys: ['dx-review-suite'] },
      ['课题评审套件'],
    );
    expect(context).toContain('已加载插件（能力包）：课题评审套件');
    expect(context).toContain('已加载插件键：dx-review-suite');
  });

  it('never lets a mode bypass the high-risk approval boundary', () => {
    for (const mode of ['ask', 'auto', 'full'] as const) {
      expect(buildTaskContext({ ...emptyConfig(), mode })).toContain('高风险动作都必须人工审批');
    }
  });
});
