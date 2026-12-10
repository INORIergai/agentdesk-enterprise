import type { RoleManifest, StreamEvent } from '@agentdesk/shared-types';
import type { StepState } from '../components/workbench-parts';

/**
 * 由 manifest.process 生成“待执行 SOP”预览步骤（Issue #3 §5.2）。
 * 生产实现必须取自真实 manifest，禁止伪造进度。
 */
export function buildSopSteps(manifest: RoleManifest | undefined | null): StepState[] {
  if (!manifest?.process?.length) return [];
  return manifest.process.map((p, i) => ({
    key: p.skill || `step-${i}`,
    skillRef: p.skill,
    title: p.step || p.skill,
    manifestStep: p.step,
    status: 'pending' as const,
  }));
}

/**
 * 把 SSE step 事件合并进 SOP 列表：命中 skillRef 则原地更新（保留 manifestStep），
 * 未命中则追加到末尾。保持 manifest 顺序不变。
 */
export function mergeStepEvent(
  steps: StepState[],
  ev: Extract<StreamEvent, { type: 'step' }>,
): StepState[] {
  const turn = ev.turn ?? 1;
  const idx = steps.findIndex(
    (s) => (s.turn ?? 1) === turn && (s.skillRef === ev.skillRef || s.key === ev.skillRef),
  );
  const patch: StepState = {
    key: `${turn}:${ev.skillRef}`,
    skillRef: ev.skillRef,
    title: ev.title,
    status: ev.status,
    durationMs: ev.durationMs,
    costCny: ev.costCny,
    detail: ev.detail,
    turn,
    ...(ev.evidence ? { evidence: ev.evidence } : {}),
  };
  if (idx >= 0) {
    const copy = [...steps];
    copy[idx] = { ...copy[idx]!, ...patch };
    return copy;
  }
  return [...steps, patch];
}
