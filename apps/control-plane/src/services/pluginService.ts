import type { PluginSummary } from '@agentdesk/shared-types';
import type { DbPool } from '../db/pool.js';

interface PluginDef {
  pluginKey: string;
  name: string;
  description: string;
  category: string;
  skillKeys: string[];
  connectorKeys: string[];
}

/**
 * 插件目录：把可复用的技能与连接器打包成能力包。
 * 只引用本系统内已存在、可执行的技能与连接器，避免"看上去能装、实际跑不起来"。
 */
export const PLUGIN_CATALOG: PluginDef[] = [
  {
    pluginKey: 'doc-suite',
    name: '文档处理套件',
    description: '授权目录内的 Word/PDF/文本解析、结构化抽取与 Markdown 导出。',
    category: '文档',
    skillKeys: ['local-doc-extract'],
    connectorKeys: ['mcp:local-filesystem:readonly'],
  },
  {
    pluginKey: 'dx-review-suite',
    name: '课题评审套件',
    description: '历史查重、ROI 确定性校验与结构化初审意见书生成。',
    category: '评审',
    skillKeys: ['sfdx-duplicate-and-align', 'sfdx-roi-sanity-check', 'sfdx-review-report-gen'],
    connectorKeys: ['mcp:dify-workflow:sfdx-kb-search'],
  },
  {
    pluginKey: 'contract-suite',
    name: '合同风控套件',
    description: '模板对照、偏离条款标注与风险等级建议。',
    category: '法务',
    skillKeys: ['local-doc-extract', 'sfdx-review-report-gen'],
    connectorKeys: ['mcp:dify-workflow:contract-kb'],
  },
  {
    pluginKey: 'meeting-suite',
    name: '会议协同套件',
    description: '会议材料解析、结构化纪要与行动项清单。',
    category: '协同',
    skillKeys: ['local-doc-extract', 'sfdx-review-report-gen'],
    connectorKeys: [],
  },
  {
    pluginKey: 'knowledge-suite',
    name: '知识检索套件',
    description: '内网资料查重、相似度比对与引用溯源。',
    category: '知识',
    skillKeys: ['sfdx-duplicate-and-align'],
    connectorKeys: ['mcp:dify-workflow:sfdx-kb-search', 'mcp:local-filesystem:readonly'],
  },
];

const SETTINGS_KEY = 'plugins.disabled';
const CONNECTOR_SETTINGS_KEY = 'connectors.disabled';

/**
 * 插件开关：管理员「对全员开启」的状态存 app_settings。
 * 默认没有记录 = 全开（与"管理台默认全开"一致）；只记录被关闭的插件。
 */
export class PluginService {
  constructor(private readonly pool: DbPool) {}

  private async disabledKeys(): Promise<string[]> {
    return this.readDisabled(SETTINGS_KEY);
  }

  private async readDisabled(key: string): Promise<string[]> {
    const res = await this.pool.query<{ value: unknown }>(
      'SELECT value FROM app_settings WHERE key=$1',
      [key],
    );
    const raw = res.rows[0]?.value;
    if (!raw) return [];
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  async list(): Promise<PluginSummary[]> {
    const disabled = new Set(await this.disabledKeys());
    return PLUGIN_CATALOG.map((p) => ({
      ...p,
      enabledForAll: !disabled.has(p.pluginKey),
      enabled: !disabled.has(p.pluginKey),
    }));
  }

  async setEnabled(pluginKey: string, enabled: boolean): Promise<PluginSummary[]> {
    if (!PLUGIN_CATALOG.some((p) => p.pluginKey === pluginKey)) {
      throw new Error(`unknown plugin: ${pluginKey}`);
    }
    const disabled = new Set(await this.disabledKeys());
    if (enabled) disabled.delete(pluginKey);
    else disabled.add(pluginKey);
    await this.pool.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()`,
      [SETTINGS_KEY, JSON.stringify([...disabled])],
    );
    return this.list();
  }

  /** 被管理员关闭的连接器；没有记录 = 全开。 */
  async disabledConnectors(): Promise<Set<string>> {
    return new Set(await this.readDisabled(CONNECTOR_SETTINGS_KEY));
  }

  async setConnectorEnabled(toolKey: string, enabled: boolean): Promise<Set<string>> {
    const disabled = await this.disabledConnectors();
    if (enabled) disabled.delete(toolKey);
    else disabled.add(toolKey);
    await this.pool.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()`,
      [CONNECTOR_SETTINGS_KEY, JSON.stringify([...disabled])],
    );
    return disabled;
  }
}
