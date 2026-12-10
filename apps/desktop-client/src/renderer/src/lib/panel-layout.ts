/** 工作台三栏宽度约束与本地持久化（Issue #3 §5.3）。纯函数，便于单测。 */

export const RAIL_MIN = 232;
export const RAIL_MAX = 320;
export const RIGHT_MIN = 300;
export const RIGHT_MAX = 480;
export const RAIL_DEFAULT = 264;
export const RIGHT_DEFAULT = 380;

export type SplitSide = 'left' | 'right';

export interface PanelLayout {
  railW: number;
  rightW: number;
  /** 左侧工作台整体收纳（只留一条重新展开的窄按钮） */
  railCollapsed?: boolean;
}

export function clampWidth(side: SplitSide, width: number): number {
  const w = Number.isFinite(width) ? Math.round(width) : side === 'left' ? RAIL_DEFAULT : RIGHT_DEFAULT;
  return side === 'left'
    ? Math.min(RAIL_MAX, Math.max(RAIL_MIN, w))
    : Math.min(RIGHT_MAX, Math.max(RIGHT_MIN, w));
}

export function parseLayout(raw: string | null): PanelLayout {
  const fallback: PanelLayout = { railW: RAIL_DEFAULT, rightW: RIGHT_DEFAULT };
  if (!raw) return fallback;
  try {
    const obj = JSON.parse(raw) as Partial<PanelLayout>;
    return {
      railW: clampWidth('left', Number(obj.railW ?? RAIL_DEFAULT)),
      rightW: clampWidth('right', Number(obj.rightW ?? RIGHT_DEFAULT)),
      ...(obj.railCollapsed === true ? { railCollapsed: true } : {}),
    };
  } catch {
    return fallback;
  }
}

const STORAGE_KEY = 'bluejay.workbench.layout';

export function loadLayout(): PanelLayout {
  try {
    return parseLayout(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return { railW: RAIL_DEFAULT, rightW: RIGHT_DEFAULT };
  }
}

export function saveLayout(layout: PanelLayout): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
  } catch {
    /* 存储不可用时静默降级 */
  }
}
