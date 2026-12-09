import { describe, expect, it } from 'vitest';
import {
  RAIL_MAX,
  RAIL_MIN,
  RIGHT_MAX,
  RIGHT_MIN,
  clampWidth,
  parseLayout,
} from '../src/renderer/src/lib/panel-layout';

describe('panel-layout width clamp & parse', () => {
  it('clamps rail width into its range', () => {
    expect(clampWidth('left', 100)).toBe(RAIL_MIN);
    expect(clampWidth('left', 9999)).toBe(RAIL_MAX);
    expect(clampWidth('left', 280)).toBe(280);
  });

  it('clamps right width into its range', () => {
    expect(clampWidth('right', 100)).toBe(RIGHT_MIN);
    expect(clampWidth('right', 9999)).toBe(RIGHT_MAX);
    expect(clampWidth('right', 400)).toBe(400);
  });

  it('falls back to defaults for empty storage', () => {
    expect(parseLayout(null)).toEqual({ railW: 264, rightW: 380 });
  });

  it('falls back to defaults for malformed JSON', () => {
    expect(parseLayout('{not json')).toEqual({ railW: 264, rightW: 380 });
  });

  it('clamps persisted out-of-range values', () => {
    const parsed = parseLayout(JSON.stringify({ railW: 9999, rightW: 10 }));
    expect(parsed.railW).toBe(RAIL_MAX);
    expect(parsed.rightW).toBe(RIGHT_MIN);
  });
});
