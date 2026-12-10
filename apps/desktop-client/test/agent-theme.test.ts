import { describe, expect, it } from 'vitest';
import { PALETTES, familyFor, paletteFor } from '../src/renderer/src/lib/agent-theme';

describe('agent-theme family mapping', () => {
  it('maps the four known manifests to their families', () => {
    expect(familyFor('sfdx-project-reviewer')).toBe('sfdx');
    expect(familyFor('code-agent')).toBe('code');
    expect(familyFor('office-agent')).toBe('office');
    expect(familyFor('research-analyst')).toBe('research');
  });

  it('falls back to a stable family for unknown keys (no失焦)', () => {
    const a = familyFor('brand-new-employee');
    const b = familyFor('brand-new-employee');
    expect(a).toBe(b);
    expect(['sfdx', 'code', 'office', 'research']).toContain(a);
  });

  it('defaults to sfdx when key is empty', () => {
    expect(familyFor(null)).toBe('sfdx');
    expect(familyFor('')).toBe('sfdx');
  });

  it('returns a palette with valid hex colors for every family', () => {
    for (const family of ['sfdx', 'code', 'office', 'research'] as const) {
      const p = PALETTES[family];
      expect(p.accent).toMatch(/^#[0-9a-f]{6}$/i);
      expect(p.accent2).toMatch(/^#[0-9a-f]{6}$/i);
      expect(p.accent3).toMatch(/^#[0-9a-f]{6}$/i);
      expect(p.soft).toMatch(/^#[0-9a-f]{6}$/i);
      // 三色必须互不相同，保证渐变是复合色而不是单色平涂
      expect(new Set([p.accent, p.accent2, p.accent3]).size).toBe(3);
    }
    expect(paletteFor('unknown-x').accent).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
