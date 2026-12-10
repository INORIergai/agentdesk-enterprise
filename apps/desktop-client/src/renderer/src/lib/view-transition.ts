import { flushSync } from 'react-dom';

/**
 * 细腻的“聚焦-扩张”动效：优先使用浏览器原生 View Transitions API，
 * 让黑板上的功能块在布局切换时自动做位置/尺寸补间（等同 FLIP，但无需手写）。
 * Electron 33 (Chromium 130) 原生支持；不支持或用户偏好减弱动效时直接切换。
 */

export function viewTransitionAvailable(): boolean {
  return typeof document !== 'undefined' && typeof (document as unknown as { startViewTransition?: unknown }).startViewTransition === 'function';
}

export function prefersReducedMotion(): boolean {
  try {
    return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

export function withViewTransition(update: () => void): void {
  if (!viewTransitionAvailable() || prefersReducedMotion()) {
    update();
    return;
  }
  let applied = false;
  try {
    (document as unknown as { startViewTransition: (cb: () => void) => unknown }).startViewTransition(() => {
      // React 18 默认批处理，需同步刷写 DOM，View Transition 才能捕获新布局。
      flushSync(update);
      applied = true;
    });
  } catch {
    if (!applied) update();
  }
}