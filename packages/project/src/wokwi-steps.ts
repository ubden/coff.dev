import type { Item, Text } from '@coff/catalog';
import type { Hands } from './bench.ts';
import type { ProgramFile } from './files.ts';
import type { Check, Range } from './lesson.ts';
import type { Brought, WokwiDiagram } from './wokwi.ts';
import { readYaml, Unreadable } from './wokwi-files.ts';
import { betaOf, feltBy, leanOf, warmth } from './wokwi-parts.ts';

/** A test of theirs as one of ours. */
export interface Scenario {
  /** The name of the file. */
  file: string;
  name: string;
  checks: Check[];
  /** The steps of the file that each check comes from, such as "3-5": one check does the work of several. */
  places: string[];
  /** Steps that have no match here, or why the whole file could not be read. */
  notes: Text[];
}

/** Seconds that the other tool waits for a text unless it was told otherwise. */
const WAITS = 30;
const MOST_STEPS = 300;
/** Dots of their displays that feel a finger, as their steps count them. */
const TOUCH: Record<string, [number, number]> = { 'board-ili9341-cap-touch': [240, 320], 'board-esp32-2432s028r': [240, 320] };

/** Seconds of "500ms", "2s", "100us" or a number, which stands for milliseconds. */
export function secondsOf(v: unknown): number | undefined {
  const m = /^\s*([\d.]+)\s*(us|µs|ms|s|m)?\s*$/.exec(String(v ?? ''));
  const n = m ? (Number(m[1]) * { us: 1e-6, µs: 1e-6, ms: 1e-3, s: 1, m: 60 }[(m[2] ?? 'ms') as 'ms']) : NaN;
  return Number.isFinite(n) ? n : undefined;
}

/** What a control of theirs does to our part. `now` is what hands did before. Undefined: there is no such thing here. */
function controlled(type: string, control: string, value: unknown, now: Hands, beta?: number): Hands | undefined {
  const n = Number(value);
  const sense = (id: string, v = n): Hands | undefined => (Number.isFinite(v) ? { ...now, sense: { ...now.sense, [id]: v } } : undefined);
  const low = control.toLowerCase();
  const pressed = (contact: number): Hands => ({ ...now, closed: [...(now.closed ?? []).filter((c) => c !== contact), ...(n ? [contact] : [])] });
  if (/^wokwi-pushbutton/.test(type) && low === 'pressed') return pressed(0);
  if (/potentiometer$/.test(type) && low === 'position') return Number.isFinite(n) ? { ...now, turned: Math.max(0, Math.min(1, n)) } : undefined;
  if (type === 'wokwi-slide-switch' && low === 'position') return pressed(1);
  if (type === 'wokwi-photoresistor-sensor' && low === 'lux') return sense('lux', Math.max(1, n));
  if (type === 'wokwi-analog-joystick') return low === 'pressed' ? pressed(0) : low === 'x' ? sense('across', n * 100) : low === 'y' ? sense('along', n * 100) : undefined;
  if (type === 'wokwi-hx711' && low === 'load') return sense('grams', n * 1000);
  if (type === 'wokwi-hc-sr04' && low === 'distance') return sense('centimetres');
  if (type === 'wokwi-pir-motion-sensor') return sense('motion', n ? 1 : 0);
  if (type === 'wokwi-gas-sensor' && low === 'ppm') return sense('gas', Math.max(10, n));
  if (type === 'wokwi-ntc-temperature-sensor' && low === 'temperature') return Number.isFinite(n) ? { ...now, turned: warmth(n, beta) } : undefined;
  if (low === 'humidity') return sense('humidity');
  if (low === 'pressure') return sense('hectopascal', n / 100);
  if (low === 'temperature') return sense('celsius');
  if (/mfrc522$/.test(type) && (low === 'card' || low === 'tagpresent')) return { ...now, sense: { ...now.sense, card: value === '' || value === false || value === 0 || value === 'none' ? 0 : 1 } };
  if (type === 'wokwi-mpu6050' && low === 'rotationz') return sense('spin');
  return undefined;
}

