import { senseOf, type Item, type Sense, type Text } from '@coff/catalog';
import { type AllHands, buildNets, fedVolts, hasContacts, isFed, isFlat, isKnob, isPulse, isTwoWay, itemGrips, lightKeys, nameOf, noteOf, OVERLOAD, pressed, variedOhms, wattsOf, type Items, type Overload, type Placed, type Project, type Solved } from '@coff/project';
import type { Target } from '@coff/canvas';
import { useReducer, useRef } from 'react';
import { useText } from '../store.ts';
import { pinInProgram, pinsToSet, pulseHertz, withContact, withHands, withPin, withPressed, withTouched } from '../power.ts';
import type { Run } from '../run.ts';
import { R } from '../texts-robot.ts';
import { S } from '../texts-scene.ts';
import { W } from '../texts-worlds.ts';
import { BURNT, T } from '../texts.ts';
import { BatteryNow } from './BatteryNow.tsx';
import { ChipControls, ChipTroubles } from './ChipControls.tsx';
import { Files } from './Files.tsx';
import { FeedNow, Unpowered } from './Feed.tsx';
import { Fields } from './Fields.tsx';
import { LastPhoto } from './LastPhoto.tsx';
import { Icon } from './Icon.tsx';
import { TimeSwitch } from './Meter.tsx';
import { OwnView } from './OwnView.tsx';
import { Phone } from './Phone.tsx';
import { useNumber, usePercent } from './numbers.ts';
import { WarmUp } from './WarmUp.tsx';

export interface PowerState {
  hands: AllHands;
  setHands: (hands: AllHands) => void;
  solved: Solved;
  run: Run;
  /** The meter is open and has the switch for the time. */
  metering: boolean;
}

interface Place extends PowerState {
  placed: Placed;
  item: Item;
}

/** Three digits are as many as the sum is worth. */
const useRound = () => {
  const number = useNumber();
  return (v: number) => number(Math.abs(v) < 5e-4 ? 0 : Number(v.toPrecision(3)));
};

type Setting = Pick<Place, 'hands' | 'setHands' | 'placed' | 'item'> & { pin: string };

const canPulse = (item: Item, pin: string): boolean => !!item.pins.find((p) => p.id === pin)?.functions?.includes('PWM');

/** A pin of a board: input, 0, 1 or switching by itself. */
export function PinSwitch({ hands, setHands, placed, item, pin }: Setting) {
  const text = useText();
  const state = hands.get(placed.uid)?.pins?.[pin];
  const options = [
    [undefined, text(T.pinIn)],
    ['low', '0'],
    ['high', '1'],
  ] as const;
  return (
    <div className="switch" role="group" aria-label={pin}>
      {options.map(([value, label]) => (
        <button key={label} type="button" aria-pressed={value === state || (!value && state === 'up')} onClick={() => setHands(withPin(hands, placed.uid, pin, value))}>
          {label}
        </button>
      ))}
      {canPulse(item, pin) && (
        <button type="button" aria-pressed={isPulse(state)} onClick={() => isPulse(state) || setHands(withPin(hands, placed.uid, pin, { duty: 128 / 255, hertz: pulseHertz(item, pin) }))}>
          PWM
        </button>
      )}
    </div>
  );
}

/** What the program made of a pin, and a finger for pins that can feel one. */
export function PinByProgram({ run, placed, pin }: { run: Run; placed: Placed; pin: string }) {
  const text = useText();
  const percent = usePercent();
  const [, show] = useReducer((n: number) => n + 1, 0);
  const c = run.controller(placed.uid);
  if (!c) return null;
  const number = c.board.numbers.get(pin);
  if (number !== undefined && c.touchPins.has(number)) {
    const on = c.touching.has(number);
    return (
      <button type="button" className={`press ${on ? 'down' : ''}`} aria-pressed={on} onClick={() => (on ? c.touching.delete(number) : c.touching.add(number), show())}>
        {text(on ? T.release : T.touchPin)}
      </button>
    );
  }
  const line = number === undefined ? undefined : c.carries.get(number);
  if (line) return <span className="by-program on">{line}</span>;
  const hand = c.hands.get(pin);
  if (isFlat(hand)) return <span className="by-program on">DAC</span>;
  const output = isPulse(hand) || hand === 'high' || hand === 'low';
  return <span className={`by-program ${output && hand !== 'low' ? 'on' : ''}`}>{isPulse(hand) ? `PWM ${percent(hand.duty)}` : hand === 'high' ? '1' : hand === 'low' ? '0' : text(T.pinIn)}</span>;
}

