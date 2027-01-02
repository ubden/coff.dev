import { beside } from '../beside.ts';
import { memory, mode } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { Ear, Watch } from './beats.ts';
import { insideOf, only } from './chips.ts';
import { ERRORS, fields, handle, held, log, perChip, refuse, thingOf } from './help.ts';
import { driverOf } from './old.ts';

/** driver/pulse_cnt.h: units that count the edges on pins beside the program, up or down, and call a function at chosen numbers. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING, ESP_ERR_NOT_SUPPORTED: CANNOT } = ERRORS;
const TAG = 'pcnt';
/** What an edge does, and what the level of the other pin makes of it. */
const [UP, DOWN] = [1, 2];
const [INVERSE, HOLD] = [1, 2];
/** How the count came to zero: from above, from below. */
const [FROM_ABOVE, FROM_BELOW, NOT_ZERO] = [0, 1, 4];

export class Channel {
  readonly edge: number;
  readonly other: number;
  /** Levels that are turned round, and those of pins that are not there. */
  readonly flips: readonly [number, number];
  readonly fixed: readonly [number, number];
  /** What a rising and a falling edge do, and what a high and a low level of the other pin mean. */
  edges: readonly [rise: number, fall: number] = [0, 0];
  levels: readonly [high: number, low: number] = [0, 0];
  readonly unit: Counter;
  constructor(unit: Counter, [edge, other, [flipEdge, flipOther, edgeLevel, otherLevel]]: readonly [number, number, readonly number[]]) {
    [this.unit, this.edge, this.other] = [unit, edge, other];
    this.flips = [flipEdge!, flipOther!];
    this.fixed = [edgeLevel!, otherLevel!];
  }
}

export class Counter {
  private readonly m: Machine;
  low: number;
  high: number;
  /** The count goes on over its limits, in the memory of the program. */
  private readonly long: boolean;
  enabled = false;
  counting = false;
  channels: Channel[] = [];
  /** Microseconds of a pulse that is too short to count. */
  filter = 0;
  calls: unknown;
  context: unknown = 0;
  self: unknown;
  /** Hears about such a number in place of `calls`. */
  heard: ((at: number, zero: number) => void) | undefined;
  /** Numbers that it tells about. False: it does so only after the next time it is set to zero. */
  readonly points = new Map<number, boolean>();
  /** It tells about every so many steps, up and down. */
  steps: [up: number, down: number] = [0, 0];
  private count = 0;
  private sum = 0;
  private readonly ears = new Map<number, Ear>();
  private readonly watch: Watch;
  constructor(m: Machine, low: number, high: number, long: boolean) {
    [this.m, this.low, this.high, this.long] = [m, low, high, long];
    this.watch = new Watch(m);
  }
  read(): number {
    beside(this.m.world).run(this.m.time);
    return this.count + this.sum;
  }
  clear(): void {
    beside(this.m.world).run(this.m.time);
    this.count = this.sum = 0;
    for (const p of this.points.keys()) this.points.set(p, true);
  }
  run(on: boolean): void {
    if (on !== this.counting) {
      beside(this.m.world).run(this.m.time);
      this.counting = on;
      if (!on) this.deaf();
      else for (const c of this.channels) for (const pin of [c.edge, c.other]) if (pin >= 0) this.listen(pin);
    }
    this.watch.set(on && (!!this.heard || this.calls instanceof FnRef));
  }
  private listen(pin: number): void {
    if (this.ears.has(pin)) return;
    const ear = new Ear(this.m, pin, (level) => {
      for (const c of this.channels) if (c.edge === pin) this.edge(c, level);
    });
    ear.shortest = this.filter;
    this.ears.set(pin, ear);
  }
  deaf(): void {
    for (const ear of this.ears.values()) ear.drop();
    this.ears.clear();
  }
  private edge(c: Channel, level: number): void {
    const other = (c.other < 0 ? c.fixed[1] : this.ears.get(c.other)!.level) ^ c.flips[1];
    const how = c.levels[other ? 0 : 1];
    const what = c.edges[level ^ c.flips[0] ? 0 : 1];
    if (!what || how === HOLD) return;
    this.step((what === UP) !== (how === INVERSE) ? 1 : -1);
  }
  private step(by: 1 | -1): void {
    this.count += by;
    const { count } = this;
    const limit = count >= this.high ? this.high : count <= this.low ? this.low : 0;
    const every = this.steps[by > 0 ? 0 : 1];
    if (every && count % every === 0) this.tell(count, NOT_ZERO);
    else if (this.points.get(limit || count) && (limit || count)) this.tell(limit || count, NOT_ZERO);
    if (limit) {
      if (this.long && this.points.has(limit)) this.sum += limit;
      this.count = 0;
    }
    if (!this.count && this.points.has(0)) this.tell(0, by < 0 === !limit ? FROM_ABOVE : FROM_BELOW);
  }
  private tell(at: number, zero: number): void {
    if (this.heard) this.heard(at, zero);
    else if (this.calls instanceof FnRef) this.m.serve(this.calls, [this.self, new Ref([[at, zero]], 0), this.context], () => undefined);
  }
}

