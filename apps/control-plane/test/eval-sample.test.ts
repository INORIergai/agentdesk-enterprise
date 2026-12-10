import { describe, expect, it } from 'vitest';
import type { RoleManifest } from '@agentdesk/shared-types';
import {
  DEFAULT_DATASET,
  MAX_CORRECTION_NOTE,
  buildRejectionSample,
  datasetIdFor,
  normalizeComment,
} from '../src/lib/evalSample.js';

const manifest = {
  id: 'sfdx-project-reviewer',
  name: '课题初审员',
  version: '1.0.0',
  owner: '数字化推进部',
  visibility: 'department',
  status: 'certified',
  persona: { identity: 'x', communication: 'y' },
  mission: 'z',
  process: [{ step: '解析', skill: 'local-doc-extract@1.1.0' }],
  deliverables: ['意见书'],
  tools: { allow: [], deny: [] },
  boundaries: { max_loops: 8, budget_per_task_cny: 3, data_scope: [], write_policy: 'workspace_output_only' },
  eval: { accept_mode: 'observe', golden_dataset_id: '  ds_sfdx_v1  ' },
} as RoleManifest;

describe('datasetIdFor', () => {
  it('trims the declared dataset and falls back to default', () => {
    expect(datasetIdFor(manifest)).toBe('ds_sfdx_v1');
    expect(datasetIdFor({ ...manifest, eval: undefined })).toBe(DEFAULT_DATASET);
    expect(datasetIdFor({ ...manifest, eval: { golden_dataset_id: '   ' } })).toBe(DEFAULT_DATASET);
    expect(datasetIdFor(null)).toBe(DEFAULT_DATASET);
  });
});

describe('normalizeComment', () => {
  it('trims and caps the reviewer note', () => {
    expect(normalizeComment('  ROI 口径不成立  ')).toBe('ROI 口径不成立');
    expect(normalizeComment('x'.repeat(MAX_CORRECTION_NOTE + 50))).toHaveLength(MAX_CORRECTION_NOTE);
    expect(normalizeComment(undefined)).toBe('');
  });
});

describe('buildRejectionSample', () => {
  it('records a rejected sample without copying attachment text', () => {
    const sample = buildRejectionSample({
      taskId: 't1',
      employeeKey: 'sfdx-project-reviewer',
      employeeVersion: '1.0.0',
      manifest,
      inputSnapshot: { prompt: '初审这份课题', inputFiles: [{ name: 'a.md', path: 'D:/a.md' }] },
      deliverables: [{ id: 'd1', kind: 'markdown', title: '意见书', content: '结论……' }],
      comment: '  ROI 明显高估 ',
      reviewerId: 'u1',
    });
    expect(sample).toMatchObject({
      datasetId: 'ds_sfdx_v1',
      humanVerdict: 'rejected',
      reviewerId: 'u1',
      employeeVersion: '1.0.0',
    });
    expect(sample.humanCorrection).toEqual({ reason: 'approval_rejected', comment: 'ROI 明显高估' });
    expect(sample.agentOutput.deliverables).toHaveLength(1);
    expect(JSON.stringify(sample.humanCorrection)).not.toContain('inputFiles');
  });

  it('keeps an empty verdict comment valid instead of guessing a reason', () => {
    const sample = buildRejectionSample({
      taskId: 't2',
      employeeKey: 'k',
      employeeVersion: null,
      manifest: null,
      inputSnapshot: {},
      deliverables: [],
      reviewerId: 'u1',
    });
    expect(sample.datasetId).toBe(DEFAULT_DATASET);
    expect(sample.humanCorrection.comment).toBe('');
    expect(sample.agentOutput.deliverables).toEqual([]);
    expect(sample.employeeVersion).toBeNull();
  });
});
