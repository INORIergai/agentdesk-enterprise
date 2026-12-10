import type { PluginSummary } from '@agentdesk/shared-types';

export interface PluginSelection {
  pluginKeys: string[];
  skillKeys: string[];
}

/**
 * 加载 / 卸载插件（能力包）。
 *
 * 加载时把插件声明的技能并入当前技能集；卸载时只移除「没有其他已加载插件依赖」的技能，
 * 避免把用户自己选的、或别的插件共用的技能一并关掉。纯函数，便于单测。
 */
export function togglePluginSelection(
  plugins: PluginSummary[],
  current: PluginSelection,
  key: string,
): PluginSelection {
  const plugin = plugins.find((p) => p.pluginKey === key);
  if (!plugin) return { pluginKeys: current.pluginKeys, skillKeys: current.skillKeys };
  const loaded = current.pluginKeys;
  const on = loaded.includes(key);
  const pluginKeys = on ? loaded.filter((k) => k !== key) : [...loaded, key];
  const skillKeys = new Set(current.skillKeys);
  if (on) {
    const stillNeeded = new Set(
      plugins.filter((p) => pluginKeys.includes(p.pluginKey)).flatMap((p) => p.skillKeys),
    );
    for (const skillKey of plugin.skillKeys) {
      if (!stillNeeded.has(skillKey)) skillKeys.delete(skillKey);
    }
  } else {
    for (const skillKey of plugin.skillKeys) skillKeys.add(skillKey);
  }
  return { pluginKeys, skillKeys: [...skillKeys] };
}