/** How long a switching pin is on, and how fast it switches. */
export function PinPulse({ hands, setHands, placed, item, pin }: Setting) {
  const text = useText();
  const number = useNumber();
  const percent = usePercent();
  const state = hands.get(placed.uid)?.pins?.[pin];
  if (!isPulse(state)) return null;
  const usual = pulseHertz(item, pin);
  const speeds = [1, 10, usual, 5000];
  return (
    <div className="turn pulse">
      <label>
        <span>
          {text(T.pinShare)}
          <b>{percent(state.duty)}</b>
        </span>
        <input type="range" min={0} max={255} step={1} value={Math.round(state.duty * 255)} onChange={(e) => setHands(withPin(hands, placed.uid, pin, { ...state, duty: e.target.valueAsNumber / 255 }))} />
      </label>
      <div className="speeds" role="group" aria-label={text(T.pinSpeed)}>
        {speeds.map((hertz) => (
          <button key={hertz} type="button" className="chip" aria-pressed={state.hertz === hertz} onClick={() => setHands(withPin(hands, placed.uid, pin, { ...state, hertz }))}>
            {hertz >= 1000 ? `${number(hertz / 1000)} kHz` : `${number(hertz)} Hz`}
          </button>
        ))}
      </div>
      <em>
        {text(T.pinWrite).split('{}')[0]}
        <code>{`analogWrite(${pinInProgram(item, pin)}, ${Math.round(state.duty * 255)});`}</code>
      </em>
    </div>
  );
}

/** Voltage and current of a pin, and the switch for it on a board. */
export function PinNow({ hands, setHands, solved, run, placed, item, pin }: Place & { pin: string }) {
  const text = useText();
  const round = useRound();
  const p = item.pins.find((x) => x.id === pin);
  const state = hands.get(placed.uid)?.pins?.[pin];
  const volts = solved.volts(placed.uid, pin);
  const amps = Math.abs(solved.amps(placed.uid, pin));
  const isIo = item.kind === 'board' && p?.kind === 'io' && !run.controller(placed.uid);
  return (
    <section className="now">
      <h3>{text(T.powerNow)}</h3>
      {p?.kind === 'io' && run.controller(placed.uid) && (
        <p className="programmed">
          {text(T.pinByProgram)}
          <PinByProgram run={run} placed={placed} pin={pin} />
        </p>
      )}
      {isIo && <PinSwitch hands={hands} setHands={setHands} placed={placed} item={item} pin={pin} />}
      {isIo && <PinPulse hands={hands} setHands={setHands} placed={placed} item={item} pin={pin} />}
      {isIo && (!state || state === 'up') && (
        <label className="check">
          <input type="checkbox" checked={state === 'up'} onChange={(e) => setHands(withPin(hands, placed.uid, pin, e.target.checked ? 'up' : undefined))} />
          {text(T.pinUp)}
        </label>
      )}
      <dl>
        <Fact name={text(T.volts)} value={volts === undefined ? text(T.pinFloats) : `${round(volts)} V`} />
        <Fact name={text(T.current)} value={amps > 5e-7 ? `${round(amps * 1000)} mA` : text(T.noCurrent)} />
      </dl>
      {volts === undefined && isIo && !state && <p className="quiet">{text(T.pinFloatsText)}</p>}
    </section>
  );
}

const Fact = ({ name, value }: { name: string; value: string }) => (
  <div>
    <dt>{name}</dt>
    <dd>{value}</dd>
  </div>
);

type Handed = Pick<Place, 'hands' | 'setHands' | 'placed' | 'item'> & { run?: Run };

/** Can a person do something with this part while the power is on? */
const isMovable = (item: Item): boolean => hasContacts(item) || (item.kind === 'board' && itemGrips(item).some((g) => g.pin !== undefined)) || isKnob(item) || !!item.varies || !!item.senses?.length || !!item.own?.controls.length;

/** Button, switch, knob, light or the warmth around a sensor: what a hand does to a part. */
export function ItemHands(props: Handed) {
  return (
    <>
      <Turned {...props} />
      {props.item.senses?.map((sense) => <Around key={sense.id} {...props} sense={sense} />)}
      {props.item.camera && <BeforeCamera {...props} />}
      {props.item.own && <ChipControls {...props} />}
      <Contacts {...props} />
    </>
  );
}

