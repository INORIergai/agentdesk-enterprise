import { describe, expect, it } from 'vitest';
import {
  CLARIFY_OPTIONS,
  clarificationContext,
  decideDuplicateClarification,
  GRAY_ZONE_HIGH,
  GRAY_ZONE_LOW,
} from '../src/lib/elicitation.js';
import { checkPolicyFreshness } from '../src/lib/policyGate.js';

const cand = (code: string, score: number) => ({
  projectCode: code,
  title: `课题${code}`,
  department: '制造部',
  year: 2025,
  score,
});

describe('decideDuplicateClarification', () => {
  it('does not ask when the library has no match', () => {
    expect(decideDuplicateClarification([]).needed).toBe(false);
  });

  it('does not ask when similarity is clearly low or clearly duplicate', () => {
    expect(decideDuplicateClarification([cand('A', 0.3)]).needed).toBe(false);
    expect(decideDuplicateClarification([cand('A', 0.95), cand('B', 0.4)]).needed).toBe(false);
  });

  it('asks inside the gray zone', () => {
    const plan = decideDuplicateClarification([cand('A', GRAY_ZONE_LOW + 0.05)]);
    expect(plan.needed).toBe(true);
    expect(plan.reason).toContain('灰区');
    expect(plan.elicitation?.kind).toBe('single');
    expect(plan.elicitation?.options).toEqual(CLARIFY_OPTIONS);
    expect(plan.elicitation?.prompt).toContain('A');
  });

  it('asks when the top two scores are technically inseparable', () => {
    const plan = decideDuplicateClarification([cand('A', 0.93), cand('B', 0.9)]);
    expect(plan.needed).toBe(true);
    expect(plan.reason).toContain('差距');
    expect(plan.elicitation?.prompt).toContain('B');
  });

  it('asks when the stub library is the only evidence, but keeps quiet below a real overlap', () => {
    const stub = decideDuplicateClarification([cand('A', 0.3)], { stubUnverified: true });
    expect(stub.needed).toBe(true);
    expect(stub.reason).toContain('桩');
    expect(stub.elicitation?.prompt).toContain('尚未接入企业知识库');
    expect(decideDuplicateClarification([cand('A', 0.1)], { stubUnverified: true }).needed).toBe(false);
    expect(decideDuplicateClarification([cand('A', 0.3)]).needed).toBe(false);
  });

  it('never asks twice for the same turn', () => {
    const plan = decideDuplicateClarification([cand('A', 0.7)], { alreadyAnswered: true });
    expect(plan.needed).toBe(false);
  });

  it('recommends continuing as a new project, not auto-judging', () => {
    expect(CLARIFY_OPTIONS.find((o) => o.recommended)?.value).toBe('treat-new');
    expect(GRAY_ZONE_HIGH).toBeGreaterThan(GRAY_ZONE_LOW);
  });
});

describe('clarificationContext', () => {
  it('renders the chosen option plus free text for the report prompt', () => {
    expect(clarificationContext({ value: 'manual-review' })).toBe('澄清回答：查重口径：标注需人工复核');
    expect(clarificationContext({ value: 'treat-new', text: '立项会已口头确认' })).toContain('立项会已口头确认');
    expect(clarificationContext({ value: 'custom-value' })).toContain('custom-value');
    expect(clarificationContext(null)).toBe('');
  });
});

describe('checkPolicyFreshness', () => {
  it('stays out of the way when the gate is off', () => {
    expect(checkPolicyFreshness({ required: false, effectiveVersion: 9, lockedFields: ['a'], clientVersion: 1 }).ok).toBe(true);
  });

  it('ignores versions when nothing is locked', () => {
    const d = checkPolicyFreshness({ required: true, effectiveVersion: 9, lockedFields: [], clientVersion: 1 });
    expect(d).toMatchObject({ ok: true, code: 'POLICY_NO_LOCKED_FIELDS' });
  });

  it('rejects clients that never reported a policy version', () => {
    const d = checkPolicyFreshness({ required: true, effectiveVersion: 5, lockedFields: ['bug.autoReport'], clientVersion: null });
    expect(d.ok).toBe(false);
    expect(d.code).toBe('POLICY_NOT_LOADED');
    expect(d.reason).toContain('v5');
  });

  it('rejects stale clients and accepts equal-or-newer ones', () => {
    const stale = checkPolicyFreshness({ required: true, effectiveVersion: 5, lockedFields: ['x'], clientVersion: 4 });
    expect(stale).toMatchObject({ ok: false, code: 'POLICY_STALE' });
    const equal = checkPolicyFreshness({ required: true, effectiveVersion: 5, lockedFields: ['x'], clientVersion: 5 });
    expect(equal.ok).toBe(true);
    const newer = checkPolicyFreshness({ required: true, effectiveVersion: 5, lockedFields: ['x'], clientVersion: 6 });
    expect(newer.ok).toBe(true);
  });
});
