import { LED_COLORS, limitOf, type Text } from '@coff/catalog';
import { bandChoices, bandsToOhms, batteryHours, capacitorCode, divider, dividerFor, ledResistor, ohmsToBands, ohmText, TOLERANCE, type Band } from '@coff/project';
import { useState, type ReactNode } from 'react';
import { useLock } from '../assistant/use.ts';
import { Button } from '../parts/Button.tsx';
import { Icon, type IconName } from '../parts/Icon.tsx';
import { NumberField } from '../parts/NumberField.tsx';
import { PictureTool } from '../parts/PictureTool.tsx';
import { useNumber } from '../parts/numbers.ts';
import { Thumb } from '../parts/Thumb.tsx';
import { routeHash, useApp, useItem, useText } from '../store.ts';
import { F } from '../texts-follow.ts';
import { BAND, TOOL } from '../texts.ts';

const TOOLS: { id: string; icon: IconName; name: Text; page: () => ReactNode }[] = [
  { id: 'led', icon: 'bolt', name: TOOL.led, page: LedTool },
  { id: 'bands', icon: 'bands', name: TOOL.bands, page: BandTool },
  { id: 'divider', icon: 'wire', name: TOOL.divider, page: DividerTool },
  { id: 'ohm', icon: 'pulse', name: TOOL.ohm, page: OhmTool },
  { id: 'battery', icon: 'battery', name: TOOL.battery, page: BatteryTool },
  { id: 'capacitor', icon: 'chip', name: TOOL.capacitor, page: CapacitorTool },
  { id: 'picture', icon: 'picture', name: TOOL.picture, page: PictureTool },
];

export function ToolsScreen({ id }: { id?: string }) {
  const text = useText();
  const tool = TOOLS.find((t) => t.id === id) ?? TOOLS[0]!;
  const Page = tool.page;
  const locked = useLock();
  return (
    <div className="tools">
      <nav aria-label={text(TOOL.all)}>
        {TOOLS.map((t) => (
          <a key={t.id} href={routeHash({ screen: 'tools', id: t.id })} aria-current={t === tool ? 'page' : undefined}>
            <Icon name={t.icon} />
            {text(t.name)}
          </a>
        ))}
        {!locked && (
          <a href={routeHash({ screen: 'assistant' })}>
            <Icon name="talk" />
            {text(F.title)}
          </a>
        )}
      </nav>
      <section key={tool.id}>
        <h1>{text(tool.name)}</h1>
        <Page />
      </section>
    </div>
  );
}

/** Fields on the left, a picture and the answer on the right. */
function Sum({ note, fields, picture, children }: { note: string; fields: ReactNode; picture?: ReactNode; children: ReactNode }) {
  return (
    <>
      <p className="lead">{note}</p>
      <div className="sum">
        <div className="fields">{fields}</div>
        <div className="answer" aria-live="polite">
          {picture && <div className="answer-picture">{picture}</div>}
          {children}
        </div>
      </div>
    </>
  );
}

const useOhms = () => {
  const lang = useApp((s) => s.lang);
  return (ohms: number) => ohmText(ohms, lang);
};

