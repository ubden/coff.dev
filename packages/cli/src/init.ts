import { change, PROMISED, Wrong } from '@coff/assistant';
import type { Lang } from '@coff/catalog';
import { testFolder, toWokwi, zip, type Check, type NamedChecks, type Project, type TakenBack } from '@coff/project';
import { runsLinux, runsSketches } from '@coff/sketch';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { open, type Opened } from './open.ts';
import type { Shelf } from './shelf.ts';

const BLINK = {
  arduino: (pin: string) => `const int LED = ${pin};

void setup() {
  pinMode(LED, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(LED, HIGH);
  Serial.println("on");
  delay(500);
  digitalWrite(LED, LOW);
  Serial.println("off");
  delay(500);
}
`,
  python: (pin: string) => `from time import sleep
from gpiozero import LED

led = LED(${pin})

while True:
    led.on()
    print("on")
    sleep(0.5)
    led.off()
    print("off")
    sleep(0.5)
`,
};

/** A first circuit on this board: an LED that blinks, on a pin that nothing else needs. 1 kΩ is right for the weakest pin too. */
function blink(id: string, shelf: Shelf, lang: Lang): { project: Project; check: Check[] } {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const item = shelf.get(id);
  if (!item || !runsSketches(item)) throw new Wrong(t(`"${id}" program çalıştıran bir kart değil. "coff boards" hepsini gösterir`, `"${id}" is no board that runs programs. "coff boards" shows all of them`));
  const write = runsLinux(item) ? BLINK.python : BLINK.arduino;
  const wish = (pin: string) => ({
    name: 'blink',
    parts: { board: { part: id, program: write(pin) }, r1: { part: 'generic/resistor', props: { ohms: 1000 } }, led: 'generic/led-5mm' },
    wires: [[`board.${pin}`, 'r1.1'], ['r1.2', 'led.A'], ['led.K', 'board.GND']] as [string, string][],
  });
  const plain = item.pins.filter((p) => p.kind === 'io' && !p.notes?.some((n) => n.level !== 'info') && !(p.functions ?? []).some((f) => /^(UART|I2C|SPI|USB|TX|RX)/.test(f)));
  for (const pin of [...plain, ...item.pins.filter((p) => p.kind === 'io')]) {
    // The number a program uses is the one in the name of most pins.
    const word = /^(?:D|GPIO|GP)(\d+)$/.exec(pin.id)?.[1] ?? pin.id;
    try {
      const project = change({ format: 1, name: 'blink', items: [], wires: [] }, wish(pin.id), shelf, lang);
      project.items[0]!.code = write(word);
      return { project, check: [{ run: 0.25, said: 'on', lit: { led: true } }, { run: 0.5, said: 'off', lit: { led: false } }] };
    } catch {
      continue;
    }
  }
  throw new Wrong(t(`${id} üstünde boş bir pin bulunamadı`, `no free pin was found on ${id}`));
}

/** Makes a folder for git: the circuit, each program in a file of its own, a first test and the workflow that runs it. */
export function init(folder: string, { from, board = 'arduino/uno-r3' }: { from?: string | undefined; board?: string | undefined }, shelf: Shelf, lang: Lang): { files: string[]; notes: string[] } {
  const { project, check, tests, hands, notes = [] }: Pick<Opened, 'project' | 'check' | 'tests' | 'hands'> & { notes?: string[] } = from === undefined ? blink(board, shelf, lang) : open(from, shelf, lang, PROMISED);
  const first: Check = { run: 1, ...(hands && Object.keys(hands).length && { hold: hands }) };
  const readable = tests?.filter((s) => s.checks.length);
  const plan: NamedChecks[] = readable?.length ? readable : [{ name: '', checks: check ?? [first] }];
  const files = testFolder(project, (id) => shelf.get(id), plan);
  put(files, folder, lang);
  return { files: [...files.keys()], notes: [...notes, ...(tests ?? []).flatMap((s) => s.notes)] };
}

/** The circuit as Wokwi has it. */
export const sendBack = ({ project, items }: Opened): TakenBack => toWokwi(project, items, runsSketches);

/** Writes files into a folder or a .zip file, but never over what is there. Tells the paths. */
export function put(files: ReadonlyMap<string, string | Uint8Array>, to: string, lang: Lang): string[] {
  const packed = /\.zip$/i.test(to);
  const there = packed ? (existsSync(to) ? [to] : []) : [...files.keys()].filter((f) => existsSync(join(to, f)));
  if (there.length) throw new Wrong(lang === 'tr' ? `şu dosyalar zaten var: ${there.join(', ')}` : `these files are there already: ${there.join(', ')}`);
  if (packed) return writeFileSync(to, zip(files, new Date())), [to];
  return [...files].map(([file, text]) => {
    const path = join(to, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  });
}
