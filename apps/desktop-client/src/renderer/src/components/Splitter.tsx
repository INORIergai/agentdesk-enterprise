import React from 'react';
import type { SplitSide } from '../lib/panel-layout';

/**
 * 三栏分隔条：Pointer Events + setPointerCapture 拖拽，方向键 ±16px 键盘可调。
 * `onResize(side, logicalDelta)`：logicalDelta > 0 表示该栏变宽。
 */
export function Splitter({
  side,
  onResize,
  label,
}: {
  side: SplitSide;
  onResize: (side: SplitSide, logicalDelta: number) => void;
  label: string;
}) {
  const toLogical = (dx: number) => (side === 'left' ? dx : -dx);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.dataset.drag = 'true';
    let lastX = e.clientX;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - lastX;
      lastX = ev.clientX;
      if (dx) onResize(side, toLogical(dx));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      delete el.dataset.drag;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    e.preventDefault();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      onResize(side, -16);
      e.preventDefault();
    } else if (e.key === 'ArrowRight') {
      onResize(side, 16);
      e.preventDefault();
    }
  };

  return (
    <div
      className="split"
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    />
  );
}
