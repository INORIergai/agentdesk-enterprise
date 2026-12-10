/**
 * 评测飞轮：把「审批驳回」沉淀成带标签的负样本。
 * 驳回是业务在看过交付物后给出的真实判断，比事后点踩更接近黄金评测集口径。
 * 纯映射逻辑，便于单测；落库与事件由引擎负责。
 */
import type { Deliverable, RoleManifest } from '@agentdesk/shared-types';

export const DEFAULT_DATASET = 'default';
export const MAX_DATASET_ID = 64;
export const MAX_CORRECTION_NOTE = 500;

export interface RejectionSampleSource {
  taskId: string;
  employeeKey: string;
  employeeVersion: string | null;
  manifest?: RoleManifest | null;
  inputSnapshot: Record<string, unknown>;
  deliverables: Deliverable[];
  comment?: string;
  reviewerId: string;
}

export interface RejectionSample {
  datasetId: string;
  employeeKey: string;
  taskId: string;
  inputSnapshot: Record<string, unknown>;
  agentOutput: { deliverables: Deliverable[] };
  humanVerdict: 'rejected';
  humanCorrection: { reason: 'approval_rejected'; comment: string };
  employeeVersion: string | null;
  reviewerId: string;
}

/** 数据集优先取员工 Manifest 声明，缺失时落到 default，保持可聚合。 */
export function datasetIdFor(manifest?: RoleManifest | null): string {
  const raw = manifest?.eval?.golden_dataset_id;
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  return trimmed ? trimmed.slice(0, MAX_DATASET_ID) : DEFAULT_DATASET;
}

/** 驳回理由只保留注释，不复制原始附件正文，避免把敏感内容灌进评测集。 */
export function normalizeComment(comment?: string | null): string {
  return String(comment ?? '').trim().slice(0, MAX_CORRECTION_NOTE);
}

export function buildRejectionSample(src: RejectionSampleSource): RejectionSample {
  return {
    datasetId: datasetIdFor(src.manifest),
    employeeKey: src.employeeKey,
    taskId: src.taskId,
    inputSnapshot: src.inputSnapshot ?? {},
    agentOutput: { deliverables: Array.isArray(src.deliverables) ? src.deliverables : [] },
    humanVerdict: 'rejected',
    humanCorrection: { reason: 'approval_rejected', comment: normalizeComment(src.comment) },
    employeeVersion: src.employeeVersion,
    reviewerId: src.reviewerId,
  };
}
