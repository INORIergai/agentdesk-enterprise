/**
 * 员工维度主题（Issue #3 §5.1）
 * 通过 `document.documentElement.dataset.agent` 切换一套 CSS 变量（--accent-rgb / --accent2-rgb），
 * 组件统一走 CSS 变量取色，切换时只改 dataset，避免整棵树重渲染。
 */

export type AgentFamily = 'sfdx' | 'code' | 'office' | 'research';

/** 已知 manifest key → 主题族群；新增岗位未列出时用稳定哈希落位，保证不会失效。 */
const EXPLICIT: Record<string, AgentFamily> = {
  'sfdx-project-reviewer': 'sfdx',
  'code-agent': 'code',
  'office-agent': 'office',
  'research-analyst': 'research',
};

export const FAMILIES: AgentFamily[] = ['sfdx', 'code', 'office', 'research'];

export interface AgentPalette {
  /** 主强调色（六位 hex） */
  accent: string;
  /** 辅色：渐变中段与光晕 */
  accent2: string;
  /** 点睛色：渐变末端，制造复合色而不是单色渐变 */
  accent3: string;
  soft: string;
}

/** 与 index.css 中 :root[data-agent] 的 RGB 三元组保持一致（必须落在 html 上，渐变令牌才会随主题重算）。 */
const PALETTES: Record<AgentFamily, AgentPalette> = {
  sfdx: { accent: '#2563eb', accent2: '#38bdf8', accent3: '#8b5cf6', soft: '#e8eefd' },
  code: { accent: '#0ea5e9', accent2: '#2dd4bf', accent3: '#a78bfa', soft: '#e0f2fe' },
  office: { accent: '#d97706', accent2: '#f59e0b', accent3: '#fb7185', soft: '#fdf3e0' },
  research: { accent: '#10b981', accent2: '#34d399', accent3: '#84cc16', soft: '#e3f4ec' },
};

export function familyFor(key: string | null | undefined): AgentFamily {
  if (!key) return 'sfdx';
  const hit = EXPLICIT[key];
  if (hit) return hit;
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return FAMILIES[h % FAMILIES.length]!;
}

export function paletteFor(key: string | null | undefined): AgentPalette {
  return PALETTES[familyFor(key)];
}

/** 切换员工主题：设为 null 时清理，避免设置/市场页被染成员工色。 */
export function applyAgentTheme(key: string | null): void {
  const root = document.documentElement;
  if (key) root.dataset.agent = familyFor(key);
  else delete root.dataset.agent;
}

export { PALETTES };
