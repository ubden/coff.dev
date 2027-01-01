import type { Item, Side } from '@coff/catalog';
import { CHIP_USUAL, chipSides, pictureHref, readDrawing, writeJson } from '@coff/project';
import { useEffect, useId, useRef, useState } from 'react';
import { say, useApp, useText } from '../store.ts';
import { CHIP_COLORS, CHIPS } from '../texts-chips.ts';
import { Button } from './Button.tsx';
import { ChipPicture } from './ChipPicture.tsx';
import { NumberField } from './NumberField.tsx';

type Json = Record<string, unknown>;
const isJson = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const objectOf = (v: unknown): Json => (isJson(v) ? v : {});
/** Without what became empty. */
const lean = (o: Json): Json | undefined => {
  const all = Object.entries(o).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length));
  return all.length ? Object.fromEntries(all) : undefined;
};
const listed = (words: string): string[] => words.split(',').map((w) => w.trim());

/** A line of text. `late`: it counts once the person is done with it. */
function Words({ label, value, onChange, late = false, placeholder }: { label: string; value: string; onChange: (value: string) => void; late?: boolean; placeholder?: string }) {
  const id = useId();
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  const done = () => typed !== value && onChange(typed);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        spellCheck={false}
        autoComplete="off"
        value={typed}
        placeholder={placeholder}
        onChange={(e) => {
          setTyped(e.target.value);
          if (!late) onChange(e.target.value);
        }}
        onBlur={done}
        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && done()}
      />
    </div>
  );
}

const SIDES: readonly Side[] = ['left', 'right', 'top', 'bottom'];