const used = perChip(() => new Set<Counter>());
const unitOf = (m: Machine, h: unknown): Counter => held(m, h, Counter, 'pcnt_new_unit');
const channelOf = (m: Machine, h: unknown): Channel => held(m, h, Channel, 'pcnt_new_channel');
const START = ['unit not in init state', 'Bu ayar pcnt_unit_enable(…) satırından önce yapılmalı.', 'This setting has to come before pcnt_unit_enable(…).'] as const;
const early = (m: Machine, u: Counter, where: string): number | undefined => (u.enabled ? refuse(m, TAG, where, START[0], STATE, START[1], START[2]) : undefined);

/** A pin that something listens to: with its resistor to plus, unless the program itself drives it. */
export function hears(m: Machine, pin: number): void {
  if (pin >= 0 && memory(m).mode.get(pin) !== 'out') mode(m, pin, 'up');
}

const CALLS: Functions = {
  'esp_err_t pcnt_new_unit(const pcnt_unit_config_t* config, pcnt_unit_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'pcnt', false);
    if (!config || !to) return refuse(m, TAG, 'pcnt_new_unit(214)', 'invalid argument', WRONG);
    const [low, high, , [long, up, down]] = fields(config) as unknown as [number, number, number, number[]];
    if (low >= 0 || high <= 0 || low < -32768 || high > 32767) return refuse(m, TAG, 'pcnt_new_unit(215)', `invalid limit range:[${low},${high}]`, WRONG, 'low_limit sıfırdan küçük (en az -32768), high_limit sıfırdan büyük (en çok 32767) olmalı.', 'low_limit has to be below zero (not below -32768) and high_limit above zero (not above 32767).');
    if (up && down) return refuse(m, TAG, 'pcnt_new_unit(223)', `${m.world.chip.model.replace('-', '')} can't trigger step notify in both direction`, CANNOT);
    const all = used(m);
    if (all.size >= insideOf(m).counters) {
      log(m, 1, TAG, 'pcnt_register_to_group(177): no free unit');
      return refuse(m, TAG, 'pcnt_new_unit(234)', 'register unit failed', MISSING, `Bu çipte ${insideOf(m).counters} darbe sayacı var ve hepsi kullanılıyor.`, `This chip has ${insideOf(m).counters} pulse counters, and all of them are in use.`);
    }
    const u = new Counter(m, low, high, !!long);
    all.add(u);
    to.at[to.i] = u.self = handle(u);
    return OK;
  },
  'esp_err_t pcnt_del_unit(pcnt_unit_handle_t unit)': (m: Machine, h: unknown) => {
    const u = unitOf(m, h);
    if (u.enabled) return refuse(m, TAG, 'pcnt_del_unit(331)', START[0], STATE);
    if (u.channels.length) return refuse(m, TAG, 'pcnt_del_unit(337)', 'channel 0 still in working', STATE, 'Önce kanalları pcnt_del_channel(…) ile sil.', 'First delete the channels with pcnt_del_channel(…).');
    used(m).delete(u);
    return OK;
  },
  'esp_err_t pcnt_unit_set_glitch_filter(pcnt_unit_handle_t unit, const pcnt_glitch_filter_config_t* config)': (m: Machine, h: unknown, config: Ref | 0) => {
    const u = unitOf(m, h);
    const no = early(m, u, 'pcnt_unit_set_glitch_filter(401)');
    if (no) return no;
    const ticks = config ? Math.floor((80 * fields(config)[0]!) / 1000) : 0;
    if (ticks > 1023) return refuse(m, TAG, 'pcnt_unit_set_glitch_filter(405)', 'glitch width out of range', WRONG, 'max_glitch_ns en çok 12787 olabilir. Düğme titremesi bundan çok daha uzun sürer: onun için 100 nF bir kondansatör tak.', 'max_glitch_ns can be 12787 at most. The bouncing of a button lasts much longer: put a capacitor of 100 nF there for it.');
    u.filter = ticks / 80;
    return OK;
  },
  'esp_err_t pcnt_unit_set_clear_signal(pcnt_unit_handle_t unit, const pcnt_clear_signal_config_t* config)': (m: Machine) => m.stop('pcnt_unit_set_clear_signal(…) burada yok: sayacı sıfırlamak için o pine bir kesme bağla ve pcnt_unit_clear_count(…) yaz.', 'pcnt_unit_set_clear_signal(…) is not here: attach an interrupt to that pin and write pcnt_unit_clear_count(…) to set the count to zero.'),
  'esp_err_t pcnt_unit_enable(pcnt_unit_handle_t unit)': (m: Machine, h: unknown) => {
    const u = unitOf(m, h);
    if (u.enabled) return refuse(m, TAG, 'pcnt_unit_enable(424)', START[0], STATE);
    u.enabled = true;
    return OK;
  },
  'esp_err_t pcnt_unit_disable(pcnt_unit_handle_t unit)': (m: Machine, h: unknown) => {
    const u = unitOf(m, h);
    if (!u.enabled) return refuse(m, TAG, 'pcnt_unit_disable(442)', 'unit not in enable state', STATE);
    u.enabled = false;
    return OK;
  },
  'esp_err_t pcnt_unit_start(pcnt_unit_handle_t unit)': (m: Machine, h: unknown) => {
    const u = unitOf(m, h);
    if (!u.enabled) return refuse(m, TAG, 'pcnt_unit_start(460)', 'unit not enabled yet', STATE, 'Önce pcnt_unit_enable(…) yaz.', 'Write pcnt_unit_enable(…) first.');
    if ([...u.points].some(([, yes]) => !yes)) m.world.note('pcnt clear', 'pcnt_unit_add_watch_point(…) ile eklenen sayılar pcnt_unit_clear_count(…) satırından sonra geçerli olur: onu pcnt_unit_start(…) satırından önce yaz.', 'The numbers of pcnt_unit_add_watch_point(…) count only after pcnt_unit_clear_count(…): write it before pcnt_unit_start(…).');
    u.run(true);
    return OK;
  },
  'esp_err_t pcnt_unit_stop(pcnt_unit_handle_t unit)': (m: Machine, h: unknown) => {
    const u = unitOf(m, h);
    if (!u.enabled) return refuse(m, TAG, 'pcnt_unit_stop(474)', 'unit not enabled yet', STATE);
    u.run(false);
    return OK;
  },
  'esp_err_t pcnt_unit_clear_count(pcnt_unit_handle_t unit)': (m: Machine, h: unknown) => (unitOf(m, h).clear(), OK),
  'esp_err_t pcnt_unit_get_count(pcnt_unit_handle_t unit, int* to)': (m: Machine, h: unknown, to: unknown) => {
    if (!(to instanceof Ref)) return refuse(m, TAG, 'pcnt_unit_get_count(507)', 'invalid argument', WRONG);
    to.at[to.i] = unitOf(m, h).read();
    return OK;
  },
  'esp_err_t pcnt_unit_register_event_callbacks(pcnt_unit_handle_t unit, const pcnt_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!thingOf(h, Counter) || !calls) return refuse(m, TAG, 'pcnt_unit_register_event_callbacks(520)', 'invalid argument', WRONG);
    const u = unitOf(m, h);
    if (u.calls === undefined && u.enabled) return refuse(m, TAG, 'pcnt_unit_register_event_callbacks(537)', START[0], STATE, START[1], START[2]);
    [u.calls, u.context] = [fields<unknown[]>(calls)[0], context];
    return OK;
  },
  'esp_err_t pcnt_unit_add_watch_point(pcnt_unit_handle_t unit, int at)': (m: Machine, h: unknown, at: number) => {
    const u = unitOf(m, h);
    if (at > u.high || at < u.low) return refuse(m, TAG, 'pcnt_unit_add_watch_point(564)', 'watch_point out of limit', WRONG, `${at} sayısı low_limit ile high_limit arasında değil.`, `${at} is not between low_limit and high_limit.`);
    const own = (p: number) => p !== 0 && p !== u.low && p !== u.high;
    const code = u.points.has(at) ? STATE : own(at) && [...u.points.keys()].filter(own).length >= 2 ? MISSING : OK;
    if (code) return refuse(m, TAG, 'pcnt_unit_add_watch_point(634)', `add watchpoint ${at} failed`, code, code === MISSING ? 'Sıfır ve iki sınırdan başka yalnız iki sayı izlenebilir.' : '', code === MISSING ? 'Besides zero and the two limits only two numbers can be watched.' : '');
    // The newer chips take a new number at once.
    u.points.set(at, !own(at) || !!insideOf(m).steps || !/^esp32(-s[23])?$/.test(m.world.chip.model));
    return OK;
  },
  'esp_err_t pcnt_unit_remove_watch_point(pcnt_unit_handle_t unit, int at)': (m: Machine, h: unknown, at: number) => (unitOf(m, h).points.delete(at) ? OK : refuse(m, TAG, 'pcnt_unit_remove_watch_point(675)', `watch point ${at} not added yet`, STATE)),
  'esp_err_t pcnt_unit_add_watch_step(pcnt_unit_handle_t unit, int every)': (m: Machine, h: unknown, every: number) => {
    const u = unitOf(m, h);
    if (!insideOf(m).steps) return m.stop('Bu çipin darbe sayacı her N adımda bir haber veremez: pcnt_unit_add_watch_point(…) kullan.', 'The pulse counter of this chip cannot tell about every N steps: use pcnt_unit_add_watch_point(…).');
    if (!every || every < u.low || every > u.high) return refuse(m, TAG, 'pcnt_unit_add_watch_step(687)', 'invalid step interval', WRONG);
    u.steps[every > 0 ? 0 : 1] = every;
    return OK;
  },
  'esp_err_t pcnt_unit_remove_watch_step(pcnt_unit_handle_t unit)': (m: Machine, h: unknown) => ((unitOf(m, h).steps = [0, 0]), OK),
  'esp_err_t pcnt_new_channel(pcnt_unit_handle_t unit, const pcnt_chan_config_t* config, pcnt_channel_handle_t* to)': (m: Machine, h: unknown, config: Ref, to: Ref) => {
    if (!thingOf(h, Counter) || !config || !to) return refuse(m, TAG, 'pcnt_new_channel(777)', 'invalid argument', WRONG);
    const u = unitOf(m, h);
    const no = early(m, u, 'pcnt_new_channel(778)');
    if (no) return no;
    if (u.channels.length > 1) return refuse(m, TAG, 'pcnt_new_channel(797)', `no free channel in unit (0,${[...used(m)].indexOf(u)})`, MISSING, 'Bir darbe sayacının iki kanalı vardır ve ikisi de kullanılıyor.', 'A pulse counter has two channels, and both are in use.');
    const c = new Channel(u, fields(config) as unknown as [number, number, number[]]);
    u.channels.push(c);
    hears(m, c.edge);
    hears(m, c.other);
    to.at[to.i] = handle(c);
    return OK;
  },
  'esp_err_t pcnt_del_channel(pcnt_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = channelOf(m, h);
    c.unit.channels = c.unit.channels.filter((x) => x !== c);
    return OK;
  },
  'esp_err_t pcnt_channel_set_edge_action(pcnt_channel_handle_t channel, pcnt_channel_edge_action_t rise, pcnt_channel_edge_action_t fall)': (m: Machine, h: unknown, rise: number, fall: number) => ((channelOf(m, h).edges = [rise, fall]), OK),
  'esp_err_t pcnt_channel_set_level_action(pcnt_channel_handle_t channel, pcnt_channel_level_action_t high, pcnt_channel_level_action_t low)': (m: Machine, h: unknown, high: number, low: number) => ((channelOf(m, h).levels = [high, low]), OK),
};

