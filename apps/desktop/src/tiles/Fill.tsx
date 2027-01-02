import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { End } from '@coff/project';
import type { Can, Step } from '@coff/tiles';
import '../style-menu.css';
import { Button } from '../parts/Button.tsx';
import { Icon } from '../parts/Icon.tsx';
import { colorAsk, fillWith, namesFor, NOTES, type Ask } from './ask.ts';
import { codeFor } from './drawers.ts';
import type { PinRow } from './pins.ts';
import { TILES } from './texts-tiles.ts';
import { lightsIn } from './TileView.tsx';

/** The small window that fills in a blank. What is in it depends on the blank: a number with a pad for fingers, pins with what hangs on them, names, notes, colours, lights. */

interface Props {
  ask: Ask;
  /** Where the blank is on the page. */
  at: DOMRect;
  lang: 'tr' | 'en';
  /** A letter that was typed on the blank. It takes the place of what stands there. */
  typed?: string | undefined;
  /** Opened with a finger: then the pad for numbers is there. */
  isTouch: boolean;
  pins: (can: NonNullable<Extract<Ask['blank'], { is: 'value' }>['pin']>) => readonly PinRow[];
  /** The number behind the name of a constant is a pin, and this is what it has to be able to do. */
  holds: Can | undefined;
  /** True: it was done. */
  onSteps: (steps: readonly Step[]) => boolean;
  /** A block instead of what can be typed. */
  onBlock: (() => void) | undefined;
  onForget: (name: string) => void;
  onShow: (ends: readonly End[]) => void;
  /** `back`: the keys go back to the blocks. */
  onClose: (back: boolean) => void;
}

