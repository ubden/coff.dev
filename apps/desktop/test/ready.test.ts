import type { Lang } from '@coff/catalog';
import { writeProject, type Items, type Project } from '@coff/project';
import { fitRobot, placeOf, PLACES, thingsOf } from '@coff/robot';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from '../../../packages/project/test/desk.ts';
import { addCommand, allowOllama, shellHere, systemHere } from '../src/assistant/connect.ts';
import { measuredOf, remember, tellMeasured } from '../src/assistant/measured.ts';
import { READY, readWorld, readyText } from '../src/assistant/ready.ts';
import { Run } from '../src/run.ts';

const lamp = (code: string): { project: Project; items: Items } => {
  const made = build({ u: 'arduino/uno-r3', r: ['generic/resistor', { ohms: 220 }], d: 'generic/led-5mm' }, ['u:D13 r:1', 'r:2 d:A', 'd:K u:GND1']);
  made.project.items[0]!.code = code;
  return made;
};
const ON = 'void setup() {\n  Serial.begin(9600);\n  pinMode(13, OUTPUT);\n  digitalWrite(13, HIGH);\n  Serial.println("hello");\n}\nvoid loop() {}\n';
let next: ((at: number) => void) | undefined;
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (f: (at: number) => void) => ((next = f), 1));
  vi.stubGlobal('cancelAnimationFrame', () => (next = undefined));
});
afterEach(() => vi.unstubAllGlobals());
/** A circuit that ran for a second and was switched off. */
const after = ({ project, items }: { project: Project; items: Items }): Run => {
  const run = new Run(project, items, new Map(), () => undefined);
  let clock = performance.now();
  for (let i = 0; i < 60 && next; i++) {
    const f = next;
    next = undefined;
    f((clock += 16));
  }
  run.stop();
  return run;
};