/** A remote control. A button is held down as long as a finger or a key is on it, but long enough for one message. */
function Remote({ title, buttons, value, set }: { title: string; buttons: readonly string[]; value: number; set: (v: number) => void }) {
  const change = useRef(set);
  change.current = set;
  const since = useRef(0);
  const down = (i: number) => {
    since.current = performance.now();
    set(i + 1);
  };
  const up = () => {
    if (value) setTimeout(() => change.current(0), Math.max(0, 100 - (performance.now() - since.current)));
  };
  return (
    <div className="remote" role="group" aria-label={title}>
      <span>{title}</span>
      {buttons.map((label, i) => (
        <button
          key={label}
          type="button"
          className={`press ${value === i + 1 ? 'down' : ''}`}
          aria-pressed={value === i + 1}
          onPointerDown={() => down(i)}
          onPointerUp={up}
          onPointerLeave={up}
          onPointerCancel={up}
          onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && down(i)}
          onKeyUp={up}
          onBlur={up}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Things of which one lies there until it is taken away. */
function Choice({ title, buttons, value, set }: { title: string; buttons: readonly string[]; value: number; set: (v: number) => void }) {
  return (
    <div className="remote two" role="group" aria-label={title}>
      <span>{title}</span>
      {buttons.map((label, i) => (
        <button key={label} type="button" className={`press ${value === i + 1 ? 'down' : ''}`} aria-pressed={value === i + 1} onClick={() => set(value === i + 1 ? 0 : i + 1)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** The camera of a board: what the person holds before it, and the last picture it took. */
function BeforeCamera({ hands, placed, run }: Handed) {
  return (
    <>
      {run && <OwnView run={run} uid={placed.uid} view={hands.get(placed.uid)?.sense?.view ?? 0} />}
      <LastPhoto photo={run?.photo(placed.uid)} />
    </>
  );
}

/** What a sensor feels. */
function Around({ hands, setHands, placed, sense, run }: Handed & { sense: Sense }) {
  const text = useText();
  const number = useNumber();
  const { id, title, unit, min, max, start, step, wide, flips, buttons: all, several } = senseOf(sense);
  // A module may have fewer fields than the longest row of them.
  const buttons = all?.slice(0, max);
  // On a robot it is the floor that decides, and in a place the place. Some sliders move the place with them.
  const noticed = run?.noticed(placed.uid)?.sense?.[id];
  const moves = !!run?.scene?.pushes(placed.uid, id);
  const value = noticed ?? hands.get(placed.uid)?.sense?.[id] ?? start;
  const set = (v: number) => (moves ? run!.inScene((s) => s.push(placed.uid, id, v)) : setHands(withHands(hands, placed.uid, { sense: { ...hands.get(placed.uid)?.sense, [id]: v } })));
  if (buttons) {
    const Row = flips ? Choice : Remote;
    const labels = buttons.map((b) => (typeof b === 'string' ? b : text(b)));
    if (several) return <Fields title={text(title)} buttons={labels} uid={placed.uid} sense={id} hands={hands} setHands={setHands} />;
    return <Row title={text(title)} buttons={labels} value={value} set={set} />;
  }
  if (flips)
    return (
      <button type="button" className={`press ${value ? 'down' : ''}`} aria-pressed={value > 0} disabled={noticed !== undefined && !moves} title={noticed !== undefined ? text(moves ? S.shared : run?.scene ? S.measured : run?.world ? W.measured : R.measured) : undefined} onClick={() => set(value ? 0 : 1)}>
        {text(title)}
      </button>
    );
  // Over several powers of ten each step of the slider is a share and not an amount.
  const least = Math.max(min, step);
  const [at, from] = wide ? [Math.log(value / least) / Math.log(max / least), (t: number) => Number((least * (max / least) ** t).toPrecision(2))] : [value, (v: number) => v];
  return (
    <label className="turn">
      <span>
        {text(title)}
        <b>{unit === '%' ? text({ tr: `${value < 0 ? '-' : ''}%${number(Math.abs(value))}`, en: `${number(value)}%` }) : `${number(value)}${unit === '°' ? '' : ' '}${unit}`}</b>
      </span>
      <input type="range" min={wide ? 0 : min} max={wide ? 1 : max} step={wide ? 0.005 : step} value={at} disabled={noticed !== undefined && !moves} onChange={(e) => set(from(e.target.valueAsNumber))} />
      {noticed !== undefined && <em>{text(moves ? S.shared : run?.scene ? S.measured : run?.world ? W.measured : R.measured)}</em>}
    </label>
  );
}

function Turned({ hands, setHands, placed, item, run }: Handed) {
  const text = useText();
  const round = useRound();
  const hand = hands.get(placed.uid);
  if (isKnob(item) || item.varies) {
    const noticed = run?.noticed(placed.uid)?.turned;
    const moves = !!run?.scene?.pushesTurn(placed.uid);
    const at = noticed ?? hand?.turned ?? 0.5;
    const steps = item.varies?.steps;
    const ohms = steps && variedOhms(steps, at);
    return (
      <label className="turn">
        <span>
          {text(item.varies?.what ?? T.knob)}
          {ohms !== undefined && <b>{ohms >= 1e6 ? `${round(ohms / 1e6)} MΩ` : ohms >= 1000 ? `${round(ohms / 1000)} kΩ` : `${round(ohms)} Ω`}</b>}
        </span>
        <input type="range" min={0} max={1} step={0.005} value={at} disabled={noticed !== undefined && !moves} onChange={(e) => (moves ? run!.inScene((s) => s.pushTurn(placed.uid, e.target.valueAsNumber)) : setHands(withHands(hands, placed.uid, { turned: e.target.valueAsNumber })))} />
        {noticed !== undefined && <em>{text(moves ? S.shared : run?.scene ? S.measured : run?.world ? W.measured : R.measured)}</em>}
        {steps && (
          <span className="ends">
            <em>{text(steps[0]!.label)}</em>
            <em>{text(steps.at(-1)!.label)}</em>
          </span>
        )}
      </label>
    );
  }
  return null;
}

function Contacts({ hands, setHands, placed, item }: Handed) {
  const text = useText();
  const hand = hands.get(placed.uid);
  const buttons = item.kind === 'board' ? itemGrips(item).filter((g) => g.pin !== undefined).reverse() : [];
  if (buttons.length)
    return (
      <div className="presses">
        {buttons.map(({ id, pin, does }) => {
          const down = !!(does === 'touch' ? hand?.touched : hand?.pressed)?.includes(pin!);
          return (
            <button key={pin} type="button" className={`press ${down ? 'down' : ''}`} aria-pressed={down} onClick={() => setHands((does === 'touch' ? withTouched : withPressed)(hands, placed.uid, pin!, !down))}>
              {text(item.drawing.find((s) => s.id === id)!.title!)}
            </button>
          );
        })}
      </div>
    );
  if (!hasContacts(item)) return null;
  const contacts = pressed(item).map((i) => [item.contacts![i]!, i] as const);
  const keys = itemGrips(item, placed.props).filter((k) => k.label);
  const columns = new Set(keys.map((k) => k.at[0])).size;
  const closed = (i: number) => !!hand?.closed?.includes(i);
  if (isTwoWay(item))
    return (
      <div className="switch" role="group" aria-label={text(T.way)}>
        {item.contacts!.map((pair, i) => (
          <button key={pair.join()} type="button" aria-pressed={closed(1) === (i === 1)} onClick={() => setHands(withContact(hands, placed.uid, 1, i === 1))}>
            {pair.join(' – ')}
          </button>
        ))}
      </div>
    );
  return (
    <div className="presses" style={keys.length ? { display: 'grid', gridTemplateColumns: `repeat(${columns}, 1fr)` } : undefined}>
      {contacts.map(([pair, i]) => (
        <button key={pair.join()} type="button" className={`press ${closed(i) ? 'down' : ''}`} aria-pressed={contacts.length > 1 ? closed(i) : undefined} onClick={() => setHands(withContact(hands, placed.uid, i, !closed(i)))}>
          {contacts.length === 1 ? text(closed(i) ? T.release : T.press) : (keys.find((k) => k.contact === i)?.label ?? byPins(item, pair))}
        </button>
      ))}
    </div>
  );
}

/** A contact without a name of its own: its pins, or the one that is not ground. */
const byPins = (item: Item, pair: readonly string[]): string => (item.category === 'switch' && item.pins.some((p) => p.id === pair[1] && p.kind === 'ground') ? pair[0]! : pair.join(' – '));

/** A step motor that stands or trembles, because it cannot keep up with its coils. */
function Lost({ run, uid, onPick }: { run: Run; uid: string; onPick?: () => void }) {
  const text = useText();
  if (!run.stands(uid)?.lost) return null;
  return (
    <button type="button" className="finding caution" onClick={onPick} disabled={!onPick}>
      <Icon name="warn" />
      <span>{text(T.stepsLost)}</span>
    </button>
  );
}

/** A part that carried too much for too long. */
function Burnt({ run, uid, name }: { run: Run; uid: string; name?: string | undefined }) {
  const text = useText();
  const round = useRound();
  const what = run.burnt.get(uid)?.overload;
  if (!what) return null;
  return (
    <div className="note danger burnt">
      <Icon name="danger" />
      <span title={what.kind === 'blown' ? undefined : text(BURNT.hint)}>
        {name && <strong>{name}</strong>}
        {text(what.kind === 'light' ? BURNT.light : what.kind === 'blown' ? BURNT.blown : BURNT.heat).replace('{1}', round(what.value)).replace('{2}', round(what.max))}
        <button type="button" className="chip" onClick={() => run.replace(uid)}>
          {text(BURNT.again)}
        </button>
      </span>
    </div>
  );
}

/** What flows through a part right now. */
export function ItemNow(props: Place) {
  const { placed, item, solved, run } = props;
  const text = useText();
  const number = useNumber();
  const stands = run.stands(placed.uid);
  const facts = useFacts(item, placed.uid, solved, stands?.perMinute);
  if (stands?.perMinute !== undefined) {
    // Three digits are enough, the rest only flickers.
    const speed = Math.abs(stands.perMinute);
    facts.push([text(T.speed), `${number(speed < 1 ? 0 : Number(speed.toPrecision(3)))} ${text(T.perMinute)}`]);
  } else if (stands) facts.push([text(T.stands), `${Math.round(stands.shows)}°`]);
  const hertz = run.sounds.get(placed.uid)?.hertz;
  const note = hertz && noteOf(hertz);
  if (hertz) facts.push([text(T.sound), `${number(Math.round(hertz))} Hz${note ? ` (${text(note)})` : ''}`]);
  return (
    <section className="now">
      <h3>{text(T.powerNow)}</h3>
      {item.kind === 'board' && <FeedNow run={run} uid={placed.uid} />}
      <WarmUp {...props} />
      <ItemHands {...props} />
      {item.own && <ChipTroubles run={run} uid={placed.uid} />}
      <Phone run={props.run} uid={placed.uid} />
      <Files run={props.run} uid={placed.uid} />
      <Overloads {...props} uid={placed.uid} />
      <Lost run={run} uid={placed.uid} />
      <Burnt run={run} uid={placed.uid} />
      <BatteryNow run={run} uid={placed.uid} />
      {facts.length > 0 && (
        <dl>
          {facts.map(([name, value]) => (
            <Fact key={name} name={name} value={value} />
          ))}
        </dl>
      )}
    </section>
  );
}

/** More lights than this are counted, not listed. */
const MANY = 10;
/** The two lights of an LED with two legs have nothing but their color. */
const COLOR_NAMES: Record<string, Text> = { R: T.lampRed, G: T.lampGreen };

function useFacts(item: Item, uid: string, solved: Solved, perMinute?: number): [string, string][] {
  const text = useText();
  const round = useRound();
  const milliamps = (amps: number) => (Math.abs(amps) > 5e-7 ? `${round(Math.abs(amps) * 1000)} mA` : text(T.noCurrent));
  const out: [string, string][] = [];
  const lamps = item.leds ?? (item.category === 'led' ? [['A', 'K'] as [string, string]] : []);
  const lights = lightKeys(item).flatMap((names) => {
    const name = names.find((n) => solved.light(uid, n) !== undefined);
    return name === undefined ? [] : [[name, solved.light(uid, name)!] as const];
  });
  // A display has too many of them for a list. The drawing shows which ones are on.
  if (lights.length > MANY) {
    const most = Math.max(...lights.map(([, amps]) => amps));
    // These are means of the last moments. A dot that a running text only passed does not count.
    out.push([text(T.lampsOn), `${lights.filter(([, amps]) => amps > Math.max(2e-5, most / 4)).length} / ${lights.length}`]);
    if (most > 2e-5) out.push([text(T.lampMost), milliamps(most)]);
  } else {
    for (const [name, amps] of lights) {
      const how = amps > 5e-4 ? T.lampOn : amps > 2e-5 ? T.lampDim : T.lampOff;
      out.push([lamps.length < 2 ? text(T.lamp) : item.pins.length === 2 && COLOR_NAMES[name] ? text(COLOR_NAMES[name]) : name, amps > 2e-5 ? `${text(how)} · ${milliamps(amps)}` : text(how)]);
    }
  }
  if (item.kind === 'board') {
    for (const p of item.pins) {
      const amps = -solved.amps(uid, p.id);
      if (p.kind === 'rail' && amps > 5e-7) out.push([p.id, milliamps(amps)]);
    }
    return out;
  }
  if (lamps.length > 1) return out;
  const [a, b] = item.pins;
  if (item.pins.length === 2 && a && b && item.pins.every((p) => p.kind === 'passive')) {
    const [x, y] = [solved.volts(uid, a.id), solved.volts(uid, b.id)];
    if (x !== undefined && y !== undefined) out.push([text(T.across), `${round(Math.abs(x - y))} V`]);
    if (!lamps.length) out.push([text(T.current), milliamps(solved.amps(uid, a.id))]);
    if (item.category === 'motor') {
      const volts = x === undefined || y === undefined ? 0 : Math.abs(x - y);
      const least = item.limits.supplyVoltsMin?.value ?? 0;
      const back = x !== undefined && y !== undefined && x < y;
      // How it turns is known for most motors, the others go by their voltage.
      const turns = perMinute === undefined ? volts >= Math.max(0.3, least * 0.9) : Math.abs(perMinute) >= 1;
      const starts = item.works?.as === 'motor' ? item.works.spins?.[0]?.[0] : undefined;
      const held = perMinute !== undefined && starts !== undefined && volts > starts;
      out.push([text(T.motor), text(turns ? (back ? T.motorBack : T.motorTurns) : volts < 0.3 ? T.motorStands : held ? T.motorHeld : T.motorWeak)]);
    }
  } else {
    const fed = fedVolts(item, uid, solved);
    const plus = item.pins.filter((p) => p.kind === 'supply').reduce((sum, p) => sum + solved.amps(uid, p.id), 0);
    if (fed !== undefined) out.push([text(T.gets), `${round(fed)} V`], [text(T.current), milliamps(plus)]);
    for (const p of item.pins) {
      if (p.kind === 'rail' && solved.volts(uid, p.id) !== undefined) out.push([p.id, `${round(solved.volts(uid, p.id)!)} V · ${milliamps(solved.amps(uid, p.id))}`]);
      else if (p.functions?.some((f) => f === 'SINK' || f === 'BASE' || f === 'GATE')) out.push([p.id, `${solved.volts(uid, p.id) === undefined ? text(T.pinFloats) : `${round(solved.volts(uid, p.id)!)} V`} · ${milliamps(solved.amps(uid, p.id))}`]);
    }
  }
  const watts = wattsOf(item, uid, solved);
  if (watts !== undefined && watts > 5e-4 && item.category !== 'motor') out.push([text(T.heat), `${round(watts)} W`]);
  return out;
}

/** Nothing breaks, the circuit only does not do what it should. */
const mild = ({ kind }: Overload): boolean => kind === 'limited' || kind === 'tripped' || kind === 'under' || kind === 'over';

/** Everything that carries too much, or only what concerns one item. */
export function Overloads({ solved, uid, project, items, onPick }: PowerState & { uid?: string; project?: Project; items?: Items; onPick?: (t: Target) => void }) {
  const text = useText();
  const round = useRound();
  const say = (o: Overload) => text(OVERLOAD[o.kind]).replace('{0}', o.pin ?? '').replace('{1}', round(o.value)).replace('{2}', round(o.max));
  const list = solved.overloads.filter((o) => !uid || o.uid === uid);
  if (!list.length) return null;
  return (
    <ul className="findings">
      {list.map((o) => {
        const placed = project?.items.find((i) => i.uid === o.uid);
        const item = placed && items?.get(placed.item);
        return (
          <li key={o.uid + o.kind + (o.pin ?? '')}>
            <button type="button" className={`finding ${mild(o) ? 'caution' : 'danger'}`} onClick={() => onPick?.({ type: 'item', uid: o.uid })}>
              <Icon name={mild(o) ? 'warn' : 'danger'} />
              <span>
                {placed && item && <strong>{text(nameOf(placed, item))}</strong>}
                {say(o)}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Everything a person can switch in this circuit, in one place. */
export function PowerPanel(props: PowerState & { project: Project; items: Items; /** Nothing on this desk can be changed. */ locked?: boolean; onPick: (t: Target) => void }) {
  const { project, items, solved, hands, onPick } = props;
  const text = useText();
  const round = useRound();
  const nets = buildNets(project, items);
  const present = project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item ? [{ placed, item }] : [];
  });
  const boards = present.filter(({ item }) => item.kind === 'board');
  const movable = present.filter(({ placed, item }) => isMovable(item) && (item.kind === 'part' || props.run.programs.has(placed.uid)));
  const skipped = present.filter(({ placed, item }) => solved.skipped.includes(placed.uid) && isFed(item, placed.uid, solved));
  if (!solved.settled) return <p className="note caution"><Icon name="warn" /><span>{text(T.powerLost)}</span></p>;
  if (!boards.length && !present.some(({ item }) => item.category === 'power')) return <p className="quiet">{text(T.powerNoBoard)}</p>;
  return (
    <>
      {solved.short && (
        <button type="button" className="finding danger" onClick={() => onPick({ type: 'pin', uid: solved.short!.uid, pin: solved.short!.pin })}>
          <Icon name="danger" />
          <span>{text(T.powerShort).replace('{}', solved.short.pin)}</span>
        </button>
      )}
      <Unpowered project={project} items={items} run={props.run} locked={!!props.locked} onPick={onPick} />
      <Overloads {...props} />
      {present.map(({ placed }) => <Lost key={placed.uid} run={props.run} uid={placed.uid} onPick={() => onPick({ type: 'item', uid: placed.uid })} />)}
      {present.map(({ placed, item }) => <Burnt key={placed.uid} run={props.run} uid={placed.uid} name={text(nameOf(placed, item))} />)}
      {!props.metering && (
        <section className="now">
          <h3>{text(T.pace)}</h3>
          <TimeSwitch run={props.run} />
        </section>
      )}
      {boards.map(({ placed, item }) => {
        const c = props.run.controller(placed.uid);
        // The Uno has holes for SDA and A4, which are the same pin. The one with a wire stands for both.
        const twin = (pin: string) => (c?.board.ids.get(c.board.numbers.get(pin) ?? -1) ?? []).some((other) => other !== pin && !nets.of(placed.uid, pin) && !!nets.of(placed.uid, other));
        const pins = pinsToSet(item, (pin) => !!nets.of(placed.uid, pin) || !!c?.used.has(c.board.numbers.get(pin) ?? -1)).filter((pin) => !c || (c.used.has(c.board.numbers.get(pin) ?? -1) && !twin(pin)));
        return (
          pins.length > 0 && (
            <section key={placed.uid} className="now">
              <h3>{boards.length > 1 ? text(nameOf(placed, item)) : text(T.powerPins)}</h3>
              <ul className="set-pins">
                {pins.map((pin) => {
                  const volts = solved.volts(placed.uid, pin);
                  const asked = hands.get(placed.uid)?.pins?.[pin];
                  return (
                    <li key={pin}>
                      <button type="button" className="pin-name" onClick={() => item.pins.some((p) => p.id === pin) && onPick({ type: 'pin', uid: placed.uid, pin })}>
                        <code>{pin}</code>
                        <em>{volts !== undefined ? `${round(volts)} V` : asked || solved.short || c ? '' : text(T.pinFloats)}</em>
                      </button>
                      {c ? (
                        <PinByProgram run={props.run} placed={placed} pin={pin} />
                      ) : (
                        <>
                          <PinSwitch {...props} placed={placed} item={item} pin={pin} />
                          <PinPulse {...props} placed={placed} item={item} pin={pin} />
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )
        );
      })}
      {movable.length > 0 && (
        <section className="now">
          <h3>{text(T.powerHands)}</h3>
          {movable.map(({ placed, item }) => (
            <div key={placed.uid} className="hand">
              <button type="button" className="pin-name" onClick={() => onPick({ type: 'item', uid: placed.uid })}>
                {text(nameOf(placed, item))}
              </button>
              <ItemHands {...props} placed={placed} item={item} />
            </div>
          ))}
        </section>
      )}
      <Phone run={props.run} />
      {skipped.length > 0 && <p className="quiet">{`${text(T.powerSkipped)} ${skipped.map(({ placed, item }) => text(nameOf(placed, item))).join(', ')}.`}</p>}
    </>
  );
}