export function Fill(props: Props) {
  const { ask, at, lang, onSteps, onBlock, onShow, onClose } = props;
  const box = useRef<HTMLDivElement>(null);
  /** Takes what was typed when somebody goes on elsewhere. */
  const leave = useRef<() => void>(undefined);
  const t = (words: { tr: string; en: string }) => words[lang];
  useLayoutEffect(() => {
    const b = box.current!;
    if (innerWidth > 620) {
      const [w, h] = [b.offsetWidth, b.offsetHeight];
      const below = at.bottom + 6 + h <= innerHeight - 8;
      b.style.left = `${Math.max(8, Math.min(at.left, innerWidth - w - 8))}px`;
      b.style.top = `${Math.max(8, below ? at.bottom + 6 : at.top - 6 - h)}px`;
    }
    (b.querySelector<HTMLElement>('[data-first]') ?? b.querySelector<HTMLElement>('input, textarea, button'))?.focus();
  }, []);
  useEffect(() => {
    const away = (e: Event) => {
      if (box.current?.contains(e.target as Node)) return;
      leave.current?.();
      onClose(false);
    };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('resize', away);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('resize', away);
      onShow([]);
    };
  }, []);
  const set = (to: string) => onSteps([fillWith(ask, to)]) && onClose(true);
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const all = [...box.current!.querySelectorAll<HTMLElement>('[data-row]')];
      const i = all.indexOf(document.activeElement as HTMLElement);
      if (all.length && !(document.activeElement instanceof HTMLTextAreaElement)) {
        all[(i + (e.key === 'ArrowDown' ? 1 : i < 0 ? 0 : all.length - 1)) % all.length]?.focus();
        e.preventDefault();
      }
    }
    // What is pressed in here means nothing to the blocks and the desk behind it.
    e.stopPropagation();
  };
  const { blank, around } = ask;
  const pin = (around?.blank.is === 'value' && around.blank.pin) || props.holds;
  const color = pin ? undefined : colorAsk(ask);
  const title = t(pin ? TILES.pins : color ? TILES.color : blank.is === 'typed' ? { number: TILES.number, text: lightsIn(ask.now) ? TILES.lights : TILES.text, letter: TILES.letter, code: TILES.codeField, note: TILES.note }[blank.as] : blank.is === 'choice' ? TILES.choose : TILES.name);
  const blockButton = onBlock && (
    <button type="button" className="fill-row quiet" data-row onClick={() => onBlock()}>
      <Icon name="blocks" />
      {t(TILES.block)}
    </button>
  );
  const input = { ...props, set, leave };
  let inner: ReactNode;
  if (pin) {
    const rows = props.pins(pin);
    const text = ask.sheet.tree.text.slice(ask.tile.from, ask.tile.to);
    inner = (
      <>
        <div className="fill-list" role="listbox" aria-label={title}>
          {rows.map((r) => (
            <button key={r.pin} type="button" role="option" className="fill-row" data-row aria-selected={r.word === text || r.pin === text} {...((r.word === text || r.pin === text) && { 'data-first': '' })} onPointerEnter={() => onShow(r.ends)} onFocus={() => onShow(r.ends)} onClick={() => set(props.holds ? r.pin : r.word)}>
              <b>{r.pin}</b>
              <span className={r.hangs ? '' : 'free'}>
                {r.word !== r.pin && <em>{r.word}</em>} {t(r.hangs ?? TILES.nothingThere)}
                {r.risk && <small>{t(r.risk)}</small>}
              </span>
            </button>
          ))}
        </div>
        <Typed {...input} label={t(TILES.pinOther)} small />
        {blockButton}
      </>
    );
  } else if (color) inner = (
    <>
      <Colors now={color.now} onPick={(c) => onSteps(color.write(c)) && onClose(true)} lang={lang} />
      {blockButton}
    </>
  );
  else if (blank.is === 'choice') inner = (
    <>
      <div className="fill-list" role="listbox" aria-label={title}>
        {blank.of.filter((c) => !c.other || c.code).map((c) => {
          const code = codeFor(c.code, ask.sheet.tree.speech, lang);
          return (
            <button key={code} type="button" role="option" className="fill-row" data-row aria-selected={code === ask.now} {...(code === ask.now && { 'data-first': '' })} onClick={() => set(code)}>
              <span>{t(c.say)}</span>
              {code === ask.now && <Icon name="tick" size={16} />}
            </button>
          );
        })}
      </div>
      {blank.open && <Typed {...input} label={t(TILES.codeField)} small />}
      {blockButton}
    </>
  );
  else if (blank.is === 'name') inner = (
    <>
      <Names {...input} />
      {blockButton}
    </>
  );
  else if (blank.is === 'typed' && blank.as === 'text' && lightsIn(ask.now)) inner = <LightsField now={ask.now} lang={lang} leave={leave} onSet={(to) => void onSteps([fillWith(ask, to)])} onDone={() => onClose(true)} />;
  else inner = (
    <>
      <Typed {...input} label={blank.is === 'new' ? t(TILES.name) : title} hint={blank.is === 'new' ? `${t(TILES.everywhere)} ${t(TILES.nameHint)}` : undefined} />
      {blank.is === 'typed' && blank.as === 'number' && around?.blank.is === 'value' && around.blank.look === 'tone' && <Piano now={Number(ask.now)} lang={lang} onPick={(hz) => set(String(hz))} />}
      {blockButton}
    </>
  );
  return createPortal(
    <div ref={box} className="popup tiles-fill" role="dialog" aria-label={title} onKeyDown={keys}>
      <strong className="fill-title">{title}</strong>
      {inner}
    </div>,
    document.body,
  );
}

type Inner = Props & { set: (to: string) => void; leave: { current: (() => void) | undefined } };