function LedTool() {
  const text = useText();
  const number = useNumber();
  const ohms = useOhms();
  const led = useItem('generic/led-5mm');
  const [supply, setSupply] = useState(5);
  const [color, setColor] = useState<keyof typeof LED_COLORS>('red');
  const [milliamps, setMilliamps] = useState(10);
  const [count, setCount] = useState(1);
  if (!led) return null;
  const at = { props: { color } };
  const forward = limitOf(led, 'forwardVolts', at)!.value;
  const most = limitOf(led, 'forwardMilliampsMax', at)!.value;
  const sum = ledResistor(supply, forward, milliamps, count);
  const choices = led.props!.color!.type === 'choice' ? led.props!.color!.options : [];
  return (
    <Sum
      note={text(TOOL.ledNote)}
      fields={
        <>
          <NumberField label={text(TOOL.supply)} unit="V" value={supply} min={0} max={48} onChange={setSupply} quick={[3.3, 5, 9, 12]} />
          <div className="field">
            <span>{text(TOOL.ledColor)}</span>
            <div className="colors">
              {choices.map((o) => (
                <button key={o.value} type="button" aria-label={text(o.label)} title={text(o.label)} aria-pressed={color === o.value} style={{ background: LED_COLORS[o.value as keyof typeof LED_COLORS] }} onClick={() => setColor(o.value as keyof typeof LED_COLORS)} />
              ))}
            </div>
          </div>
          <NumberField label={text(TOOL.ledCurrent)} unit="mA" value={milliamps} min={0.1} max={1000} onChange={setMilliamps} quick={[5, 10, 15]} />
          <NumberField label={text(TOOL.ledCount)} value={count} min={1} max={20} whole onChange={setCount} />
        </>
      }
      picture={
        <>
          <Thumb key={color} id="generic/led-5mm" props={{ color }} width={110} height={120} />
          {sum && <Thumb key={sum.ohms} id="generic/resistor" props={{ ohms: sum.ohms }} width={190} height={70} />}
        </>
      }
    >
      {sum ? (
        <>
          <strong className="big">{ohms(sum.ohms)}</strong>
          <p>{fill(text(TOOL.ledAnswer), number(round(sum.milliamps)))}</p>
          {milliamps > most ? (
            <Warning>{fill(text(TOOL.ledTooMuch), number(most))}</Warning>
          ) : milliamps > 20 ? (
            <Warning>{text(TOOL.ledPin)}</Warning>
          ) : null}
          {sum.milliwatts > 200 && <Warning>{fill(text(TOOL.hot), number(round(sum.milliwatts)))}</Warning>}
          <How>
            {`(${number(supply)} V − ${count > 1 ? `${count} × ` : ''}${number(forward)} V) ÷ ${number(milliamps)} mA = ${ohms(round(sum.exact))}. ${text(TOOL.ledHow)}`}
          </How>
        </>
      ) : (
        <Warning>{fill(text(TOOL.ledDark), number(round(forward * count)))}</Warning>
      )}
    </Sum>
  );
}

const BAND_TONES: Record<Band, string> = { black: '#1c1a19', brown: '#6b3f1f', red: '#d03a2b', orange: '#ef7f1a', yellow: '#f2cd2e', green: '#3a9b4c', blue: '#2f63c9', purple: '#7d4bb0', gray: '#8a8d90', white: '#f4f4f2', gold: '#c9a24a', silver: '#c3c7cb' };

function BandTool() {
  const text = useText();
  const number = useNumber();
  const ohms = useOhms();
  const [bands, setBands] = useState<Band[]>(['red', 'red', 'brown', 'gold']);
  const value = bandsToOhms(bands);
  const off = TOLERANCE[bands.at(-1)!]!;
  const count = bands.length as 4 | 5;
  const change = (n: 4 | 5) => n !== count && setBands(ohmsToBands(value, n) ?? (n === 4 ? ['red', 'red', 'brown', 'gold'] : ['red', 'red', 'black', 'black', 'brown']));
  return (
    <Sum
      note={text(TOOL.bandsNote)}
      fields={
        <>
          <div className="switch" role="group" aria-label={text(TOOL.bandCount)}>
            {([4, 5] as const).map((n) => (
              <button key={n} type="button" aria-pressed={count === n} onClick={() => change(n)}>
                {`${n} ${text(TOOL.bandWord)}`}
              </button>
            ))}
          </div>
          {bands.map((band, place) => (
            <div className="field" key={`${count}${place}`}>
              <span>
                {`${place + 1}. ${text(TOOL.band)}: `}
                <b>{text(BAND[band])}</b>
              </span>
              <div className="colors small">
                {bandChoices(place, count).map((b) => (
                  <button key={b} type="button" aria-label={text(BAND[b])} title={text(BAND[b])} aria-pressed={band === b} style={{ background: BAND_TONES[b] }} onClick={() => setBands(bands.map((x, i) => (i === place ? b : x)))} />
                ))}
              </div>
            </div>
          ))}
        </>
      }
      picture={<BigResistor bands={bands} />}
    >
      <strong className="big">{ohms(value)}</strong>
      <p>{fill(text(TOOL.bandsAnswer), number(off), ohms(round(value * (1 - off / 100))), ohms(round(value * (1 + off / 100))))}</p>
      <NumberField label={text(TOOL.bandsBack)} unit="Ω" value={value} min={0.1} max={1e9} onChange={(v) => setBands(ohmsToBands(v, count) ?? bands)} />
      <How>{fill(text(TOOL.bandsHow), String(count - 2))}</How>
    </Sum>
  );
}

