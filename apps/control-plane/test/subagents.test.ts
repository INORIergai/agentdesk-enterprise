import { describe, expect, it } from 'vitest';
import {
  assertDelegatable,
  assertToolAllowedForSubagent,
  explore,
  verify,
} from '../src/lib/subagents.js';

describe('subagents · 委派边界', () => {
  it('只开放 explore / verifier 只读委派', () => {
    expect(assertDelegatable('explore')).toBe('explore');
    expect(assertDelegatable('verifier')).toBe('verifier');
    expect(() => assertDelegatable('worker')).toThrow(/不允许委派/);
  });

  it('只读模板拒绝写/执行类工具', () => {
    expect(assertToolAllowedForSubagent('explore', 'filesystem.read')).toMatchObject({ allowed: true });
    expect(assertToolAllowedForSubagent('explore', 'filesystem.write_output')).toMatchObject({ allowed: false });
    expect(assertToolAllowedForSubagent('verifier', 'shell.exec')).toMatchObject({ allowed: false });
    expect(assertToolAllowedForSubagent('verifier', 'grep').allowed).toBe(true);
  });
});

describe('subagents · explore 证据包', () => {
  it('把物料压缩成摘要与缺口，不携带原始正文', () => {
    const pack = explore({
      fileNames: ['申报书.md', '预算表.csv'],
      missingFileNames: ['附件A.pdf'],
      matches: [
        { projectCode: 'DX-2024-017', title: '总装设备采集', score: 0.73 },
        { projectCode: 'DX-2025-004', title: '供应链预警', score: 0.02 },
      ],
      alignment: ['数据采集与治理：匹配第一阶段'],
    });
    expect(pack.summary).toContain('2 份材料');
    expect(pack.summary).toContain('1 处缺口');
    expect(pack.basis.join()).toContain('DX-2024-017');
    expect(pack.gaps.join()).toContain('附件A.pdf');
    expect(JSON.stringify(pack)).not.toContain('content');
  });

  it('没有材料时明确说证据不足', () => {
    expect(explore({ fileNames: [], missingFileNames: [], matches: [], alignment: [] }).summary).toBe(
      '未取得任何材料，证据不足',
    );
  });
});

describe('subagents · verifier 验收', () => {
  it('交付物过短或缺失直接不通过', () => {
    expect(verify({ deliverable: null, roiPassed: true, duplicateCount: 0, missingCount: 0, approvalGated: false, approved: false }).passed).toBe(false);
    const short = verify({ deliverable: { title: '意见书', length: 20, citations: 0 }, roiPassed: true, duplicateCount: 0, missingCount: 0, approvalGated: false, approved: false });
    expect(short.passed).toBe(false);
    expect(short.reasons.join()).toContain('过短');
  });

  it('风险项只列意见，不阻断通过；需审批未批准则阻断', () => {
    const ok = verify({ deliverable: { title: '意见书', length: 400, citations: 2 }, roiPassed: false, duplicateCount: 2, missingCount: 1, approvalGated: false, approved: false });
    expect(ok.passed).toBe(true);
    expect(ok.reasons.length).toBe(3);
    const gated = verify({ deliverable: { title: '意见书', length: 400, citations: 0 }, roiPassed: true, duplicateCount: 0, missingCount: 0, approvalGated: true, approved: false });
    expect(gated.passed).toBe(false);
    expect(gated.reasons.join()).toContain('审批');
  });
});