/** Something to type. */
function Typed({ ask, typed, isTouch, lang, label, hint, small, set, leave }: Inner & { label: string; hint?: string | undefined; small?: boolean }) {
  const { blank } = ask;
  const as = small ? 'code' : blank.is === 'typed' ? blank.as : 'name';
  const [words, setWords] = useState(small ? '' : (typed ?? ask.now));
  const field = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const t = (w: { tr: string; en: string }) => w[lang];
  const isLong = !small && (as === 'note' || as === 'code');
  useEffect(() => {
    // A new letter goes on behind itself, and what stood there is easy to overwrite.
    if (small) return;
    if (typed !== undefined) field.current?.setSelectionRange(typed.length, typed.length);
    else field.current?.select();
  }, []);
  useEffect(() => {
    leave.current = small ? leave.current : () => void (words !== ask.now && words.trim() !== '' && set(words));
  });
  const rub = () => setWords((w) => w.slice(0, -1));
  const common = {
    ref: field,
    value: words,
    'aria-label': label,
    placeholder: small ? label : undefined,
    spellCheck: as === 'note' || as === 'text',
    autoCapitalize: 'off',
    autoComplete: 'off',
    ...(as === 'number' && { inputMode: isTouch ? ('none' as const) : ('decimal' as const) }),
    ...(as === 'letter' && { maxLength: 4 }),
    ...(!small && { 'data-first': '' }),
    onChange: (e: { target: { value: string } }) => setWords(as === 'number' ? e.target.value.replace(/(\d),(\d)/g, '$1.$2') : e.target.value),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || (isLong && e.shiftKey)) return;
      e.preventDefault();
      set(words);
    },
  };
  return (
    <div className="fill-typed">
      <div className="fill-line">
        {isLong ? <textarea {...common} rows={Math.min(8, Math.max(2, words.split('\n').length))} className={as === 'code' ? 'code' : ''} /> : <input {...common} type="text" className={as === 'number' || as === 'code' || as === 'name' ? 'code' : ''} />}
        <Button look="plain" icon="tick" label={t(TILES.ok)} disabled={small && !words.trim()} onClick={() => set(words)} />
      </div>
      {hint && <p className="fill-hint">{hint}</p>}
      {as === 'number' && isTouch && (
        <div className="fill-pad" role="group" aria-label={t(TILES.pad)}>
          {[...'789456123'].map((n) => (
            <button key={n} type="button" onClick={() => setWords((w) => (w === ask.now ? n : w + n))}>
              {n}
            </button>
          ))}
          <button type="button" aria-label={t(TILES.sign)} onClick={() => setWords((w) => (w.startsWith('-') ? w.slice(1) : `-${w}`))}>
            ±
          </button>
          <button type="button" onClick={() => setWords((w) => (w === ask.now ? '0' : `${w}0`))}>
            0
          </button>
          <button type="button" aria-label={t(TILES.point)} onClick={() => setWords((w) => (w.includes('.') ? w : `${w || '0'}.`))}>
            {lang === 'tr' ? ',' : '.'}
          </button>
          <button type="button" className="wide" aria-label={t(TILES.rub)} onClick={rub}>
            <Icon name="back" />
          </button>
          <button type="button" className="wide main" onClick={() => set(words)}>
            {t(TILES.ok)}
          </button>
        </div>
      )}
    </div>
  );
}

function Names({ ask, lang, set, onSteps, onForget, onClose, leave, ...rest }: Inner) {
  const [what, setWhat] = useState<'choose' | 'make' | 'rename'>('choose');
  const t = (w: { tr: string; en: string }) => w[lang];
  const names = namesFor(ask);
  const own = ask.sheet.tree.names.find((n) => n.name === ask.now && !n.lib);
  const isVariable = own && /variable|constant|list/.test(own.sort);
  // An object of a library is made together with its part.
  const makes = ask.blank.is === 'name' && !ask.blank.types;
  if (what !== 'choose') {
    const done = (to: string) => void (what === 'make' ? set(to) : onSteps([{ do: 'rename', from: ask.now, to, near: ask.tile.from }]) && onClose(true));
    const empty = { ...ask, now: what === 'make' ? '' : ask.now };
    return <Typed key={what} {...rest} {...{ ask: empty, lang, onSteps, onForget, onClose, leave }} set={done} label={t(TILES.name)} hint={`${what === 'rename' ? `${t(TILES.everywhere)} ` : ''}${t(TILES.nameHint)}`} />;
  }
  return (
    <>
      <div className="fill-list" role="listbox" aria-label={t(TILES.name)}>
        {names.map((n) => (
          <button key={n} type="button" role="option" className="fill-row" data-row aria-selected={n === ask.now} {...(n === ask.now && { 'data-first': '' })} onClick={() => set(n)}>
            <code>{n}</code>
            {n === ask.now && <Icon name="tick" size={16} />}
          </button>
        ))}
      </div>
      {makes && (
        <button type="button" className="fill-row quiet" data-row onClick={() => setWhat('make')}>
          <Icon name="plus" />
          {t(TILES.make)}
        </button>
      )}
      {own && (
        <button type="button" className="fill-row quiet" data-row onClick={() => setWhat('rename')}>
          <Icon name="letters" />
          {t(TILES.rename)}
        </button>
      )}
      {isVariable && (
        <button type="button" className="fill-row quiet" data-row onClick={() => onForget(ask.now)}>
          <Icon name="trash" />
          {t(TILES.forgetName).replace('{}', ask.now)}
        </button>
      )}
    </>
  );
}