function BigResistor({ bands }: { bands: readonly Band[] }) {
  const x = bands.length === 4 ? [78, 112, 146, 216] : [76, 104, 132, 160, 220];
  return (
    <svg viewBox="0 0 320 90" width="320" role="img" aria-hidden="true">
      <defs>
        <linearGradient id="body" x2="0" y2="1">
          <stop offset="0" stopColor="#efdcb8" />
          <stop offset=".45" stopColor="#d9bf93" />
          <stop offset="1" stopColor="#93805e" />
        </linearGradient>
        <linearGradient id="shade" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".32" />
          <stop offset=".45" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity=".4" />
        </linearGradient>
        <clipPath id="shape">
          <path d="M50 27Q50 15 66 15Q86 15 92 21H228Q234 15 254 15Q270 15 270 27V63Q270 75 254 75Q234 75 228 69H92Q86 75 66 75Q50 75 50 63z" />
        </clipPath>
      </defs>
      <path d="M0 45H320" stroke="#b9c2c6" strokeWidth="5" />
      <g clipPath="url(#shape)">
        <rect x="50" y="10" width="220" height="70" fill="url(#body)" />
        {bands.map((b, i) => (
          <g key={i}>
            <rect x={x[i]} y="10" width="16" height="70" fill={BAND_TONES[b]} />
            <rect x={x[i]} y="10" width="16" height="70" fill="url(#shade)" />
          </g>
        ))}
      </g>
    </svg>
  );
}

function DividerTool() {
  const text = useText();
  const number = useNumber();
  const ohms = useOhms();
  const [supply, setSupply] = useState(5);
  const [upper, setUpper] = useState(1000);
  const [lower, setLower] = useState(1800);
  const [wanted, setWanted] = useState(3.3);
  const sum = divider(supply, upper, lower);
  const best = dividerFor(supply, wanted);
  return (
    <Sum
      note={text(TOOL.dividerNote)}
      fields={
        <>
          <NumberField label={text(TOOL.dividerIn)} unit="V" value={supply} min={0} max={48} onChange={setSupply} quick={[5, 9, 12]} />
          <NumberField label={text(TOOL.dividerUpper)} unit="Ω" value={upper} min={0} max={1e7} onChange={setUpper} />
          <NumberField label={text(TOOL.dividerLower)} unit="Ω" value={lower} min={0} max={1e7} onChange={setLower} />
          <div className="with-button">
            <NumberField label={text(TOOL.dividerWant)} unit="V" value={wanted} min={0} max={48} onChange={setWanted} />
            <Button label={text(TOOL.dividerFind)} disabled={!best} onClick={() => best && (setUpper(best[0]), setLower(best[1]))} />
          </div>
        </>
      }
      picture={<DividerPicture top={`${number(supply)} V`} upper={ohms(upper)} lower={ohms(lower)} out={sum ? `${number(round(sum.volts))} V` : ''} />}
    >
      {sum && (
        <>
          <strong className="big">{`${number(round(sum.volts))} V`}</strong>
          <p>{fill(text(TOOL.dividerAnswer), number(round(sum.milliamps)))}</p>
          <p className="quiet">{text(sum.volts <= 3.3 + 1e-9 ? TOOL.dividerSafe : sum.volts <= 5 ? TOOL.dividerFive : TOOL.dividerHigh)}</p>
          <Warning soft>{text(TOOL.dividerSignal)}</Warning>
          <How>{`${number(supply)} V × ${ohms(lower)} ÷ (${ohms(upper)} + ${ohms(lower)})`}</How>
        </>
      )}
    </Sum>
  );
}

