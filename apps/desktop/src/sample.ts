import type { Item } from '@coff/catalog';
import { buildNets, type Items, type Net, type Nets, type PinSource, type PinState, type Project } from '@coff/project';

/** Same number for the same text, so that a board always shows the same sample. */
const seed = (s: string): number => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);

/**
 * Made up values that show how a live board looks. Nothing is computed: a few pins switch slowly and two
 * analog pins drift. The screen has to say that these are sample values.
 */
export class SampleSource implements PinSource {
  readonly kind = 'sample';
  private readonly listeners = new Set<() => void>();
  private readonly states = new Map<string, Map<string, PinState>>();
  private nets: Nets = { list: [], of: () => undefined };
  /** What each net does, worked out at most once per beat. */
  private readonly seen = new Map<Net, PinState | undefined>();
  private project: Project | null = null;
  private timer = 0;
  private beat = 0;

  show(project: Project, items: Items): void {
    this.project = project;
    this.nets = buildNets(project, items);
    this.states.clear();
    for (const p of project.items) {
      const item = items.get(p.item);
      if (item?.kind === 'board') this.states.set(p.uid, this.start(p.uid, item));
    }
    this.tell();
  }

  private start(uid: string, item: Item): Map<string, PinState> {
    const map = new Map<string, PinState>([['power', { on: true }], ...(item.internal ?? []).map((id): [string, PinState] => [id, { on: true }])]);
    const safe = item.pins.filter((p) => p.kind === 'io' && !(p.notes ?? []).some((n) => n.level === 'danger'));
    const wired = safe.filter((p) => this.nets.of(uid, p.id));
    const order = [...wired, ...safe.filter((p) => !wired.includes(p)).sort((a, b) => seed(a.id) - seed(b.id))];
    order.slice(0, Math.max(6, wired.length)).forEach((p, i) => map.set(p.id, { on: i % 2 === 0 }));
    const analog = item.pins.filter((p) => !map.has(p.id) && p.functions?.some((f) => f.startsWith('ADC')) && (p.kind === 'input' || p.kind === 'io'));
    const top = item.limits.adcVoltsMax?.value ?? item.limits.logicVolts?.value ?? 3.3;
    analog.slice(0, 2).forEach((p, i) => map.set(p.id, { volts: top * (i ? 0.17 : 0.66) }));
    return map;
  }

  private tick(): void {
    this.beat++;
    for (const [uid, map] of this.states) {
      const digital = [...map].filter(([id, s]) => id !== 'power' && s.on !== undefined);
      const pick = digital[(this.beat + seed(uid)) % Math.max(1, digital.length)];
      if (pick) map.set(pick[0], { on: !pick[1].on });
      for (const [id, s] of map) if (s.volts !== undefined) map.set(id, { volts: Math.max(0.05, s.volts + Math.sin(this.beat * 1.7 + seed(id)) * 0.012) });
    }
    this.tell();
  }

  read(uid: string, pin: string): PinState | undefined {
    const own = this.states.get(uid);
    if (own) return own.get(pin);
    // A loose LED shines when its plus leg is high and its minus leg low.
    if (pin === 'lit') return { on: this.at(uid, 'A')?.on === true && this.at(uid, 'K')?.on === false };
    return this.at(uid, pin);
  }

  private at(uid: string, pin: string): PinState | undefined {
    const net = this.nets.of(uid, pin);
    if (!net) return undefined;
    if (!this.seen.has(net)) this.seen.set(net, this.follow(net));
    return this.seen.get(net);
  }

  /** A part shows what the board does on the same wire, also through resistors. */
  private follow(start: Net): PinState | undefined {
    const seen = new Set([start]);
    const queue = [start];
    for (let net = queue.shift(); net; net = queue.shift()) {
      for (const c of net.contacts) {
        const state = this.states.get(c.placed.uid)?.get(c.pin.id);
        if (state?.on !== undefined) return { on: state.on };
        if (c.pin.kind === 'rail') return { on: true };
        if (c.pin.kind === 'ground') return { on: false };
        if (c.item.category !== 'passive' || c.item.pins.length !== 2) continue;
        const far = this.nets.of(c.placed.uid, c.item.pins.find((p) => p.id !== c.pin.id)!.id);
        if (far && !seen.has(far)) {
          seen.add(far);
          queue.push(far);
        }
      }
    }
    return undefined;
  }

  subscribe(changed: () => void): () => void {
    this.listeners.add(changed);
    if (this.listeners.size === 1) this.timer = window.setInterval(() => this.project && this.tick(), 900);
    return () => {
      this.listeners.delete(changed);
      if (!this.listeners.size) clearInterval(this.timer);
    };
  }

  private tell(): void {
    this.seen.clear();
    for (const l of this.listeners) l();
  }
}