function Piano({ now, lang, onPick }: { now: number; lang: 'tr' | 'en'; onPick: (hz: number) => void }) {
  return (
    <div className="fill-notes" role="group" aria-label={TILES.notes[lang]}>
      {NOTES.map((n) => (
        <button key={n.hz} type="button" className={n.black ? 'black' : ''} aria-pressed={n.hz === now} aria-label={`${n[lang]}, ${n.hz} Hz`} title={`${n.hz} Hz`} onClick={() => onPick(n.hz)}>
          <span>{n[lang]}</span>
        </button>
      ))}
    </div>
  );
}

const SWATCHES = ['#ff0000', '#ff8000', '#ffff00', '#80ff00', '#00ff00', '#00ff80', '#00ffff', '#0080ff', '#0000ff', '#8000ff', '#ff00ff', '#ff0080', '#ffffff', '#808080', '#404040', '#000000'];
function Colors({ now, onPick, lang }: { now: string; onPick: (color: string) => void; lang: 'tr' | 'en' }) {
  const [color, setColor] = useState(now.toLowerCase());
  return (
    <div className="fill-colors">
      <div className="fill-swatches">
        {SWATCHES.map((c) => (
          <button key={c} type="button" style={{ background: c }} aria-label={c} title={c} aria-pressed={c === color} {...(c === color && { 'data-first': '' })} onClick={() => onPick(c)} />
        ))}
      </div>
      <div className="fill-line">
        <input type="color" value={color} aria-label={TILES.color[lang]} onChange={(e) => setColor(e.target.value)} />
        <code>{color}</code>
        <Button look="plain" icon="tick" label={TILES.ok[lang]} onClick={() => onPick(color)} />
      </div>
    </div>
  );
}

/** Off, dim, bright, as far as a finger needs it. Another brightness that is there already stays until its light is pressed. */
const nextLight = (n: number): number => (n === 0 ? 9 : n > 5 ? 4 : 0);
function LightsField({ now, lang, leave, onSet, onDone }: { now: string; lang: 'tr' | 'en'; leave: Inner['leave']; onSet: (to: string) => void; onDone: () => void }) {
  const [rows, setRows] = useState(lightsIn(now)!);
  const press = (x: number, y: number) => {
    const next = rows.map((row, j) => row.map((n, i) => (i === x && j === y ? nextLight(n) : n)));
    setRows(next);
  };
  const write = () => {
    const to = rows.map((r) => r.join('')).join(':');
    if (to !== now.replace(/[:\n]$/, '').replace(/\n/g, ':')) onSet(to);
  };
  useEffect(() => void (leave.current = write));
  return (
    <>
      <div className="fill-lights" role="group" aria-label={TILES.lights[lang]}>
        {rows.flatMap((row, y) =>
          row.map((n, x) => (
            <button
              key={`${x}${y}`}
              type="button"
              style={{ '--on': n / 9 } as React.CSSProperties}
              aria-label={TILES.lightAt[lang].replace('{x}', String(x + 1)).replace('{y}', String(y + 1)).replace('{n}', String(n))}
              onClick={() => press(x, y)}
              onKeyDown={(e) => {
                const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -5, ArrowDown: 5 }[e.key];
                if (!by) return;
                (e.currentTarget.parentElement!.children[y * 5 + x + by] as HTMLElement | undefined)?.focus();
                e.preventDefault();
                e.stopPropagation();
              }}
            />
          )),
        )}
      </div>
      <p className="fill-hint">{TILES.lightsHint[lang]}</p>
      <Button look="soft" icon="tick" label={TILES.ok[lang]} onClick={() => (write(), onDone())} />
    </>
  );
}