function DividerPicture({ top, upper, lower, out }: { top: string; upper: string; lower: string; out: string }) {
  const box = (y: number) => <rect x="62" y={y} width="16" height="42" rx="3" fill="#d9bf93" stroke="#5c4d33" />;
  return (
    <svg viewBox="0 0 260 200" width="260" role="img" aria-hidden="true" className="schematic">
      <path d="M70 14V186M70 100H168" />
      {box(36)}
      {box(120)}
      <circle cx="70" cy="100" r="4" />
      <circle cx="70" cy="14" r="4" className="hot" />
      <circle cx="168" cy="100" r="4" className="live" />
      <path d="M58 186H82M63 191H77M67 196H73" />
      <text x="84" y="19">{top}</text>
      <text x="88" y="62">{upper}</text>
      <text x="88" y="146">{lower}</text>
      <text x="178" y="105" className="live">{out}</text>
      <text x="88" y="190">GND</text>
    </svg>
  );
}

const OHM = { volts: 'V', milliamps: 'mA', ohms: 'Ω' } as const;
type OhmName = keyof typeof OHM;

function OhmTool() {
  const text = useText();
  const number = useNumber();
  const ohms = useOhms();
  const [wanted, setWanted] = useState<OhmName>('milliamps');
  const [values, setValues] = useState({ volts: 5, milliamps: 20, ohms: 250 });
  const { volts, milliamps } = values;
  const found = wanted === 'volts' ? (milliamps * values.ohms) / 1000 : wanted === 'milliamps' ? (volts / values.ohms) * 1000 : (volts / milliamps) * 1000;
  const all = { ...values, [wanted]: found };
  const show = (name: OhmName, v: number) => (name === 'ohms' ? ohms(round(v)) : `${number(round(v))} ${OHM[name]}`);
  const names = Object.keys(OHM) as OhmName[];
  const [a, b] = names.filter((n) => n !== wanted) as [OhmName, OhmName];
  return (
    <Sum
      note={text(TOOL.ohmNote)}
      fields={
        <>
          <div className="switch" role="group" aria-label={text(TOOL.ohmFind)}>
            {names.map((n) => (
              <button key={n} type="button" aria-pressed={wanted === n} onClick={() => (setValues(Object.fromEntries(names.map((k) => [k, round(all[k])])) as typeof values), setWanted(n))}>
                {text(TOOL[n])}
              </button>
            ))}
          </div>
          {[a, b].map((n) => (
            <NumberField key={n} label={text(TOOL[n])} unit={OHM[n]} value={values[n]} min={0.001} max={1e9} onChange={(v) => setValues({ ...values, [n]: v })} />
          ))}
        </>
      }
    >
      <strong className="big">{show(wanted, found)}</strong>
      <p>{fill(text(TOOL.ohmPower), number(round(all.volts * all.milliamps)))}</p>
      {all.volts * all.milliamps > 250 && <Warning>{fill(text(TOOL.hot), number(round(all.volts * all.milliamps)))}</Warning>}
      <How>{wanted === 'volts' ? `${show('milliamps', milliamps)} × ${show('ohms', values.ohms)}` : wanted === 'milliamps' ? `${show('volts', volts)} ÷ ${show('ohms', values.ohms)}` : `${show('volts', volts)} ÷ ${show('milliamps', milliamps)}`}</How>
    </Sum>
  );
}

const BATTERIES: [Text, number][] = [
  [TOOL.aa, 2000],
  [TOOL.aaa, 900],
  [TOOL.nine, 500],
  [TOOL.lithium, 2600],
  [TOOL.coin, 220],
];

