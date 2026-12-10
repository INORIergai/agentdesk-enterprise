import { describe, expect, it } from 'vitest';
import type { PluginSummary } from '@agentdesk/shared-types';
import { togglePluginSelection } from '../src/renderer/src/lib/capability-pack';

function plugin(pluginKey: string, skillKeys: string[]): PluginSummary {
  return {
    pluginKey,
    name: pluginKey,
    description: '',
    category: 'test',
    skillKeys,
    connectorKeys: [],
    enabledForAll: true,
    enabled: true,
  };
}

const PLUGINS = [
  plugin('docs', ['doc-extract']),
  plugin('review', ['doc-extract', 'roi-check']),
  plugin('meeting', ['minutes']),
];

describe('capability-pack · plugin selection', () => {
  it('loads a plugin by merging its skills', () => {
    const next = togglePluginSelection(PLUGINS, { pluginKeys: [], skillKeys: ['mine'] }, 'docs');
    expect(next.pluginKeys).toEqual(['docs']);
    expect(next.skillKeys.sort()).toEqual(['doc-extract', 'mine']);
  });

  it('unloads only skills no other loaded plugin needs', () => {
    const loaded = togglePluginSelection(PLUGINS, { pluginKeys: [], skillKeys: [] }, 'docs');
    const both = togglePluginSelection(PLUGINS, loaded, 'review');
    expect(both.pluginKeys).toEqual(['docs', 'review']);
    const docsOff = togglePluginSelection(PLUGINS, both, 'docs');
    // review 仍依赖 doc-extract，所以保留
    expect(docsOff.pluginKeys).toEqual(['review']);
    expect(docsOff.skillKeys.sort()).toEqual(['doc-extract', 'roi-check']);
    const reviewOff = togglePluginSelection(PLUGINS, docsOff, 'review');
    expect(reviewOff.pluginKeys).toEqual([]);
    expect(reviewOff.skillKeys).toEqual([]);
  });

  it('ignores unknown plugin keys', () => {
    const current = { pluginKeys: ['docs'], skillKeys: ['doc-extract'] };
    const next = togglePluginSelection(PLUGINS, current, 'missing');
    expect(next.pluginKeys).toBe(current.pluginKeys);
    expect(next.skillKeys).toBe(current.skillKeys);
  });
});
