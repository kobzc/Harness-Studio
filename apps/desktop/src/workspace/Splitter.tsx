import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { clamp } from '../store/layout';

export const SPLITTER_KEY_STEP_PX = 16;

export interface SplitterProps {
  label: string;
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  onChange: (value: number) => void;
  /**
   * Which side of the splitter the resized region is on. `before` (side bar): moving right
   * grows it. `after` (Agent Dock, bottom panel): moving left/up grows it.
   */
  region: 'before' | 'after';
  /**
   * `vertical` (default): a column divider resized along x with ArrowLeft/ArrowRight.
   * `horizontal`: a row divider (bottom panel) resized along y with ArrowUp/ArrowDown.
   */
  orientation?: 'vertical' | 'horizontal';
}

/** Divider: pointer drag, Arrow keys (16 px) and double-click to restore the default. */
export function Splitter({
  label,
  value,
  min,
  max,
  defaultValue,
  onChange,
  region,
  orientation = 'vertical',
}: SplitterProps) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; start: number; startValue: number } | null>(null);
  const sign = region === 'before' ? 1 : -1;
  const horizontal = orientation === 'horizontal';
  const [decrease, increase] = horizontal ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
  const coordinate = (event: PointerEvent<HTMLDivElement>) =>
    horizontal ? event.clientY : event.clientX;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== decrease && event.key !== increase) {
      return;
    }
    event.preventDefault();
    const direction = event.key === increase ? 1 : -1;
    onChange(clamp(value + direction * sign * SPLITTER_KEY_STEP_PX, min, max));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { pointerId: event.pointerId, start: coordinate(event), startValue: value };
    setDragging(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) {
      return;
    }
    onChange(clamp(current.startValue + sign * (coordinate(event) - current.start), min, max));
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) {
      return;
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    drag.current = null;
    setDragging(false);
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable, resizable separator has no native element
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      data-dragging={dragging}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onChange(defaultValue)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className={`relative z-10 shrink-0 touch-none bg-line transition-colors before:absolute before:content-[''] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none data-[dragging=true]:bg-accent ${
        horizontal
          ? 'h-px w-full cursor-row-resize before:inset-x-0 before:-top-[3px] before:-bottom-[3px]'
          : 'w-px cursor-col-resize before:inset-y-0 before:-right-[3px] before:-left-[3px]'
      }`}
    />
  );
}
