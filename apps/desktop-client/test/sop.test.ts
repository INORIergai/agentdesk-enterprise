import { describe, expect, it } from 'vitest';
import type { RoleManifest } from '@agentdesk/shared-types';
import { buildSopSteps, mergeStepEvent } from '../src/renderer/src/lib/sop';

const manifest = {
  id: 'm',
  name: 'M',
  version: '1.0.0',
  owner: 'o',
  visibility: 'department',
  status: 'certified',
  persona: { identity: '', communication: '' },
  mission: '',
  process: [
    { step: '读取材料', skill: 'doc-extract@1' },
    { step: '校验 ROI', skill: 'roi@1' },
  ],
  deliverables: [],
  tools: { allow: [], deny: [] },
  boundaries: { max_loops: 5, budget_per_task_cny: 3, data_scope: [], write_policy: 'workspace_output_only' },
} as RoleManifest;

describe('SOP preview & SSE merge', () => {
  it('builds pending steps from manifest.process in order', () => {
    const steps = buildSopSteps(manifest);
    expect(steps.map((s) => s.skillRef)).toEqual(['doc-extract@1', 'roi@1']);
    expect(steps.every((s) => s.status === 'pending')).toBe(true);
    expect(steps[0]!.manifestStep).toBe('读取材料');
  });

  it('returns empty for a manifest with no process', () => {
    expect(buildSopSteps(undefined)).toEqual([]);
    expect(buildSopSteps({ ...manifest, process: [] })).toEqual([]);
  });

  it('updates a matching step in place and preserves manifestStep', () => {
    const steps = buildSopSteps(manifest);
    const next = mergeStepEvent(steps, {
      type: 'step',
      seqNo: 1,
      skillRef: 'roi@1',
      title: 'ROI 合理性校验',
      status: 'success',
      durationMs: 1200,
      costCny: 0.02,
      detail: 'ROI 80%',
    });
    expect(next).toHaveLength(2);
    expect(next[1]!.status).toBe('success');
    expect(next[1]!.manifestStep).toBe('校验 ROI');
    expect(next[1]!.durationMs).toBe(1200);
    // order preserved
    expect(next[0]!.skillRef).toBe('doc-extract@1');
  });

  it('carries evidence and keeps it when a later event omits it', () => {
    const steps = buildSopSteps(manifest);
    const withEvidence = mergeStepEvent(steps, {
      type: 'step',
      seqNo: 3,
      skillRef: 'roi@1',
      title: 'ROI 合理性校验',
      status: 'success',
      evidence: {
        summary: 'ROI 校验通过',
        basis: ['投资额 120 万', '年收益 180 万'],
        confidence: 'high',
      },
    });
    expect(withEvidence[1]!.evidence?.summary).toBe('ROI 校验通过');
    expect(withEvidence[1]!.evidence?.basis).toHaveLength(2);

    const updated = mergeStepEvent(withEvidence, {
      type: 'step',
      seqNo: 4,
      skillRef: 'roi@1',
      title: 'ROI 合理性校验',
      status: 'success',
      durationMs: 800,
    });
    expect(updated[1]!.evidence?.summary).toBe('ROI 校验通过');
    expect(updated[1]!.durationMs).toBe(800);
  });

  it('keeps the same skill from different turns as separate step cards', () => {
    const first = mergeStepEvent(buildSopSteps(manifest), {
      type: 'step',
      seqNo: 1,
      skillRef: 'roi@1',
      title: 'ROI 合理性校验',
      status: 'success',
      turn: 1,
    });
    const second = mergeStepEvent(first, {
      type: 'step',
      seqNo: 5,
      skillRef: 'roi@1',
      title: 'ROI 合理性校验',
      status: 'success',
      turn: 2,
    });
    expect(second).toHaveLength(3);
    expect(second.filter((s) => s.skillRef === 'roi@1').map((s) => s.turn)).toEqual([1, 2]);
    expect(second[0]!.manifestStep).toBe('读取材料');
  });

  it('appends an unknown step event', () => {
    const steps = buildSopSteps(manifest);
    const next = mergeStepEvent(steps, {
      type: 'step',
      seqNo: 2,
      skillRef: 'extra@1',
      title: '额外步骤',
      status: 'running',
    });
    expect(next).toHaveLength(3);
    expect(next[2]!.skillRef).toBe('extra@1');
  });
});
