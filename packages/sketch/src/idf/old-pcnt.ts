import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { insideOf, only } from './chips.ts';
import { ERRORS, fields, perChip, refuse } from './help.ts';
import { driverOf } from './old.ts';
import { Channel, Counter, hears } from './pcnt.ts';

/** driver/pcnt.h: the old names for the units of driver/pulse_cnt.h. Here each unit has two numbers of its own that it tells about. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;
const TAG = 'pcnt(legacy)';
const [FIRST, SECOND, LOWEST, HIGHEST, ZERO] = [4, 8, 16, 32, 64];
const EVENTS = [FIRST, SECOND, LOWEST, HIGHEST, ZERO];

class Old {
  readonly count: Counter;
  /** The program has set it to zero once: until then it stands still. */
  ready = false;
  paused = false;
  filter = 0;
  filters = false;
  /** The numbers for the events, and which of them are switched on. */
  readonly values: Record<number, number> = { [FIRST]: 0, [SECOND]: 0 };
  readonly on = new Set<number>();
  /** What has happened the last time. */
  status = 0;
  hears = true;
  isr: readonly [fn: FnRef, value: unknown] | undefined;
  constructor(m: Machine) {
    this.count = new Counter(m, -32768, 32767, false);
    this.count.heard = (at, zero) => {
      const { low, high } = this.count;
      this.status = (at === high ? HIGHEST : at === low ? LOWEST : at === 0 ? ZERO : 0) | (at === this.values[FIRST] && this.on.has(FIRST) ? FIRST : 0) | (at === this.values[SECOND] && this.on.has(SECOND) ? SECOND : 0) | (at ? 0 : zero & 3);
      if (this.isr && this.hears) m.serve(this.isr[0], [this.isr[1]], () => undefined);
    };
  }
  run(): void {
    this.count.run(this.ready && !this.paused);
  }
  /** Something about its pins is different. */
  again(): void {
    this.count.filter = this.filters ? this.filter / 80 : 0;
    this.count.run(false);
    this.run();
  }
  /** Puts the numbers together that are switched on. New ones of its own hold only after the next time it is set to zero. */
  points(m: Machine): void {
    const { points, low, high } = this.count;
    const before = new Map(points);
    points.clear();
    const fresh = !/^esp32(-s[23])?$/.test(m.world.chip.model);
    for (const e of this.on) {
      const at = e === ZERO ? 0 : e === LOWEST ? low : e === HIGHEST ? high : this.values[e]!;
      points.set(at, e >= LOWEST || fresh || before.get(at) === true);
    }
  }
}
const made = perChip((m) => Array.from({ length: insideOf(m).counters }, () => new Old(m)));
const ready = perChip(() => ({ config: false, service: false }));

/** The unit with this number, or the refusal of the driver. */
function unit(m: Machine, n: number, where: string): Old | number {
  if (!ready(m).config) return refuse(m, TAG, where, 'PCNT driver error', STATE, 'Önce pcnt_unit_config(…) yaz.', 'Write pcnt_unit_config(…) first.');
  return made(m)[n] ?? refuse(m, TAG, where, 'PCNT UNIT ERROR', WRONG, `Bu çipte ${insideOf(m).counters} darbe sayacı var: PCNT_UNIT_0 ile PCNT_UNIT_${insideOf(m).counters - 1} arası.`, `This chip has ${insideOf(m).counters} pulse counters: PCNT_UNIT_0 to PCNT_UNIT_${insideOf(m).counters - 1}.`);
}
const act = (where: string, what: (u: Old, m: Machine, ...values: never[]) => number | void) => (m: Machine, n: number, ...values: unknown[]): number => {
  const u = unit(m, n, where);
  return typeof u === 'number' ? u : (what(u, m, ...(values as never[])) ?? OK);
};
const tell = (where: string, value: (u: Old, m: Machine) => number) => act(where, (u, m, to: unknown) => {
  if (!(to instanceof Ref)) return refuse(m, TAG, where, 'PCNT ADDRESS ERROR', WRONG);
  to.at[to.i] = value(u, m);
  return OK;
});
/** Two pins for a channel. -1: none, and then it reads high, as a pin with its resistor does. */
function pins(m: Machine, u: Old, channel: number, edge: number, other: number): Channel {
  const before = u.count.channels[channel];
  const c = new Channel(u.count, [edge, other, [0, 0, 1, 1]]);
  if (before) [c.edges, c.levels] = [before.edges, before.levels];
  u.count.channels[channel] = c;
  hears(m, edge);
  hears(m, other);
  return c;
}
/** An interrupt needs its service. */
const served = (m: Machine, where: string, text: string): number | undefined => (ready(m).service ? undefined : refuse(m, TAG, where, text, STATE, 'Önce pcnt_isr_service_install(0) yaz.', 'Write pcnt_isr_service_install(0) first.'));

