// Stands in front of the program of a person, inside of a worker that can reach nothing but the page that made it.
// Everything that it says is checked outside once more, so nothing here has to be safe against that program.
(() => {
  const post = self.postMessage.bind(self);
  const { parse, stringify } = JSON;
  /** Programs here have no clock, no chance and no network of their own: the same start always gives the same run. */
  const LESS = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'importScripts', 'Worker', 'SharedWorker', 'BroadcastChannel', 'indexedDB', 'caches', 'postMessage', 'addEventListener', 'setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'queueMicrotask'];

  /** Something that the person can put right. `why` is a word for which the page has a sentence. */
  class Trouble extends Error {
    constructor(why, ...words) {
      super(why);
      this.why = why;
      this.words = words.map((w) => String(w).slice(0, 80));
    }
  }

  let time = 0;
  let seed = 1;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = random;
  const now = () => Math.round(time * 1000);
  self.Date = class extends Date {
    constructor(...all) {
      super(...(all.length ? all : [now()]));
    }
    static now = now;
  };
  if (self.performance) Object.defineProperty(self, 'performance', { value: { now } });
  for (const name of LESS) {
    const instead = () => {
      throw new Trouble('without', name);
    };
    try {
      Object.defineProperty(self, name, { value: instead, configurable: false, writable: false });
    } catch {
      // Not in every browser can all of them be taken away. The rules of the frame still hold.
    }
  }

  // Shapes

  const things = new Map();
  const told = new Map();
  let gone = [];
  let count = 0;
  const USUAL = { x: 0, y: 0, z: 0, turned: 0, tilted: 0, color: 'grey', glow: 0, seen: true };
  const KINDS = {
    box: { ...USUAL, width: 50, depth: 50, height: 50 },
    ball: { ...USUAL, size: 50 },
    can: { ...USUAL, size: 50, height: 50 },
    label: { ...USUAL, color: 'white', size: 30, text: '' },
  };
  const make = (kind) => (wishes = {}) => {
    const thing = { ...KINDS[kind] };
    for (const [name, value] of Object.entries(wishes)) {
      if (!Object.hasOwn(thing, name)) throw new Trouble('noField', kind, name, Object.keys(thing).join(', '));
      thing[name] = value;
    }
    const id = ++count;
    things.set(id, thing);
    Object.defineProperties(thing, { id: { value: id }, kind: { value: kind } });
    return Object.seal(thing);
  };

  // The circuit

  let parts = [];
  let live = {};
  let senses = [];
  let says = [];
  let floor;
  const low = (word) => String(word).replace(/[()]/g, '').trim().toLocaleLowerCase('en');
  const partOf = (name) => {
    const wanted = low(name);
    // A piece of a name is enough: HC-SR04 finds the "Distance sensor (HC-SR04)", and HC-SR04 2 the second one.
    const part = parts.find((p) => p.uid === name) ?? parts.find((p) => p.names.some((n) => low(n) === wanted)) ?? (wanted ? parts.find((p) => p.names.some((n) => low(n).includes(wanted))) : undefined);
    if (!part) throw new Trouble('noPart', name, parts.map((p) => p.names[0]).join(', '));
    return part;
  };
  const bare = (pin) => low(pin).replace(/^(?:d|io|gpio|gp)(?=\d)/, '');

  const world = Object.freeze({
    size(width, depth, color = 'white') {
      floor = [width, depth, color];
    },
    box: make('box'),
    ball: make('ball'),
    can: make('can'),
    label: make('label'),
    remove(thing) {
      if (things.delete(thing?.id) && told.delete(thing.id)) gone.push(thing.id);
    },
    pin(name, board) {
      const on = board === undefined ? parts.find((p) => p.pins.length) : partOf(board);
      if (!on?.pins.length) throw new Trouble('noBoard');
      const pin = on.pins.find((p) => low(p) === low(name)) ?? on.pins.find((p) => bare(p) === bare(name));
      if (pin === undefined) throw new Trouble('noPin', name, on.names[0], on.pins.join(', '));
      return live[on.uid]?.pins?.[pin] ?? 0;
    },
    turn: (part) => live[partOf(part).uid]?.turn ?? 0,
    speed: (part) => live[partOf(part).uid]?.speed ?? 0,
    light: (part) => live[partOf(part).uid]?.light ?? 0,
    sense(name, what, value) {
      const part = partOf(name);
      if (value === undefined) [what, value] = [part.senses[0], what];
      if (!part.senses.length) throw new Trouble('noSense', name);
      if (!part.senses.includes(what)) throw new Trouble('otherSense', name, what, part.senses.join(', '));
      senses.push([part.uid, what, Number(value)]);
    },
    say(...words) {
      if (says.length < 20) says.push(words.map((w) => (typeof w === 'string' ? w : (stringify(w) ?? String(w)))).join(' ').slice(0, 200));
    },
    random,
    get parts() {
      return parts.map(({ uid, names, pins, senses }) => ({ uid, name: names[0], pins: [...pins], senses: [...senses] }));
    },
  });
  self.console = { log: world.say, info: world.say, warn: world.say, error: world.say, debug: world.say };

  // The talk with the page

  /** Takes what a function of the person gave back. Something that waits would go wrong later, where nobody sees it. */
  const whole = (given) => {
    if (typeof given?.then !== 'function') return;
    given.then(undefined, () => undefined);
    throw new Trouble('noWait');
  };

  const answer = (no) => {
    const toys = [];
    for (const [id, thing] of things) {
      const words = stringify([id, thing.kind, thing]);
      if (told.get(id) === words) continue;
      told.set(id, words);
      toys.push([id, thing.kind, thing]);
    }
    post(stringify({ no, toys, gone, senses, says, ...(floor && { floor }) }));
    [gone, senses, says, floor] = [[], [], [], undefined];
  };
  /** The lines on which it went wrong, the innermost first. */
  const linesOf = (error) => [...String(error?.stack ?? '').matchAll(/:(\d+):\d+\)?$/gm)].slice(0, 20).map((m) => +m[1]);
  const fail = (error) => post(stringify({ why: error instanceof Trouble ? error.why : 'own', words: error instanceof Trouble ? error.words : [String(error?.message ?? error).slice(0, 200)], lines: linesOf(error) }));

  self.onmessage = ({ data }) => {
    try {
      const heard = parse(data);
      if (heard.parts) {
        parts = heard.parts;
        if (typeof setup !== 'function' && typeof step !== 'function') throw new Trouble('noSetup');
        if (typeof setup === 'function') whole(setup(world));
        return answer(0);
      }
      live = heard.live;
      time = heard.time;
      for (const id of heard.clicks) if (typeof click === 'function' && things.has(id)) whole(click(world, things.get(id)));
      if (typeof step === 'function') whole(step(world, heard.time, heard.seconds));
      answer(heard.no);
    } catch (error) {
      fail(error);
    }
  };
})();