/** What a chip looks like, as a form. It writes the description, which people can also change by hand. */
export function ChipLook({ description, picture, item, onChange, onFile }: { description: string; picture: string | undefined; item: Item | undefined; /** `what` is changed: what is typed in one go is one undo step. */ onChange: (description: string, what: string, picture?: string) => void; /** Opens the description at the mistake. */ onFile: () => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const file = useRef<HTMLInputElement>(null);
  let read: unknown;
  try {
    read = JSON.parse(description);
  } catch {
    read = undefined;
  }
  if (!isJson(read))
    return (
      <div className="chip-look">
        <p className="quiet">{text(CHIPS.broken)}</p>
        <Button icon="to" label={text(CHIPS.toFile)} onClick={onFile} />
      </div>
    );
  const d = read;
  const look = objectOf(d.look);
  const display = isJson(d.display) ? d.display : undefined;
  const electric = objectOf(d.electric);
  const controls = Array.isArray(d.controls) ? d.controls.map(objectOf) : [];
  const sides = chipSides(d.pins);
  const kind = look.kind === 'dip' || look.kind === 'picture' ? look.kind : look.kind === undefined && picture ? 'picture' : 'board';

  const put = (change: Json, picture?: string, what = Object.keys(change).join()) => onChange(`${writeJson(Object.fromEntries(Object.entries({ ...d, ...change }).filter(([, v]) => v !== undefined)))}\n`, what, picture);
  const setLook = (change: Json, picture?: string) => put({ look: lean({ ...look, ...change }) }, picture, Object.keys(change).join());
  /** A text can be there in both languages. */
  const said = (v: unknown): string => (typeof v === 'string' ? v : isJson(v) && typeof v[lang] === 'string' ? (v[lang] as string) : '');
  const saying = (v: unknown, words: string): unknown => (isJson(v) ? { ...v, [lang]: words } : words);
  const setSide = (side: Side, words: string) => {
    const names = listed(words);
    while (names.length && !names.at(-1)) names.pop();
    put({ pins: lean({ ...sides, [side]: names }) ?? { left: [] } });
  };
  const setControl = (i: number, change: Json) => put({ controls: controls.map((c, n) => (n === i ? lean({ ...c, ...change }) : c)) });
  const addControl = (id: string, more: Json) => {
    const taken = new Set(controls.map((c) => c.id));
    let name = id;
    for (let n = 2; taken.has(name); n++) name = `${id}${n}`;
    put({ controls: [...controls, { id: name, ...more }] });
  };
  const numberOf = (v: unknown, usual: number): number => (typeof v === 'number' ? v : usual);

  const bring = async (from: File | undefined) => {
    if (!from) return;
    const href = pictureHref(from.name, new Uint8Array(await from.arrayBuffer()));
    const drawing = href && readDrawing(href);
    if (!drawing) return say(CHIPS.badPicture);
    if ('wrong' in drawing) return say(drawing.wrong);
    setLook({ kind: 'picture' }, drawing.href);
  };
  const choose = (to: 'board' | 'dip' | 'picture') => (to === 'picture' && !picture ? file.current?.click() : setLook({ kind: to, ...(to === 'dip' && { width: undefined }) }));
  const supply = Array.isArray(electric.supplyVolts) ? electric.supplyVolts : CHIP_USUAL.supplyVolts;
  const [low, high] = [numberOf(supply[0], CHIP_USUAL.supplyVolts[0]), numberOf(supply[1], CHIP_USUAL.supplyVolts[1])];

  return (
    <div className="chip-look">
      <ChipPicture item={item} />
      <Words label={text(CHIPS.name)} value={said(d.name)} onChange={(v) => put({ name: saying(d.name, v) })} />
      <fieldset>
        <legend>{text(CHIPS.kind)}</legend>
        <div className="switch">
          {(['board', 'dip', 'picture'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => choose(k)}>
              {text(k === 'board' ? CHIPS.board : k === 'dip' ? CHIPS.dip : CHIPS.own)}
            </button>
          ))}
        </div>
        <input
          ref={file}
          type="file"
          accept=".png,.jpg,.jpeg,.svg"
          hidden
          onChange={(e) => {
            const [f] = e.target.files ?? [];
            e.target.value = '';
            void bring(f);
          }}
        />
        {kind === 'picture' && (
          <div className="chip-row">
            <Button icon="picture" label={text(CHIPS.picked)} onClick={() => file.current?.click()} />
            <span className="quiet">{text(CHIPS.pictureText)}</span>
          </div>
        )}
      </fieldset>
      {kind === 'board' && (
        <fieldset>
          <legend>{text(CHIPS.color)}</legend>
          <div className="chip-colors">
            {Object.entries(CHIP_COLORS).map(([color, name]) => (
              <button key={color} type="button" className={color} aria-label={text(name)} title={text(name)} aria-pressed={(look.color ?? 'blue') === color} onClick={() => setLook({ color })} />
            ))}
          </div>
        </fieldset>
      )}
      {kind !== 'dip' && <NumberField label={text(CHIPS.wide)} unit="mm" value={numberOf(look.width, item?.size[0] ?? 25)} min={5} max={200} onChange={(width) => setLook({ width })} />}
      {kind !== 'picture' && <Words label={text(CHIPS.words)} value={said(look.text)} placeholder={look.text === '' ? '' : said(d.name)} onChange={(v) => setLook({ text: v && saying(look.text, v) })} />}

      <h3>{text(CHIPS.pins)}</h3>
      <p className="quiet">{text(CHIPS.pinsText)}</p>
      <div className="chip-two">
        {SIDES.filter((s) => kind !== 'dip' || s === 'left' || s === 'right').map((side) => (
          <Words key={side} late label={text(CHIPS[side])} value={sides[side].join(', ')} onChange={(v) => setSide(side, v)} />
        ))}
      </div>

      <h3>{text(CHIPS.controls)}</h3>
      <p className="quiet">{text(CHIPS.controlsText)}</p>
      {controls.map((c, i) => {
        const type = c.type === 'switch' || c.type === 'choice' ? c.type : 'range';
        const plain = Array.isArray(c.options) && c.options.every((o) => typeof o === 'string');
        return (
          <fieldset key={i} className="chip-control">
            <legend>{text(CHIPS[type])}</legend>
            <Button look="plain" icon="trash" label={`${said(c.label) || String(c.id)}: ${text(CHIPS.remove)}`} onClick={() => put({ controls: controls.length > 1 ? controls.filter((_, n) => n !== i) : undefined })} />
            <div className="chip-two">
              <Words label={text(CHIPS.label)} value={said(c.label)} placeholder={String(c.id)} onChange={(v) => setControl(i, { label: v ? saying(c.label, v) : undefined })} />
              <Words late label={text(CHIPS.id)} value={String(c.id ?? '')} onChange={(v) => setControl(i, { id: v.trim() })} />
            </div>
            {type === 'range' && (
              <div className="chip-three">
                <NumberField label={text(CHIPS.min)} value={numberOf(c.min, 0)} min={-1e9} max={1e9} onChange={(min) => setControl(i, { min, ...(numberOf(c.start, min) < min && { start: min }) })} />
                <NumberField label={text(CHIPS.max)} value={numberOf(c.max, 100)} min={-1e9} max={1e9} onChange={(max) => setControl(i, { max, ...(numberOf(c.start, max) > max && { start: max }) })} />
                <Words label={text(CHIPS.unit)} value={typeof c.unit === 'string' ? c.unit : ''} onChange={(v) => setControl(i, { unit: v || undefined })} />
              </div>
            )}
            {type === 'choice' && plain && <Words late label={text(CHIPS.options)} value={(c.options as string[]).join(', ')} onChange={(v) => setControl(i, { options: listed(v).filter(Boolean) })} />}
          </fieldset>
        );
      })}
      <div className="chip-row">
        <Button icon="plus" label={text(CHIPS.addRange)} onClick={() => addControl('level', { label: text(CHIPS.range), type: 'range', min: 0, max: 100, step: 1, start: 50 })} />
        <Button icon="plus" label={text(CHIPS.addSwitch)} onClick={() => addControl('button', { label: text(CHIPS.switch), type: 'switch' })} />
        <Button icon="plus" label={text(CHIPS.addChoice)} onClick={() => addControl('mode', { label: text(CHIPS.choice), type: 'choice', options: ['A', 'B'] })} />
      </div>

      {kind !== 'dip' && (
        <label className="check chip-check">
          <input type="checkbox" checked={!!display} onChange={(e) => put({ display: e.target.checked ? { width: 128, height: 64 } : undefined })} />
          {text(CHIPS.screen)}
        </label>
      )}
      {display && kind !== 'dip' && (
        <div className="chip-two">
          <NumberField whole label={text(CHIPS.width)} unit={text(CHIPS.dots)} value={numberOf(display.width, 128)} min={1} max={800} onChange={(width) => put({ display: { ...display, width } })} />
          <NumberField whole label={text(CHIPS.height)} unit={text(CHIPS.dots)} value={numberOf(display.height, 64)} min={1} max={800} onChange={(height) => put({ display: { ...display, height } })} />
        </div>
      )}
      <details>
        <summary>{text(CHIPS.electric)}</summary>
        <div className="chip-three">
          <NumberField label={`${text(CHIPS.supply)}, ${text(CHIPS.min).toLocaleLowerCase(lang)}`} unit="V" value={low} min={0.5} max={60} onChange={(v) => put({ electric: { ...electric, supplyVolts: [v, Math.max(v, high)] } })} />
          <NumberField label={`${text(CHIPS.supply)}, ${text(CHIPS.max).toLocaleLowerCase(lang)}`} unit="V" value={high} min={0.5} max={60} onChange={(v) => put({ electric: { ...electric, supplyVolts: [Math.min(v, low), v] } })} />
          <NumberField label={text(CHIPS.draws)} unit="mA" value={numberOf(electric.supplyMilliamps, CHIP_USUAL.supplyMilliamps)} min={0.001} max={5000} onChange={(v) => put({ electric: { ...electric, supplyMilliamps: v } })} />
        </div>
      </details>
    </div>
  );
}
