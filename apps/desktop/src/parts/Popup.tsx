import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import '../style-menu.css';
import { Button } from './Button.tsx';
import type { IconName } from './Icon.tsx';

/** A button that opens a small window below itself. It closes with Escape, with a click beside it and when the cursor leaves it. */
export function Popup({ icon, label, disabled, className = '', children }: { icon: IconName; label: string; disabled?: boolean; className?: string; children: (close: () => void) => ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number; over: number } | null>(null);
  const button = useRef<HTMLSpanElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const close = (back = true) => {
    setAt(null);
    if (back) button.current?.querySelector('button')?.focus();
  };
  useLayoutEffect(() => {
    const b = box.current;
    if (!b || !at) return;
    // It stays inside of the window.
    b.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - b.offsetWidth - 8))}px`;
    // The list of a button near the bottom stands above it.
    if (at.y + b.offsetHeight > window.innerHeight - 8) b.style.top = `${Math.max(8, at.over - b.offsetHeight)}px`;
    b.querySelector<HTMLElement>('button:not(:disabled), input, select')?.focus();
  }, [at]);
  useEffect(() => {
    if (!at) return;
    const away = (e: Event) => !box.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node) && close(false);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('focusin', away, true);
    window.addEventListener('resize', away);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('focusin', away, true);
      window.removeEventListener('resize', away);
    };
  }, [at]);
  const open = () => {
    const r = button.current!.querySelector('button')!.getBoundingClientRect();
    // Where there is no room for the button, the menu opens it. Then it stands below the two rows at the top.
    setAt(r.width ? { x: r.left, y: r.bottom + 6, over: r.top - 6 } : { x: 8, y: 104, over: 104 });
  };
  return (
    <span ref={button} className={`popup-button ${className}`}>
      <Button look="plain" icon={icon} label={label} disabled={disabled} aria-haspopup="dialog" aria-expanded={!!at} onClick={() => (at ? close() : open())} />
      {at &&
        createPortal(
          <div
            ref={box}
            className="popup"
            role="dialog"
            aria-label={label}
            style={{ left: at.x, top: at.y }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
              else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                const all = [...box.current!.querySelectorAll<HTMLElement>('button:not(:disabled)')];
                all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
                e.preventDefault();
              }
              // What is pressed in here means nothing on the desk behind it.
              e.stopPropagation();
            }}
          >
            {children(close)}
          </div>,
          document.body,
        )}
    </span>
  );
}