export const PCNT_TYPES: Library = {
  constants: { PCNT_CHANNEL_LEVEL_ACTION_KEEP: 0, PCNT_CHANNEL_LEVEL_ACTION_INVERSE: INVERSE, PCNT_CHANNEL_LEVEL_ACTION_HOLD: HOLD, PCNT_CHANNEL_EDGE_ACTION_HOLD: 0, PCNT_CHANNEL_EDGE_ACTION_INCREASE: UP, PCNT_CHANNEL_EDGE_ACTION_DECREASE: DOWN, PCNT_UNIT_ZERO_CROSS_POS_ZERO: FROM_ABOVE, PCNT_UNIT_ZERO_CROSS_NEG_ZERO: FROM_BELOW, PCNT_UNIT_ZERO_CROSS_NEG_POS: 2, PCNT_UNIT_ZERO_CROSS_POS_NEG: 3, PCNT_UNIT_ZERO_CROSS_INVALID: NOT_ZERO },
  code: 'typedef int pcnt_channel_level_action_t; typedef int pcnt_channel_edge_action_t; typedef int pcnt_unit_zero_cross_mode_t;',
};
export const PCNT: Library = {
  functions: CALLS,
  code: `struct pcnt_unit_t { int id; }; typedef pcnt_unit_t *pcnt_unit_handle_t; struct pcnt_chan_t { int id; }; typedef pcnt_chan_t *pcnt_channel_handle_t;
struct pcnt_watch_event_data_t { int watch_point_value; pcnt_unit_zero_cross_mode_t zero_cross_mode; };
typedef bool (*pcnt_watch_cb_t)(pcnt_unit_handle_t unit, const pcnt_watch_event_data_t *edata, void *user_ctx);
struct pcnt_event_callbacks_t { pcnt_watch_cb_t on_reach; };
struct pcnt_unit_flags_ { uint32_t accum_count; uint32_t en_step_notify_up; uint32_t en_step_notify_down; };
struct pcnt_unit_config_t { int low_limit; int high_limit; int intr_priority; pcnt_unit_flags_ flags; };
struct pcnt_chan_flags_ { uint32_t invert_edge_input; uint32_t invert_level_input; uint32_t virt_edge_io_level; uint32_t virt_level_io_level; uint32_t io_loop_back; };
struct pcnt_chan_config_t { int edge_gpio_num; int level_gpio_num; pcnt_chan_flags_ flags; };
struct pcnt_glitch_filter_config_t { uint32_t max_glitch_ns; };
struct pcnt_clear_flags_ { uint32_t invert_clear_signal; uint32_t io_loop_back; };
struct pcnt_clear_signal_config_t { int clear_signal_gpio_num; pcnt_clear_flags_ flags; };`,
  needs: ['esp_err.h', 'hal/pcnt_types.h'],
  lacks: only('counters', 'darbe sayacı (PCNT) yok. Kenarları gpio_isr_handler_add(…) ile bağladığın bir fonksiyonda kendin say.', 'has no pulse counter (PCNT). Count the edges yourself in a function that gpio_isr_handler_add(…) attaches.'),
};