describe('the texts to paste', () => {
  const made = lamp(ON);
  const about = (lang: Lang) => ({ ...made, lang });

  it('hold the circuit, its program and what the check found, and end where the person writes on', () => {
    const text = readyText('find', about('en'));
    expect(text).toContain('Arduino Uno R3');
    expect(text).toContain('Serial.println("hello")');
    expect(text).toContain('No problem was found.');
    expect(text).toMatch(/\n## What I see\n$/);
    // One question at the end is enough.
    expect(text).not.toContain('## My question');
    expect(readyText('teach', about('tr'))).toMatch(/İşi benim yerime yapma[^]*\n## Öğrenmek istediğim\n$/);
  });

  it('send the assistant to the file when the desk is tied to one', () => {
    for (const what of READY) {
      expect(readyText(what, { ...about('en'), file: 'lamp.coff' }), what).toContain('lamp.coff');
      expect(readyText(what, about('en')), what).not.toContain('undefined');
    }
    expect(readyText('teach', { ...about('en'), file: 'lamp.coff' })).toContain('Do not change the file');
  });

  it('are honest about an empty desk', () => {
    const empty = { project: { ...made.project, items: [], wires: [] }, items: made.items, lang: 'en' as const };
    expect(readyText('find', empty)).toContain('My desk is empty');
    expect(readyText('build', empty)).not.toContain('empty');
  });
});

describe('what was measured', () => {
  it('comes from the last run of this very circuit', () => {
    const made = lamp(ON);
    expect(measuredOf(made.project, made.items, 'en')).toBeUndefined();
    const run = after(made);
    remember(run);
    // The power is off again.
    remember(null);
    const told = measuredOf(made.project, made.items, 'en')!;
    expect(told).toMatch(/LED[^\n]*: \+ 1\.\d+ V 12\.5 mA/);
    expect(told).toContain('hello');
    expect(readyText('find', { ...made, lang: 'en', measured: told })).toContain('the circuit ran in the simulation');
    // A new name and a new place change nothing. Another resistor does.
    const moved = { ...made.project, name: 'other', items: made.project.items.map((p) => ({ ...p, at: [p.at[0] + 5, 3] as [number, number] })) };
    expect(measuredOf(moved, made.items, 'en')).toBe(told);
    const other = { ...made.project, items: made.project.items.map((p) => (p.uid === 'r' ? { ...p, props: { ohms: 1000 } } : p)) };
    expect(measuredOf(other, made.items, 'en')).toBeUndefined();
    const written = { ...made.project, items: made.project.items.map((p) => (p.uid === 'u' ? { ...p, code: 'void setup() {}\nvoid loop() {}' } : p)) };
    expect(measuredOf(written, made.items, 'en')).toBeUndefined();
  });

  it('is old as soon as another file of the program changes, and names the file with the mistake', () => {
    const made = lamp('#include "say.h"\nvoid setup() {\n  Serial.begin(9600);\n  say();\n}\nvoid loop() {}\n');
    const withFile = (text: string): Project => ({ ...made.project, items: made.project.items.map((p) => (p.uid === 'u' ? { ...p, files: [{ name: 'say.h', text }] } : p)) });
    const project = withFile('void say() {\n  Serial.println("one");\n}\n');
    remember(after({ project, items: made.items }));
    expect(measuredOf(project, made.items, 'en')).toContain('one');
    expect(measuredOf(withFile('void say() {\n  Serial.println("two");\n}\n'), made.items, 'en')).toBeUndefined();
    const wrong = withFile('void say() {\n  Serial.printn("one");\n}\n');
    expect(tellMeasured(after({ project: wrong, items: made.items }), made.items, 'en')).toMatch(/did not start at line 2 of say\.h: /);
    expect(tellMeasured(after({ project: wrong, items: made.items }), made.items, 'tr')).toMatch(/programı say\.h dosyasının 2\. satırında hatalı, başlamadı: /);
  });

  it('tells where a program has a mistake', () => {
    const told = tellMeasured(after(lamp('void setup() {\n  digitalWrit(13, HIGH);\n}\nvoid loop() {}\n')), lamp('').items, 'en');
    expect(told).toMatch(/The program of Arduino Uno R3 has a mistake and did not start at line 2: /);
  });

  it('says that the supply is shorted, and measures nothing then', () => {
    const { project, items } = build({ u: 'arduino/uno-r3' }, ['u:5V u:GND1']);
    expect(tellMeasured(after({ project, items }), items, 'tr')).toMatch(/Kısa devre: Arduino Uno R3 5V ile GND/);
  });
});

describe('the place for a robot', () => {
  const things = { walls: [{ at: [500, 500], size: [200, 20], turned: 30, tall: 90, look: 'wood' }], stripes: [{ points: [[100, 100], [900, 100]], width: 20 }], lamps: [], cubes: [{ at: [300, 300], size: 30, look: 'red' }] };

  it('is found in an answer, with or without words around it', () => {
    const read = readWorld(JSON.stringify(things))!;
    expect(read.walls).toHaveLength(1);
    expect(read.cubes![0]).toMatchObject({ at: [300, 300], size: 30, look: 'red' });
    expect(readWorld(`Here it is:\n\`\`\`json\n${JSON.stringify({ things }, null, 2)}\n\`\`\`\nHave fun.`)).toEqual(read);
    expect(readWorld(JSON.stringify({ drive: { place: 'room', things } }))).toEqual(read);
    // A list that was left out is an empty one.
    expect(readWorld('{"walls":[]}')).toEqual({ walls: [], stripes: [], lamps: [] });
  });

  it('is refused when it is something else', () => {
    for (const wrong of ['', 'no', '{}', '{"a":1}', '}{', '{"walls":3}', '{"walls":[{"at":[1]}]}', '{"walls":[{"at":[1,1],"size":[-5,10],"tall":10,"look":"wood"}]}', '{"cubes":[{"at":[1,1],"size":999999,"look":"red"}]}', JSON.stringify({ format: 1, items: [], wires: [] })]) expect(readWorld(wrong), wrong).toBeUndefined();
  });

  it('reads back every ready place as the text shows it', () => {
    for (const place of PLACES) expect(readWorld(JSON.stringify(thingsOf(place))), place.id).toEqual(JSON.parse(JSON.stringify(thingsOf(place))));
    const text = readyText('world', { project: { format: 1, name: '', items: [], wires: [], drive: { place: 'room' } }, items: new Map(), lang: 'en' });
    const { size, start } = placeOf('room');
    expect(text).toContain(`${size[0]} mm wide and ${size[1]} mm deep`);
    expect(text).toContain(`[${start[0]}, ${start[1]}]`);
    expect(text).toMatch(/\n## The place I want\n$/);
  });

  it('goes into the project file and comes back', () => {
    const project: Project = { format: 1, name: '', items: [], wires: [], drive: { place: 'room', things: readWorld(JSON.stringify(things))! } };
    expect(JSON.parse(writeProject(project)).drive.things.walls).toHaveLength(1);
    expect(fitRobot(project, new Map())).toBeUndefined();
  });
});

describe('the commands to copy', () => {
  it('fit to the shell', () => {
    expect(addCommand('claude', 'powershell')).toBe(`claude mcp add coff '--' node "$PWD\\coff.dev\\packages\\cli\\coff.mjs" mcp "$PWD"`);
    expect(addCommand('codex', 'sh')).toBe('codex mcp add coff -- node "$PWD/coff.dev/packages/cli/coff.mjs" mcp "$PWD"');
    expect(shellHere('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('powershell');
    expect(shellHere('Mozilla/5.0 (X11; Linux x86_64)')).toBe('sh');
    expect(systemHere('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('mac');
    expect(systemHere('Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux');
    for (const system of ['windows', 'mac', 'linux'] as const) expect(allowOllama(system, 'https://coff.example')).toContain('https://coff.example');
  });
});
