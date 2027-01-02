import type { Text } from '@coff/catalog';
import { t } from '../texts.ts';
import type { WorldPart } from './world-life.ts';

/** A world to begin with. `{1}`, `{2}` … are comments and words in the language of the person; PIN, BOARD, SENSOR and the like come from the circuit. */
interface Template {
  id: string;
  title: Text;
  tip: Text;
  code: string;
  words: readonly Text[];
}

const LAMP = `// {1}
const PIN = '<pin>';
let lamp;
let sun;
let day = true;

function setup(world) {
  world.size(800, 500, 'grass');
  world.can({ x: 400, y: 250, size: 24, height: 180, color: 'metal' });
  lamp = world.ball({ x: 400, y: 250, z: 180, size: 90, color: 'yellow' });
  sun = world.ball({ x: 130, y: 430, z: 260, size: 80, color: 'gold', glow: 1 });
  world.label({ x: 400, y: 30, z: 10, size: 34, text: '{2}' });
}

function click(world, thing) {
  // {3}
  if (thing === sun) day = !day;
}

function step(world, time, seconds) {
  // {4}
  lamp.glow = world.pin(PIN) / 5;
  sun.color = day ? 'gold' : 'grey';
  sun.glow = day ? 1 : 0;
<sense>}
`;

const TANK = `// {1}
const PUMP = '<pin>';
const HIGH = 300;
let water;
let tap;
let open = false;
let level = 60;

function setup(world) {
  world.size(700, 500, 'sand');
  for (const x of [200, 500]) world.box({ x, y: 250, width: 8, depth: 300, height: HIGH, color: 'metal' });
  world.box({ x: 350, y: 396, width: 300, depth: 8, height: HIGH, color: 'metal' });
  water = world.box({ x: 350, y: 250, width: 292, depth: 284, height: level, color: 'water' });
  tap = world.ball({ x: 560, y: 250, z: 30, size: 60, color: 'red' });
  world.label({ x: 560, y: 180, z: 10, size: 28, text: '{2}' });
}

function click(world, thing) {
  if (thing === tap) open = !open;
}

function step(world, time, seconds) {
  // {3}
  if (world.pin(PUMP) > 2.5) level += 40 * seconds;
  if (open) level -= 25 * seconds;
  level = Math.max(1, Math.min(HIGH, level));
  water.height = level;
  tap.color = open ? 'green' : 'red';
<sense>}
`;

const BALLOON = `// {1}
const FAN = '<pin>';
const TOP = 600;
let ball;
let high = 0;
let speed = 0;

function setup(world) {
  world.size(600, 400, 'sky');
  world.can({ x: 300, y: 200, size: 150, height: 20, color: 'black' });
  for (const [x, y] of [[230, 270], [370, 270]]) world.can({ x, y, size: 8, height: TOP, color: 'metal' });
  ball = world.ball({ x: 300, y: 200, z: 20, size: 100, color: 'orange' });
}

function click(world, thing) {
  // {2}
  if (thing === ball) speed = 0.5;
}

function step(world, time, seconds) {
  // {3}
  const wind = (world.pin(FAN) / 5) * 20;
  // {4}
  speed += (wind - 10 - 4 * speed) * seconds;
  high += speed * 1000 * seconds;
  if (high < 0 || high > TOP - 100) {
    high = Math.max(0, Math.min(TOP - 100, high));
    speed = 0;
  }
  ball.z = 20 + high;
<sense>}
`;

export const WORLDS: readonly Template[] = [
  {
    id: 'lamp',
    title: t('Lamba ve güneş', 'A lamp and the sun'),
    tip: t('Pin 1 olunca lamba yanar. Güneşe tıklayınca gece olur.', 'The lamp lights up while the pin is 1. A click on the sun makes it night.'),
    code: LAMP,
    words: [
      t('Bir pin lambayı yakar. Güneşe tıkla: gece olur.', 'A pin lights the lamp. Click the sun: it gets dark.'),
      t('Güneşe tıkla', 'Click the sun'),
      t('Gündüzü ve geceyi değiştirir.', 'Changes day and night.'),
      t('PWM ile yarım parlak da olur.', 'With PWM it can be half as bright too.'),
    ],
  },
  {
    id: 'tank',
    title: t('Su deposu', 'A water tank'),
    tip: t('Pin pompayı çalıştırır, su yükselir. Musluğa tıklayınca boşalır.', 'The pin runs a pump and the water rises. A click on the tap lets it out.'),
    code: TANK,
    words: [
      t('Bir pin pompayı çalıştırır. Kırmızı topa tıkla: musluk açılır.', 'A pin runs the pump. Click the red ball: the tap opens.'),
      t('Musluk', 'Tap'),
      t('Pompa saniyede 40 mm doldurur, musluk 25 mm boşaltır.', 'The pump adds 40 mm a second, the tap takes 25 mm away.'),
    ],
  },
  {
    id: 'ball',
    title: t('Uçan top', 'A flying ball'),
    tip: t('Pin bir vantilatörü çalıştırır. PWM ile topu havada tutmayı dene.', 'The pin runs a fan. Try to hold the ball in the air with PWM.'),
    code: BALLOON,
    words: [
      t('Pindeki gerilim vantilatörü hızlandırır, rüzgâr topu kaldırır.', 'The volts on the pin speed up the fan, and the wind lifts the ball.'),
      t('Topa tıklayınca yukarı zıplar.', 'A click lets the ball jump.'),
      t('5 voltta rüzgâr, ağırlığın iki katı kadar iter.', 'At 5 volts the wind pushes twice as hard as the weight pulls.'),
      t('Ağırlık aşağı çeker, hava yavaşlatır.', 'The weight pulls down and the air slows it.'),
    ],
  },
];

/** What a sensor can be told in each of these worlds, in the order of what fits best. */
const SENSES: Record<string, readonly (readonly [sense: string, value: string])[]> = {
  lamp: [['lux', 'day ? 10000 : 1'], ['turned', 'day ? 0.9 : 0.1'], ['celsius', 'day ? 28 : 12']],
  tank: [['water', 'level / 3'], ['moisture', 'level / 3'], ['centimetres', '(HIGH - level) / 10 + 2'], ['turned', 'level / HIGH'], ['closed', 'level > 250']],
  ball: [['centimetres', '(TOP - high) / 10'], ['turned', 'high / (TOP - 100)']],
};

/** A world of these, written for the pins and sensors of this circuit. `pins`: outputs that something is connected to, best first. */
export function worldFor(id: string, lang: 'tr' | 'en', parts: readonly WorldPart[], pins: readonly string[]): string {
  const { code, words } = WORLDS.find((w) => w.id === id)!;
  const quoted = (s: string) => s.replace(/[\\']/g, '\\$&');
  const nameOf = (p: WorldPart) => quoted(p.names[lang === 'tr' ? 0 : p.names.length - 1]!);
  let sense = '';
  for (const [name, value] of SENSES[id]!) {
    const part = parts.find((p) => p.senses.includes(name));
    if (!part) continue;
    sense = `  world.sense('${nameOf(part)}', '${name}', ${value});\n`;
    break;
  }
  return code
    .replace('<pin>', () => quoted(pins[0] ?? parts.find((p) => p.pins.length)?.pins.find((p) => /13$/.test(p)) ?? '13'))
    .replace('<sense>', () => sense)
    .replace(/\{(\d)\}/g, (_, n: string) => words[+n - 1]![lang]);
}
