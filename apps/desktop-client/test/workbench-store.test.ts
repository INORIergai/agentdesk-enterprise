import { describe, expect, it } from 'vitest';
import {
  BUDGET_MAX,
  LOOPS_MIN,
  adoptOrphanSessions,
  addSession,
  addWorkbench,
  clampBudget,
  clampLoops,
  makeDefaultState,
  makeWorkbench,
  parseState,
  removeWorkbench,
  updateConfig,
} from '../src/renderer/src/lib/workbench-store';

describe('workbench-store · clamp', () => {
  it('clamps loops into [1, 50]', () => {
    expect(clampLoops(0)).toBe(LOOPS_MIN);
    expect(clampLoops(999)).toBe(50);
    expect(clampLoops(NaN)).toBe(6);
    expect(clampLoops(8)).toBe(8);
  });

  it('clamps budget into [0, 500] and keeps cents', () => {
    expect(clampBudget(-1)).toBe(0);
    expect(clampBudget(9999)).toBe(BUDGET_MAX);
    expect(clampBudget(2.345)).toBe(2.35);
  });
});

describe('workbench-store · parse', () => {
  it('falls back to seeded state for empty / malformed input', () => {
    expect(parseState(null).workbenches.length).toBe(3);
    expect(parseState('{not json').workbenches.length).toBe(3);
    expect(parseState('{}').workbenches.length).toBe(3);
  });

  it('sanitizes out-of-range config and missing fields', () => {
    const raw = JSON.stringify({
      version: 1,
      activeWorkbenchId: 'x',
      workbenches: [
        {
          id: 'x',
          name: '   ',
          config: { maxLoops: 0, budgetCny: 9999, employeeKeys: ['a', 1], skillKeys: null },
          sessionIds: ['t1', 2],
        },
      ],
    });
    const s = parseState(raw);
    expect(s.workbenches[0]!.name).toBe('未命名工作台');
    expect(s.workbenches[0]!.config.maxLoops).toBe(1);
    expect(s.workbenches[0]!.config.budgetCny).toBe(500);
    expect(s.workbenches[0]!.config.employeeKeys).toEqual(['a']);
    expect(s.workbenches[0]!.config.skillKeys).toEqual([]);
    expect(s.workbenches[0]!.sessionIds).toEqual(['t1']);
    expect(s.activeWorkbenchId).toBe('x');
  });
});

describe('workbench-store · mutations', () => {
  it('adds a session once and activates its workbench', () => {
    const base = makeDefaultState();
    const id = base.workbenches[1]!.id;
    const once = addSession(base, id, 'task-1');
    const twice = addSession(once, id, 'task-1');
    expect(once.activeWorkbenchId).toBe(id);
    expect(once.workbenches[1]!.sessionIds).toEqual(['task-1']);
    expect(twice.workbenches[1]!.sessionIds).toEqual(['task-1']);
  });

  it('keeps at least one workbench when removing', () => {
    let s = makeDefaultState();
    s = removeWorkbench(s, s.workbenches[0]!.id);
    expect(s.workbenches.length).toBe(2);
    s = removeWorkbench(s, s.workbenches[0]!.id);
    s = removeWorkbench(s, s.workbenches[0]!.id);
    expect(s.workbenches.length).toBe(3); // reset to fresh defaults
  });

  it('clamps config on update', () => {
    const base = makeDefaultState();
    const id = base.workbenches[0]!.id;
    const next = updateConfig(base, id, { maxLoops: -5, budgetCny: 9999 });
    expect(next.workbenches[0]!.config.maxLoops).toBe(1);
    expect(next.workbenches[0]!.config.budgetCny).toBe(500);
  });

  it('adopts orphan sessions into the active workbench only', () => {
    const base = makeDefaultState();
    const id = base.activeWorkbenchId;
    addWorkbench(base, makeWorkbench('新'));
    const next = adoptOrphanSessions(base, ['t9']);
    expect(next.workbenches.find((w) => w.id === id)!.sessionIds).toContain('t9');
    // no-op when all known
    expect(adoptOrphanSessions(next, ['t9'])).toBe(next);
  });
});