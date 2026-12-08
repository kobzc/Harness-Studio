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
   * grows it. `after` (Agent Dock): moving left grows it.
   */
  region: 'before' | 'after';
}

/** Vertical divider: pointer drag, Arrow keys (16 px) and double-click to restore the default. */
export function Splitter({
  label,
  value,
  min,
  max,
  defaultValue,
  onChange,
  region,
}: SplitterProps) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; startX: number; startValue: number } | null>(null);
  const sign = region === 'before' ? 1 : -1;

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }
    event.preventDefault();
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    onChange(clamp(value + direction * sign * SPLITTER_KEY_STEP_PX, min, max));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startValue: value };
    setDragging(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) {
      return;
    }
    onChange(clamp(current.startValue + sign * (event.clientX - current.startX), min, max));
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
      aria-orientation="vertical"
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
      className="relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-line transition-colors before:absolute before:inset-y-0 before:-right-[3px] before:-left-[3px] before:content-[''] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none data-[dragging=true]:bg-accent"
    />
  );
}
