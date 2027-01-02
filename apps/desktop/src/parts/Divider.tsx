import { useRef } from 'react';

interface Props {
  /** x: it moves to the sides. y: up and down. */
  way: 'x' | 'y';
  /** Which border it is, for the style. */
  className?: string;
  label: string;
  hint?: string;
  /** Where it stands, in percent. */
  value: number;
  /** While it is dragged: where the pointer is in the window. */
  onDrag: (at: number) => void;
  /** An arrow key: one step to the right or down is 1. */
  onStep: (way: 1 | -1) => void;
  onReset: () => void;
  onDone?: () => void;
}

/** A border between two parts of the window that can be moved with the pointer or the keyboard. */
export function Divider({ way, className = '', label, hint, value, onDrag, onStep, onReset, onDone }: Props) {
  const drag = useRef(false);
  const end = () => {
    if (drag.current) onDone?.();
    drag.current = false;
  };
  return (
    <div
      className={`divider ${way} ${className}`}
      role="separator"
      tabIndex={0}
      aria-orientation={way === 'x' ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      title={hint}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = true;
      }}
      onPointerMove={(e) => drag.current && onDrag(way === 'x' ? e.clientX : e.clientY)}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={() => (onReset(), onDone?.())}
      onKeyDown={(e) => {
        const step = way === 'x' ? { ArrowLeft: -1, ArrowRight: 1 }[e.key] : { ArrowUp: -1, ArrowDown: 1 }[e.key];
        if (e.key !== 'Enter' && !step) return;
        e.preventDefault();
        e.stopPropagation();
        if (step) onStep(step as 1 | -1);
        else onReset();
        onDone?.();
      }}
    />
  );
}