const CALLS: Functions = {
  'esp_err_t pcnt_unit_config(const pcnt_config_t* config)': (m: Machine, config: Ref) => {
    driverOf(m, 'pcnt', true);
    ready(m).config = true;
    const [edge, other, low, high, rise, fall, most, least, n, channel] = fields(config) as [number, number, number, number, number, number, number, number, number, number];
    const u = unit(m, n, '_pcnt_unit_config(373)');
    if (typeof u === 'number') return u;
    if (channel > 1) return refuse(m, TAG, '_pcnt_unit_config(374)', 'PCNT CHANNEL ERROR', WRONG);
    if (edge >= 0 && edge === other) return refuse(m, TAG, '_pcnt_unit_config(375)', 'PCNT pulse input io error', WRONG, 'pulse_gpio_num ile ctrl_gpio_num aynı pin olamaz. İkinci pin yoksa PCNT_PIN_NOT_USED yaz.', 'pulse_gpio_num and ctrl_gpio_num cannot be the same pin. Write PCNT_PIN_NOT_USED when there is no second one.');
    if (most < 0 || least > 0) refuse(m, TAG, '_pcnt_set_event_value(189)', 'PCNT limit value error', WRONG, 'counter_h_lim sıfırdan büyük, counter_l_lim sıfırdan küçük olmalı.', 'counter_h_lim has to be above zero, and counter_l_lim below zero.');
    if (most >= 0) u.count.high = most;
    if (least <= 0) u.count.low = least;
    for (const e of [HIGHEST, LOWEST, ZERO]) u.on.delete(e);
    u.filters = false;
    const c = pins(m, u, channel, edge, other);
    c.edges = [rise, fall];
    c.levels = [high, low];
    u.points(m);
    u.again();
    return OK;
  },
  'esp_err_t pcnt_get_counter_value(int unit, int16_t* to)': tell('_pcnt_get_counter_value(109)', (u, m) => {
    if (!u.ready) m.world.note('pcnt clear', 'Bu sayaç daha saymıyor: pcnt_unit_config(…) satırından sonra pcnt_counter_pause(…), pcnt_counter_clear(…) ve pcnt_counter_resume(…) yaz.', 'This counter does not count yet: write pcnt_counter_pause(…), pcnt_counter_clear(…) and pcnt_counter_resume(…) after pcnt_unit_config(…).');
    return u.count.read();
  }),
  'esp_err_t pcnt_counter_pause(int unit)': act('_pcnt_counter_pause(118)', (u) => {
    u.paused = true;
    u.run();
  }),
  'esp_err_t pcnt_counter_resume(int unit)': act('_pcnt_counter_resume(128)', (u) => {
    u.paused = false;
    u.run();
  }),
  'esp_err_t pcnt_counter_clear(int unit)': act('_pcnt_counter_clear(138)', (u) => {
    u.ready = true;
    u.count.clear();
    u.run();
  }),
  'esp_err_t pcnt_intr_enable(int unit)': act('_pcnt_intr_enable(148)', (u) => void (u.hears = true)),
  'esp_err_t pcnt_intr_disable(int unit)': act('_pcnt_intr_enable(148)', (u) => void (u.hears = false)),
  'esp_err_t pcnt_event_enable(int unit, int event)': act('_pcnt_event_enable(158)', (u, m, e: number) => {
    if (!EVENTS.includes(e)) return refuse(m, TAG, '_pcnt_event_enable(177)', 'PCNT value type error', WRONG);
    u.on.add(e);
    u.points(m);
    return OK;
  }),
  'esp_err_t pcnt_event_disable(int unit, int event)': act('_pcnt_event_enable(158)', (u, m, e: number) => {
    u.on.delete(e);
    u.points(m);
  }),
  'esp_err_t pcnt_set_event_value(int unit, int event, int16_t value)': act('_pcnt_set_event_value(186)', (u, m, e: number, value: number) => {
    if (!EVENTS.includes(e)) return refuse(m, TAG, '_pcnt_set_event_value(187)', 'PCNT value type error', WRONG);
    if (e === LOWEST ? value > 0 : e === HIGHEST && value < 0) return refuse(m, TAG, `_pcnt_set_event_value(${e === LOWEST ? 188 : 189})`, 'PCNT limit value error', WRONG);
    if (e === LOWEST) u.count.low = value;
    else if (e === HIGHEST) u.count.high = value;
    else if (e !== ZERO) u.values[e] = value;
    u.points(m);
    return OK;
  }),
  'esp_err_t pcnt_get_event_value(int unit, int event, int16_t* to)': act('_pcnt_get_event_value(212)', (u, m, e: number, to: unknown) => {
    if (!(to instanceof Ref)) return refuse(m, TAG, '_pcnt_get_event_value(214)', 'PCNT ADDRESS ERROR', WRONG);
    if (e !== ZERO) to.at[to.i] = e === LOWEST ? u.count.low : e === HIGHEST ? u.count.high : (u.values[e] ?? 0);
    return OK;
  }),
  'esp_err_t pcnt_get_event_status(int unit, uint32_t* to)': tell('_pcnt_get_event_status(238)', (u) => u.status),
  'esp_err_t pcnt_set_pin(int unit, int channel, int edge, int other)': act('_pcnt_set_pin(84)', (u, m, channel: number, edge: number, other: number) => {
    pins(m, u, channel & 1, edge, other);
    u.again();
  }),
  'esp_err_t pcnt_filter_enable(int unit)': act('_pcnt_filter_enable(268)', (u) => {
    u.filters = true;
    u.again();
  }),
  'esp_err_t pcnt_filter_disable(int unit)': act('_pcnt_filter_enable(268)', (u) => {
    u.filters = false;
    u.again();
  }),
  'esp_err_t pcnt_set_filter_value(int unit, uint16_t value)': act('_pcnt_set_filter_value(247)', (u, m, value: number) => {
    if (value > 1023) return refuse(m, TAG, '_pcnt_set_filter_value(248)', 'PCNT PARAM ERROR', WRONG, 'Süzgeç en çok 1023 olabilir: 80 MHz saatin 1023 vuruşu, yani 12,8 mikrosaniye.', 'The filter can be 1023 at most: that many ticks of the clock with 80 MHz, 12.8 microseconds.');
    u.filter = value;
    u.again();
    return OK;
  }),
  'esp_err_t pcnt_get_filter_value(int unit, uint16_t* to)': tell('_pcnt_get_filter_value(259)', (u) => u.filter),
  'esp_err_t pcnt_set_mode(int unit, int channel, int rise, int fall, int high, int low)': act('_pcnt_set_mode(71)', (u, m, channel: number, rise: number, fall: number, high: number, low: number) => {
    const c = u.count.channels[channel & 1] ?? pins(m, u, channel & 1, -1, -1);
    [c.edges, c.levels] = [[rise, fall], [high, low]];
  }),
  'esp_err_t pcnt_isr_service_install(int flags)': (m: Machine) => {
    if (ready(m).service) return refuse(m, TAG, '_pcnt_isr_service_install(329)', 'ISR service already installed', STATE);
    ready(m).service = true;
    return OK;
  },
  'void pcnt_isr_service_uninstall()': (m: Machine) => {
    ready(m).service = false;
    for (const u of made(m)) u.isr = undefined;
  },
  'esp_err_t pcnt_isr_handler_add(int unit, any fn, any value)': (m: Machine, n: number, fn: unknown, _t: unknown, value: unknown) =>
    served(m, '_pcnt_isr_handler_add(280)', 'ISR service is not installed, call pcnt_install_isr_service() first') ?? act('_pcnt_isr_handler_add(281)', (u) => {
      [u.isr, u.hears] = [fn instanceof FnRef ? [fn, value] : undefined, true];
    })(m, n),
  'esp_err_t pcnt_isr_handler_remove(int unit)': (m: Machine, n: number) => served(m, '_pcnt_isr_handler_remove(297)', 'ISR service is not installed') ?? act('_pcnt_isr_handler_remove(298)', (u) => void (u.isr = undefined))(m, n),
  'esp_err_t pcnt_isr_register(any fn, any value, int flags, void* to)': (m: Machine) => m.stop('pcnt_isr_register(…) burada yok: pcnt_isr_service_install(0) ve pcnt_isr_handler_add(…) yaz.', 'pcnt_isr_register(…) is not here: write pcnt_isr_service_install(0) and pcnt_isr_handler_add(…).'),
};

