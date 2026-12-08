import { type KeyboardEvent, type PointerEvent, useRef, useState } from 'react';
import { PANE_SPLITTER_STEP_PX } from './paneWeights';

export interface PaneSplitterProps {
  label: string;
  /** Share of the two panes' height held by the upper one, in percent (for assistive tech). */
  value: number;
  /** Called with the px the splitter moved (positive = down). */
  onDelta: (deltaPx: number) => void;
}

/** Horizontal divider between two dock panes: pointer drag and Arrow Up/Down (16 px). */
export function PaneSplitter({ label, value, onDelta }: PaneSplitterProps) {
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ pointerId: number; lastY: number } | null>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
      return;
    }
    event.preventDefault();
    onDelta(event.key === 'ArrowDown' ? PANE_SPLITTER_STEP_PX : -PANE_SPLITTER_STEP_PX);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { pointerId: event.pointerId, lastY: event.clientY };
    setDragging(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) {
      return;
    }
    const delta = event.clientY - current.lastY;
    current.lastY = event.clientY;
    onDelta(delta);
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
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      data-dragging={dragging}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      className="relative z-10 h-px shrink-0 cursor-row-resize touch-none bg-line transition-colors before:absolute before:inset-x-0 before:-top-[3px] before:-bottom-[3px] before:content-[''] hover:bg-accent focus-visible:bg-accent focus-visible:outline-none data-[dragging=true]:bg-accent"
    />
  );
}