function BatteryTool() {
  const text = useText();
  const number = useNumber();
  const [capacity, setCapacity] = useState(2000);
  const [milliamps, setMilliamps] = useState(50);
  const hours = batteryHours(capacity, milliamps);
  const known = BATTERIES.findIndex(([, c]) => c === capacity);
  return (
    <Sum
      note={text(TOOL.batteryNote)}
      fields={
        <>
          <label>
            <span>{text(TOOL.batteryKind)}</span>
            <select value={known} onChange={(e) => Number(e.target.value) >= 0 && setCapacity(BATTERIES[Number(e.target.value)]![1])}>
              {BATTERIES.map(([name], i) => (
                <option key={name.en} value={i}>
                  {text(name)}
                </option>
              ))}
              <option value={-1}>{text(TOOL.batteryOther)}</option>
            </select>
          </label>
          <NumberField label={text(TOOL.batteryCapacity)} unit="mAh" value={capacity} min={1} max={1e6} onChange={setCapacity} />
          <NumberField label={text(TOOL.batteryDraw)} unit="mA" value={milliamps} min={0.001} max={1e5} onChange={setMilliamps} quick={[20, 80, 250]} />
        </>
      }
    >
      {hours !== undefined && (
        <>
          <strong className="big">{hours >= 48 ? `${number(Math.round(hours / 24))} ${text(TOOL.days)}` : hours >= 1 ? `${number(Math.round(hours * 10) / 10)} ${text(TOOL.hours)}` : `${number(Math.round(hours * 60))} ${text(TOOL.minutes)}`}</strong>
          <p>{text(TOOL.batteryAnswer)}</p>
          {capacity === 220 && milliamps > 15 && <Warning>{text(TOOL.coinWeak)}</Warning>}
          {capacity === 500 && milliamps > 100 && <Warning>{text(TOOL.nineWeak)}</Warning>}
          <How>{`${number(capacity)} mAh × 0,8 ÷ ${number(milliamps)} mA`.replace('0,8', number(0.8))}</How>
        </>
      )}
    </Sum>
  );
}

function CapacitorTool() {
  const text = useText();
  const number = useNumber();
  const [code, setCode] = useState('104');
  const pico = capacitorCode(code);
  const show = (pf: number) => (pf >= 1e6 ? `${number(pf / 1e6)} µF` : pf >= 1000 ? `${number(pf / 1000)} nF` : `${number(pf)} pF`);
  return (
    <Sum
      note={text(TOOL.capacitorNote)}
      fields={
        <>
          <label>
            <span>{text(TOOL.capacitorCode)}</span>
            <input type="text" inputMode="numeric" maxLength={5} value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <div className="chips">
            {['22', '101', '102', '103', '104', '105'].map((c) => (
              <button key={c} type="button" className="chip" aria-pressed={code === c} onClick={() => setCode(c)}>
                {c}
              </button>
            ))}
          </div>
        </>
      }
      picture={<Thumb id="generic/capacitor-ceramic" width={150} height={90} />}
    >
      {pico === undefined ? (
        <p>{text(TOOL.capacitorUnknown)}</p>
      ) : (
        <>
          <strong className="big">{show(pico)}</strong>
          <p>{pico >= 1000 ? `${number(pico)} pF` : ''}</p>
          <How>{text(TOOL.capacitorHow)}</How>
        </>
      )}
    </Sum>
  );
}

/** Puts values into the gaps of a sentence and keeps every number together with its unit. */
const fill = (sentence: string, ...values: string[]): string => values.reduce((s, v) => s.replace('{}', () => v), sentence).replace(/(\d) (?=(?:[mkMµnp]?[AVWFΩ]))/g, '$1\u00a0');

/** Three figures are more than any part at the bench keeps. */
const round = (v: number): number => Number(v.toPrecision(3));

function How({ children }: { children: ReactNode }) {
  const text = useText();
  return (
    <details>
      <summary>{text(TOOL.how)}</summary>
      <p className="quiet">{children}</p>
    </details>
  );
}

function Warning({ children, soft = false }: { children: ReactNode; soft?: boolean }) {
  return (
    <p className={`note ${soft ? '' : 'caution'}`}>
      <Icon name={soft ? 'info' : 'warn'} />
      <span>{children}</span>
    </p>
  );
}
