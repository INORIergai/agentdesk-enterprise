/**
 * 用户自建技能（本地）。
 *
 * 与市场技能不同，自建技能不需要上架审核：用户写清楚「什么时候用、怎么做」，
 * 加载后作为任务上下文里的指令注入，仍受 Manifest 的 SOP、工具白名单与审批边界约束。
 * 存储只在本机 localStorage，不上传控制面。
 */

export interface LocalSkill {
  key: string;
  name: string;
  description: string;
  /** 注入到任务上下文的执行说明 */
  instructions: string;
  createdAt: string;
}

const STORAGE_KEY = ['bluejay', 'local-skills', 'v1'].join('.');
const MAX_SKILLS = 50;
const MAX_INSTRUCTIONS = 8000;

function uid(): string {
  const rnd =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `local-skill-${Date.now().toString(36)}-${rnd}`;
}

function sanitize(raw: unknown): LocalSkill[] {
  if (!Array.isArray(raw)) return [];
  const out: LocalSkill[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Partial<LocalSkill>;
    if (typeof s.key !== 'string' || !s.key) continue;
    if (typeof s.name !== 'string' || !s.name.trim()) continue;
    out.push({
      key: s.key,
      name: s.name.trim().slice(0, 60),
      description: typeof s.description === 'string' ? s.description.trim().slice(0, 240) : '',
      instructions:
        typeof s.instructions === 'string' ? s.instructions.slice(0, MAX_INSTRUCTIONS) : '',
      createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
    });
    if (out.length >= MAX_SKILLS) break;
  }
  return out;
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadSkills(): LocalSkill[] {
  try {
    return sanitize(JSON.parse(storage()?.getItem(STORAGE_KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function saveSkills(skills: LocalSkill[]): void {
  try {
    storage()?.setItem(STORAGE_KEY, JSON.stringify(sanitize(skills)));
  } catch {
    /* 存储不可用时静默降级 */
  }
}

export function createSkill(input: {
  name: string;
  description: string;
  instructions: string;
}): LocalSkill {
  const skill: LocalSkill = {
    key: uid(),
    name: input.name.trim().slice(0, 60),
    description: input.description.trim().slice(0, 240),
    instructions: input.instructions.slice(0, MAX_INSTRUCTIONS),
    createdAt: new Date().toISOString(),
  };
  const next = [skill, ...loadSkills()].slice(0, MAX_SKILLS);
  saveSkills(next);
  return skill;
}

export function deleteSkill(key: string): void {
  saveSkills(loadSkills().filter((s) => s.key !== key));
}

/** 把已加载的自建技能拼成任务上下文，供 LLM 按说明执行。 */
export function customSkillContext(keys: string[]): string {
  if (!keys.length) return '';
  const all = loadSkills();
  const picked = keys
    .map((k) => all.find((s) => s.key === k))
    .filter((s): s is LocalSkill => Boolean(s));
  if (!picked.length) return '';
  return picked
    .map(
      (s) =>
        `## 自定义技能：${s.name}\n${s.description ? `${s.description}\n` : ''}${s.instructions}`.trim(),
    )
    .join('\n\n');
}