export const OLD_PCNT: Library = {
  functions: CALLS,
  constants: {
    PCNT_PIN_NOT_USED: -1, PCNT_PORT_0: 0, ...Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`PCNT_UNIT_${i}`, i])), PCNT_UNIT_MAX: 8, PCNT_CHANNEL_0: 0, PCNT_CHANNEL_1: 1, PCNT_CHANNEL_MAX: 2,
    PCNT_EVT_THRES_1: FIRST, PCNT_EVT_THRES_0: SECOND, PCNT_EVT_L_LIM: LOWEST, PCNT_EVT_H_LIM: HIGHEST, PCNT_EVT_ZERO: ZERO, PCNT_EVT_MAX: 65,
    PCNT_MODE_KEEP: 0, PCNT_MODE_REVERSE: 1, PCNT_MODE_DISABLE: 2, PCNT_MODE_MAX: 3, PCNT_COUNT_DIS: 0, PCNT_COUNT_INC: 1, PCNT_COUNT_DEC: 2, PCNT_COUNT_MAX: 3,
  },
  code: `typedef int pcnt_port_t; typedef int pcnt_unit_t; typedef int pcnt_channel_t; typedef int pcnt_evt_type_t; typedef int pcnt_ctrl_mode_t; typedef int pcnt_count_mode_t; typedef intr_handle_t pcnt_isr_handle_t;
struct pcnt_config_t { int pulse_gpio_num; int ctrl_gpio_num; pcnt_ctrl_mode_t lctrl_mode; pcnt_ctrl_mode_t hctrl_mode; pcnt_count_mode_t pos_mode; pcnt_count_mode_t neg_mode; int16_t counter_h_lim; int16_t counter_l_lim; pcnt_unit_t unit; pcnt_channel_t channel; };`,
  needs: ['esp_err.h', 'esp_intr_alloc.h', 'hal/pcnt_types.h'],
  lacks: only('counters', 'darbe sayacı (PCNT) yok. Kenarları gpio_isr_handler_add(…) ile bağladığın bir fonksiyonda kendin say.', 'has no pulse counter (PCNT). Count the edges yourself in a function that gpio_isr_handler_add(…) attaches.'),
};