/** Turns the steps of a scenario into checks of ours. `itemOf` finds the item of a part by its uid. */
export function stepsOf(file: ProgramFile, d: WokwiDiagram, brought: Pick<Brought, 'names' | 'things' | 'end' | 'hands'>, itemOf: (uid: string) => Item | undefined): Scenario {
  const out: Scenario = { file: file.name, name: file.name.slice(file.name.lastIndexOf('/') + 1).replace(/(\.test|\.scenario)?\.ya?ml$/i, ''), checks: [], places: [], notes: [] };
  let data: unknown;
  try {
    data = readYaml(file.text);
  } catch (e) {
    if (!(e instanceof Unreadable)) throw e;
    out.notes.push({ tr: `${file.name}, satır ${e.line}: ${e.text.tr}`, en: `${file.name}, line ${e.line}: ${e.text.en}` });
    return out;
  }
  const { name, steps } = (data ?? {}) as { name?: unknown; steps?: unknown };
  if (typeof name === 'string' && name.trim()) out.name = name.slice(0, 200);
  if (!Array.isArray(steps)) {
    out.notes.push({ tr: `${file.name}: "steps" listesi yok.`, en: `${file.name}: there is no list "steps".` });
    return out;
  }
  const left = new Map<string, Text>();
  const skip = (i: number, tr: string, en: string): void => void left.set(en, { tr: `${file.name}, adım ${i + 1}: ${tr}`, en: `${file.name}, step ${i + 1}: ${en}` });
  const typeOf = new Map(d.parts.map((p) => [p.id, p.type]));
  const attrsOf = (id: string) => d.parts.find((p) => p.id === id)?.attrs ?? {};
  const hands = new Map<string, Hands>(Object.entries(brought.hands));
  const felt = new Map<string, [number, number, number]>();
  const checks: Check[] = [];
  // The world as the attributes of the parts describe it, before the power comes.
  let now: Check = { run: 0, ...(hands.size && { hold: Object.fromEntries(hands) }) };
  /** The first and the last step that are in `now`. */
  let [first, last] = [1, 0];
  const next = (): void => {
    if (now.run || now.hold || now.send !== undefined || now.until || now.volts) {
      checks.push(now);
      out.places.push(last > first ? `${first}-${last}` : `${first}`);
      first = last + 1;
    }
    now = { run: 0 };
  };
  const looked = () => now.volts !== undefined;
  const passed = () => now.run > 0 || now.until !== undefined || looked();
  const hold = (uid: string, does: Hands): void => {
    if (passed()) next();
    hands.set(uid, does);
    now.hold = { ...now.hold, [uid]: does };
  };
  const text = (v: unknown): string => (Array.isArray(v) ? String.fromCharCode(...v.map(Number).filter((c) => Number.isInteger(c) && c >= 0 && c < 256)) : typeof v === 'object' && v !== null ? text((v as Record<string, unknown>).text ?? (v as Record<string, unknown>).value ?? '') : String(v ?? ''));

  steps.slice(0, MOST_STEPS).forEach((raw: unknown, i) => {
    last = i;
    const [[step, value] = ['', null]] = Object.entries((typeof raw === 'object' && raw) || { [String(raw)]: null }).filter(([k]) => k !== 'name') as [string, unknown][];
    const all = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
    const id = String(all['part-id'] ?? '');
    const uid = brought.names.get(id);
    const nobody = () => skip(i, `"${id}" parçası bu devrede yok.`, `the circuit has no part "${id}".`);
    switch (step) {
      case 'delay': {
        const seconds = secondsOf(value);
        if (seconds === undefined) return skip(i, 'süre okunamadı.', 'the time cannot be read.');
        if (looked() || now.until) next();
        // One check runs for a minute at most.
        for (let rest = seconds + now.run; ; next()) {
          now.run = Math.min(60, rest);
          last = i + 1;
          if ((rest -= 60) <= 0 || checks.length > MOST_STEPS) return;
        }
      }
      case 'wait-serial': {
        const words = text(value);
        if (!words) return;
        if (looked() || (now.run > 0 && !now.until)) next();
        now.until = [...(now.until ?? []), words];
        now.run = WAITS;
        return;
      }
      case 'write-serial': {
        if (passed() || now.send !== undefined) next();
        const words = text(value);
        now.send = words.replace(/\r?\n$/, '');
        if (!/\n$/.test(words)) skip(i, 'burada seri porta yazılan her yazının sonuna satır sonu eklenir.', 'here everything that goes to the serial port ends with a line end.');
        return;
      }
      case 'expect-pin': {
        const pin = String(all.pin ?? all.name ?? '');
        const end = brought.end(`${id}:${pin}`);
        if (!end) return uid ? skip(i, `"${id}" üstünde "${pin}" pini yok.`, `"${id}" has no pin "${pin}".`) : nobody();
        const board = itemOf(end[0]);
        const logic = board?.kind === 'board' ? (board.limits.logicVolts?.value ?? 5) : 5;
        const at = `${end[0]}.${end[1]}`;
        // The input of a chip turns over at about half of its supply.
        const range: Range = Number(all.value) ? [round(logic * 0.5), 5.5] : [-0.5, round(logic * 0.5)];
        if (now.volts?.[at]) next();
        // A program needs a moment before its pin follows.
        if (!passed()) now.run = 0.002;
        now.volts = { ...now.volts, [at]: range };
        return;
      }
      case 'set-control': {
        const control = String(all.control ?? all.name ?? '');
        const type = typeOf.get(id) ?? '';
        if (!uid) return nobody();
        const axis = ['accelx', 'accely', 'accelz'].indexOf(control.toLowerCase());
        if (type === 'wokwi-mpu6050' && axis >= 0) {
          const g = felt.get(uid) ?? feltBy(attrsOf(id));
          g[axis as 0] = Number(all.value) || 0;
          felt.set(uid, g);
          hold(uid, { ...hands.get(uid), sense: { ...hands.get(uid)?.sense, ...leanOf(g) } });
          return;
        }
        // A scale weighs with the cell that hangs on the chip.
        const mine = type === 'wokwi-hx711' ? (brought.things.get(id)?.find((u) => itemOf(u)?.senses?.some((s) => s.id === 'grams')) ?? uid) : uid;
        const does = controlled(type, control, all.value, hands.get(mine) ?? {}, betaOf(attrsOf(id)));
        if (!does) return skip(i, `"${id}" parçasında "${control}" ayarı burada yok.`, `"${id}" has no control "${control}" here.`);
        return hold(mine, does);
      }
      case 'touch':
      case 'touch-press':
      case 'touch-move':
      case 'touch-release': {
        const size = TOUCH[typeOf.get(id) ?? ''];
        if (!uid) return nobody();
        if (!size) return skip(i, `"${id}" burada dokunmayı bilmiyor.`, `"${id}" does not feel fingers here.`);
        const { finger: _, ...without } = hands.get(uid) ?? {};
        if (step === 'touch-release') return hold(uid, without);
        // The chip behind the glass counts from the corner at the bottom right of the picture.
        const [x, y] = [1 - Number(all.x) / size[0], 1 - Number(all.y) / size[1]];
        if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return skip(i, 'bu yer ekranın dışında.', 'this place is outside of the display.');
        hold(uid, { ...without, finger: [round(x), round(y)] });
        if (step !== 'touch') return;
        now.run = secondsOf(all.duration) ?? 0.05;
        last = i + 1;
        return hold(uid, without);
      }
      case 'take-screenshot':
        return skip(i, 'ekran resmi karşılaştırılmadı, çünkü buradaki ekranlar başka boyda çizilir. Resim karşılaştırmak için bir .check.json dosyasında "looks" kullan.', 'the picture was not compared, because displays are drawn in another size here. To compare pictures use "looks" in a .check.json file.');
      default:
        return skip(i, `"${step.slice(0, 40)}" adımının burada karşılığı yok.`, `there is no match for the step "${step.slice(0, 40)}" here.`);
    }
  });
  if (steps.length > MOST_STEPS) out.notes.push({ tr: `${file.name}: ilk ${MOST_STEPS} adım alındı.`, en: `${file.name}: the first ${MOST_STEPS} steps were taken.` });
  last = Math.min(steps.length, MOST_STEPS);
  next();
  if (!checks.length) out.places.push('1');
  out.checks = checks.length ? checks : [{ run: 1 }];
  out.notes.push(...left.values());
  return out;
}

const round = (v: number): number => Math.round(v * 1000) / 1000;
