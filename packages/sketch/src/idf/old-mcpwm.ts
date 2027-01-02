import { memory, mode } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { insideOf } from './chips.ts';
import { ERRORS, fields, givesOut, isChip, log, perChip, refuse } from './help.ts';
import { Catch, Clock } from './mcpwm-capture.ts';
import { LACKS } from './mcpwm.ts';
import { DOWN, DOWNWARD, EMPTY, FULL, HIGH, KEEP, LOW, Mark, Operator, Output, PAUSE, UP, UPWARD, Wave } from './motor.ts';
import { driverOf } from './old.ts';

/** driver/mcpwm.h: the old names for the waves of driver/mcpwm_prelude.h. Timer, operator, two numbers and two pins with the same number belong together here. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;
const TAG = 'mcpwm(legacy)';
const [SYNC, CAPTURE] = [6, 84];
/** How a wave and its number go together. */
const [ACTIVE_HIGH, ACTIVE_LOW, FORCE_LOW, FORCE_HIGH] = [0, 1, 2, 3];
/** The timer counts with 16 bits. */
const MOST = 65535;

class Unit {
  /** Pins for 0A, 0B, 1A, 1B, 2A, 2B, and for the three that note edges. */
  readonly pins: number[] = Array<number>(6).fill(-1);
  readonly listens = [-1, -1, -1];
  /** Counts in a second of the whole unit and of each timer. */
  hertz: number;
  readonly paces = [1e6, 1e6, 1e6];
  readonly opers: (Operator | undefined)[] = [];
  readonly kinds = [0, 0, 0, 0, 0, 0];
  readonly clock: Clock;
  readonly catches: (Catch | undefined)[] = [];
  /** The last edge that each of them has noted. */
  readonly seen = [[0, 0], [0, 0], [0, 0]];
  constructor(m: Machine, id: number) {
    this.hertz = isChip(m, 'esp32h2') ? 12e6 : 10e6;
    this.clock = new Clock(id, isChip(m, 'esp32', 'esp32s3') ? 80e6 : this.hertz);
  }
}
const units = perChip((m) => Array.from({ length: insideOf(m).motors }, (_, i) => new Unit(m, i)));
const unitAt = (m: Machine, n: number, where: string): Unit | number => units(m)[n] ?? refuse(m, TAG, where, 'MCPWM GROUP NUM ERROR', WRONG, `Bu çipte ${insideOf(m).motors} MCPWM birimi var: MCPWM_UNIT_0${insideOf(m).motors > 1 ? ' ve MCPWM_UNIT_1' : ''}.`, `This chip has ${insideOf(m).motors} MCPWM unit${insideOf(m).motors > 1 ? 's: MCPWM_UNIT_0 and MCPWM_UNIT_1' : ': MCPWM_UNIT_0'}.`);

/** What the pins of an operator do at the ends of the count and at their numbers. */
function shape(oper: Operator, gen: number, kind: number): void {
  const pin = oper.pins[gen]!;
  const way = oper.wave!.mode;
  const mark = `c${gen}`;
  const [on, off] = kind === ACTIVE_LOW || kind === FORCE_LOW ? [LOW, HIGH] : [HIGH, LOW];
  const forced = kind >= FORCE_LOW;
  const all = (...rows: [what: string, way: number, action: number][]): void => rows.forEach(([what, w, action]) => pin.on(what, w, action));
  if (way === PAUSE) return;
  if (way === UP) all([`t${EMPTY}`, UPWARD, on], [`t${FULL}`, UPWARD, forced ? on : KEEP], [mark, UPWARD, forced ? on : off]);
  else if (way === DOWN) all([`t${FULL}`, DOWNWARD, forced ? on : off], [`t${EMPTY}`, DOWNWARD, forced ? on : KEEP], [mark, DOWNWARD, on]);
  else {
    all([`t${EMPTY}`, UPWARD, on], [mark, UPWARD, forced ? on : off], [mark, DOWNWARD, on]);
    if (forced) all([`t${FULL}`, DOWNWARD, on]);
  }
}
/** Gives an operator its two pins. A pin that the program has not named goes nowhere. */
function connect(m: Machine, u: Unit, n: number): void {
  const oper = u.opers[n];
  if (!oper) return;
  const before = oper.pins;
  for (const p of before) p.drop();
  oper.pins = [];
  for (const gen of [0, 1]) oper.pins.push(new Output(m, oper, u.pins[2 * n + gen]!, false));
  for (const gen of [0, 1]) {
    shape(oper, gen, u.kinds[2 * n + gen]!);
    const late = before[gen]?.late;
    if (late) oper.pins[gen]!.late = { ...late, from: oper.pins[before.indexOf(late.from)]! };
  }
  oper.show();
}

interface Place {
  u: Unit;
  n: number;
  oper: Operator;
  wave: Wave;
}
const act = (name: string, line: number, what: (p: Place, m: Machine, ...values: never[]) => number | void, early = false) => (m: Machine, id: number, n: number, ...values: unknown[]): number => {
  const u = unitAt(m, id, `${name}(${line})`);
  if (typeof u === 'number') return u;
  if (!(n >= 0 && n < 3)) return refuse(m, TAG, `${name}(${line})`, 'MCPWM TIMER NUM ERROR', WRONG);
  const oper = u.opers[n];
  if (!oper && !early) return refuse(m, TAG, `${name}(${line})`, 'MCPWM DRIVER NOT INITIALIZED', STATE, 'Önce mcpwm_init(…) yaz.', 'Write mcpwm_init(…) first.');
  return what({ u, n, oper: oper!, wave: oper?.wave as Wave }, m, ...(values as never[])) ?? OK;
};
const badGen = (m: Machine, gen: number, where: string): number | undefined => (gen === 0 || gen === 1 ? undefined : refuse(m, TAG, where, 'MCPWM GENERATOR ERROR', WRONG, 'MCPWM_GEN_A ya da MCPWM_GEN_B yaz.', 'Write MCPWM_GEN_A or MCPWM_GEN_B.'));
function peakFor(m: Machine, u: Unit, n: number, frequency: number): number {
  if (!frequency) return m.stop('Sıfır hertz olmaz: .frequency için 50 gibi bir sayı yaz. Gerçek kart burada sıfıra böler ve yeniden başlar.', 'Zero hertz is not possible: write a number such as 50 as .frequency. A real board divides by zero here and starts again.');
  const peak = Math.floor(u.paces[n]! / frequency);
  if (peak > MOST) m.world.note('mcpwm slow', `Bu zamanlayıcı ${frequency} Hz kadar yavaş olamaz: en az ${Math.ceil(u.paces[n]! / MOST)} Hz. mcpwm_timer_set_resolution(…) ile daha yavaş saydır.`, `This timer cannot be as slow as ${frequency} Hz: ${Math.ceil(u.paces[n]! / MOST)} Hz is the least. Make it count more slowly with mcpwm_timer_set_resolution(…).`);
  return Math.max(1, peak & MOST);
}
const duty = (gen: number, { oper, wave }: Place, percent: number): void => oper.marks[gen]!.set(Math.floor(Math.fround(Math.fround(wave.peak * percent) / 100)));
const [UNIT, TIMER] = ['mcpwm_unit_t unit', 'mcpwm_unit_t unit, mcpwm_timer_t timer'];
const setKind = act('mcpwm_set_duty_type', 378, ({ u, n, oper }, m, gen: number, kind: number) => {
  const no = badGen(m, gen, 'mcpwm_set_duty_type(378)');
  if (no) return no;
  if (kind > FORCE_HIGH) return refuse(m, TAG, 'mcpwm_set_duty_type(379)', 'MCPWM DUTY TYPE ERROR', WRONG);
  u.kinds[2 * n + gen] = kind;
  shape(oper, gen, kind);
  return OK;
});
function pinFor(m: Machine, id: number, signal: number, pin: number): number {
  driverOf(m, 'mcpwm', true);
  if (pin < 0) return OK;
  const u = unitAt(m, id, 'mcpwm_gpio_init(190)');
  if (typeof u === 'number') return u;
  if (signal < SYNC) {
    if (!givesOut(m, pin)) return refuse(m, TAG, 'mcpwm_gpio_init(194)', 'MCPWM GPIO NUM ERROR', WRONG);
    mode(m, pin, 'out');
    u.pins[signal] = pin;
    connect(m, u, signal >> 1);
  } else if (signal >= CAPTURE && signal < CAPTURE + 3) {
    // The direction says nothing about the resistors of the pin.
    const before = memory(m).mode.get(pin);
    mode(m, pin, before === 'up' || before === 'down' ? before : 'in');
    u.listens[signal - CAPTURE] = pin;
  } else m.world.note('mcpwm old signals', 'driver/mcpwm.h içindeki SYNC ve FAULT girişleri burada yok. Onlar için driver/mcpwm_prelude.h kullan: mcpwm_new_gpio_fault(…), mcpwm_new_gpio_sync_src(…).', 'The SYNC and FAULT inputs of driver/mcpwm.h are not here. Use driver/mcpwm_prelude.h for them: mcpwm_new_gpio_fault(…), mcpwm_new_gpio_sync_src(…).');
  return OK;
}
const NEWER = (name: string, other: string): Functions => ({ [`esp_err_t ${name}(int unit, ...)`]: (m: Machine) => m.stop(`${name}(…) burada yok. driver/mcpwm_prelude.h aynı işi ${other} ile yapar.`, `${name}(…) is not here. driver/mcpwm_prelude.h does the same with ${other}.`) });

const CALLS: Functions = {
  [`esp_err_t mcpwm_gpio_init(${UNIT}, mcpwm_io_signals_t signal, int pin)`]: pinFor,
  [`esp_err_t mcpwm_set_pin(${UNIT}, const mcpwm_pin_config_t* pins)`]: (m: Machine, id: number, pins: Ref) => {
    fields(pins).forEach((pin, i) => pinFor(m, id, i < 12 ? i : CAPTURE + i - 12, pin));
    return OK;
  },
  [`esp_err_t mcpwm_init(${TIMER}, const mcpwm_config_t* config)`]: act('mcpwm_init', 490, ({ u, n }, m, config: Ref) => {
    driverOf(m, 'mcpwm', true);
    const [frequency, a, b, kind, way] = fields(config) as [number, number, number, number, number];
    const wave = new Wave(m, units(m).indexOf(u), 1e6 / u.paces[n]!, way, peakFor(m, u, n, frequency));
    if (way === PAUSE) m.world.note('mcpwm pause', '.counter_mode = MCPWM_FREEZE_COUNTER ile zamanlayıcı saymaz. MCPWM_UP_COUNTER yaz.', 'With .counter_mode = MCPWM_FREEZE_COUNTER the timer does not count. Write MCPWM_UP_COUNTER.');
    const before = u.opers[n];
    for (const p of before?.pins ?? []) p.drop();
    before?.wave?.halt(EMPTY);
    const oper = (u.opers[n] = new Operator(wave.group));
    oper.marks = [new Mark(oper), new Mark(oper)];
    oper.wave = wave;
    wave.drives.add(oper);
    u.kinds[2 * n] = u.kinds[2 * n + 1] = kind;
    duty(0, { u, n, oper, wave }, a);
    duty(1, { u, n, oper, wave }, b);
    connect(m, u, n);
    wave.go();
  }, true),
  [`esp_err_t mcpwm_group_set_resolution(${UNIT}, uint32_t hertz)`]: (m: Machine, id: number, hertz: number) => {
    const u = unitAt(m, id, 'mcpwm_group_set_resolution(275)');
    if (typeof u === 'number') return u;
    const base = isChip(m, 'esp32h2') ? 96e6 : 160e6;
    if (!hertz || hertz > base) return refuse(m, TAG, 'mcpwm_group_set_resolution(280)', 'invalid resolution', WRONG);
    u.hertz = Math.floor(base / Math.floor(base / hertz));
    return OK;
  },
  [`esp_err_t mcpwm_timer_set_resolution(${TIMER}, uint32_t hertz)`]: act('mcpwm_timer_set_resolution', 291, ({ u, n, oper }, m, hertz: number) => {
    if (!hertz || hertz > u.hertz) return refuse(m, TAG, 'mcpwm_timer_set_resolution(297)', 'invalid resolution', WRONG);
    u.paces[n] = Math.floor(u.hertz / Math.floor(u.hertz / hertz));
    if (oper) m.world.note('mcpwm pace', 'mcpwm_timer_set_resolution(…) satırını mcpwm_init(…) satırından önce yaz: burada yalnız o zaman geçerli olur.', 'Write mcpwm_timer_set_resolution(…) before mcpwm_init(…): here it holds only then.');
    return OK;
  }, true),
  [`esp_err_t mcpwm_set_frequency(${TIMER}, uint32_t frequency)`]: act('mcpwm_set_frequency', 312, ({ u, n, oper, wave }, m, frequency: number) => {
    const scale = peakFor(m, u, n, frequency) / wave.peak;
    const peak = Math.round(wave.peak * scale);
    wave.setPeak(peak);
    for (const c of oper.marks) c.set(Math.floor(c.value * Math.fround(scale)));
  }),
  [`esp_err_t mcpwm_set_duty(${TIMER}, mcpwm_generator_t gen, float percent)`]: act('mcpwm_set_duty', 341, (p, m, gen: number, percent: number) => badGen(m, gen, 'mcpwm_set_duty(341)') ?? duty(gen, p, percent)),
  [`esp_err_t mcpwm_set_duty_in_us(${TIMER}, mcpwm_generator_t gen, uint32_t us)`]: act('mcpwm_set_duty_in_us', 358, ({ u, n, oper }, m, gen: number, us: number) => badGen(m, gen, 'mcpwm_set_duty_in_us(358)') ?? oper.marks[gen]!.set(Math.floor((u.paces[n]! * us) / 1e6))),
  [`esp_err_t mcpwm_set_duty_type(${TIMER}, mcpwm_generator_t gen, mcpwm_duty_type_t kind)`]: setKind,
  [`esp_err_t mcpwm_set_signal_high(${TIMER}, mcpwm_generator_t gen)`]: (m: Machine, id: number, n: number, gen: number) => setKind(m, id, n, gen, FORCE_HIGH),
  [`esp_err_t mcpwm_set_signal_low(${TIMER}, mcpwm_generator_t gen)`]: (m: Machine, id: number, n: number, gen: number) => setKind(m, id, n, gen, FORCE_LOW),
  [`uint32_t mcpwm_get_frequency(${TIMER})`]: act('mcpwm_get_frequency', 0, ({ u, n, wave }) => Math.floor(u.paces[n]! / wave.peak)),
  [`float mcpwm_get_duty(${TIMER}, mcpwm_operator_t gen)`]: act('mcpwm_get_duty', 0, ({ oper, wave }, _m, gen: number) => Math.fround((100 * (oper.marks[gen]?.value ?? 0)) / wave.peak)),
  [`uint32_t mcpwm_get_duty_in_us(${TIMER}, mcpwm_operator_t gen)`]: act('mcpwm_get_duty_in_us', 0, ({ u, n, oper }, _m, gen: number) => Math.floor((oper.marks[gen]?.value ?? 0) * (1e6 / u.paces[n]!))),
  [`esp_err_t mcpwm_start(${TIMER})`]: act('mcpwm_start', 240, ({ wave }) => wave.go()),
  [`esp_err_t mcpwm_stop(${TIMER})`]: act('mcpwm_stop', 250, ({ wave }) => wave.halt(EMPTY)),
  [`esp_err_t mcpwm_deadtime_enable(${TIMER}, mcpwm_deadtime_type_t kind, uint32_t rise, uint32_t fall)`]: act('mcpwm_deadtime_enable', 656, ({ u, n, oper }, m, kind: number, rise: number, fall: number) => {
    if (kind > 8) return refuse(m, TAG, 'mcpwm_deadtime_enable(657)', 'MCPWM DEADTIME TYPE ERROR', WRONG);
    const [a, b] = oper.pins as [Output, Output];
    // One more tick of the whole unit than the program writes.
    const [r, f] = [rise + 1, fall + 1].map((ticks) => (ticks * u.paces[n]!) / u.hertz) as [number, number];
    const edge = (from: Output, up: number, down: number, flip = false): Output['late'] => ({ from, rise: up, fall: down, flip });
    const rows: readonly (readonly [Output['late'], Output['late']])[] = [
      [a.late, b.late],
      [undefined, edge(a, 0, f)],
      [edge(a, r, 0), undefined],
      [edge(a, r, 0), edge(a, 0, f)],
      [edge(a, r, 0, true), edge(a, 0, f, true)],
      [edge(a, r, 0), edge(a, 0, f, true)],
      [edge(a, r, 0, true), edge(a, 0, f)],
      [edge(a, r, f), edge(a, r, f)],
      [edge(b, r, f), edge(b, r, f)],
    ];
    [a.late, b.late] = rows[kind]!;
    oper.show();
    return OK;
  }),
  [`esp_err_t mcpwm_deadtime_disable(${TIMER})`]: act('mcpwm_deadtime_disable', 740, ({ oper }) => {
    for (const p of oper.pins) p.late = undefined;
    oper.show();
  }),
  [`esp_err_t mcpwm_capture_enable_channel(${UNIT}, mcpwm_capture_channel_id_t channel, const mcpwm_capture_config_t* config)`]: (m: Machine, id: number, channel: number, config: Ref) => {
    driverOf(m, 'mcpwm', true);
    const u = unitAt(m, id, 'mcpwm_capture_enable_channel(852)');
    if (typeof u === 'number') return u;
    if (!(channel >= 0 && channel < 3)) return refuse(m, TAG, 'mcpwm_capture_enable_channel(853)', 'MCPWM CAPTURE NUM ERROR', WRONG);
    if (u.catches[channel]) return refuse(m, TAG, 'mcpwm_capture_enable_channel(854)', 'MCPWM USER CAP INT SERVICE ALREADY EXISTS', STATE);
    const [edge, every, fn, value] = fields<unknown[]>(config) as [number, number, unknown, unknown];
    const pin = u.listens[channel]!;
    if (pin < 0) m.world.note('mcpwm capture pin', `Bu kanalın pini yok: mcpwm_gpio_init(unit, MCPWM_CAP_${channel}, pin) yaz.`, `This channel has no pin: write mcpwm_gpio_init(unit, MCPWM_CAP_${channel}, pin).`);
    if (!u.clock.running) u.clock.run(true, m.time);
    const c = new Catch(m, u.clock, pin, Math.max(1, every), [!!(edge & 2), !!(edge & 1), 0]);
    u.catches[channel] = c;
    c.calls = (count, falls) => {
      u.seen[channel] = [count, falls];
      if (fn instanceof FnRef) m.serve(fn, [id, channel, new Ref([[falls ? 1 : 2, count]], 0), value], () => undefined);
    };
    if (pin >= 0) c.enable(true);
    return OK;
  },
  [`esp_err_t mcpwm_capture_disable_channel(${UNIT}, mcpwm_capture_channel_id_t channel)`]: (m: Machine, id: number, channel: number) => {
    const u = unitAt(m, id, 'mcpwm_capture_disable_channel(904)');
    if (typeof u === 'number') return u;
    u.catches[channel]?.enable(false);
    u.catches[channel] = undefined;
    return OK;
  },
  [`uint32_t mcpwm_capture_signal_get_value(${UNIT}, mcpwm_capture_signal_t channel)`]: (m: Machine, id: number, channel: number) => units(m)[id]?.seen[channel]?.[0] ?? 0,
  [`uint32_t mcpwm_capture_signal_get_edge(${UNIT}, mcpwm_capture_signal_t channel)`]: (m: Machine, id: number, channel: number) => (units(m)[id]?.seen[channel]?.[1] ? 2 : 1),
  [`uint32_t mcpwm_capture_get_resolution(${UNIT})`]: (m: Machine, id: number) => units(m)[id]?.clock.hertz ?? (log(m, 1, TAG, 'Invalid MCPWM instance'), 0),
  ...Object.fromEntries(['init', 'enable', 'disable', 'set_period', 'set_duty_cycle', 'oneshot_mode_enable', 'output_invert'].flatMap((name) => Object.entries(NEWER(`mcpwm_carrier_${name}`, 'mcpwm_operator_apply_carrier(…)')))),
  ...Object.fromEntries(['init', 'set_oneshot_mode', 'set_cyc_mode', 'deinit'].flatMap((name) => Object.entries(NEWER(`mcpwm_fault_${name}`, 'mcpwm_new_gpio_fault(…)')))),
  ...Object.fromEntries(['mcpwm_sync_configure', 'mcpwm_sync_disable', 'mcpwm_set_timer_sync_output', 'mcpwm_timer_trigger_soft_sync', 'mcpwm_sync_invert_gpio_synchro'].flatMap((name) => Object.entries(NEWER(name, 'mcpwm_timer_set_phase_on_sync(…)')))),
};

const list = (from: number, ...names: string[]): Record<string, number> => Object.fromEntries(names.map((name, i) => [`MCPWM_${name}`, from + i]));
export const OLD_MCPWM: Library = {
  functions: CALLS,
  constants: {
    MCPWM0A: 0, MCPWM0B: 1, MCPWM1A: 2, MCPWM1B: 3, MCPWM2A: 4, MCPWM2B: 5, ...list(SYNC, 'SYNC_0', 'SYNC_1', 'SYNC_2', 'FAULT_0', 'FAULT_1', 'FAULT_2'), ...list(CAPTURE, 'CAP_0', 'CAP_1', 'CAP_2'),
    ...list(0, 'UNIT_0', 'UNIT_1', 'UNIT_MAX'), ...list(0, 'TIMER_0', 'TIMER_1', 'TIMER_2', 'TIMER_MAX'), ...list(0, 'GEN_A', 'GEN_B', 'GEN_MAX'), ...list(0, 'OPR_A', 'OPR_B', 'OPR_MAX'),
    ...list(0, 'CARRIER_OUT_IVT_DIS', 'CARRIER_OUT_IVT_EN'), ...list(0, 'SELECT_F0', 'SELECT_F1', 'SELECT_F2'), ...list(0, 'SELECT_CAP0', 'SELECT_CAP1', 'SELECT_CAP2'),
    ...list(0, 'SELECT_NO_INPUT', 'SELECT_TIMER0_SYNC', 'SELECT_TIMER1_SYNC', 'SELECT_TIMER2_SYNC', 'SELECT_GPIO_SYNC0', 'SELECT_GPIO_SYNC1', 'SELECT_GPIO_SYNC2'), ...list(4, 'SELECT_SYNC0', 'SELECT_SYNC1', 'SELECT_SYNC2'),
    ...list(0, 'SWSYNC_SOURCE_SYNCIN', 'SWSYNC_SOURCE_TEZ', 'SWSYNC_SOURCE_TEP', 'SWSYNC_SOURCE_DISABLED'), ...list(0, 'LOW_LEVEL_TGR', 'HIGH_LEVEL_TGR'), ...list(1, 'NEG_EDGE', 'POS_EDGE', 'BOTH_EDGE'),
    ...list(0, 'FREEZE_COUNTER', 'UP_COUNTER', 'DOWN_COUNTER', 'UP_DOWN_COUNTER', 'COUNTER_MAX'), ...list(ACTIVE_HIGH, 'DUTY_MODE_0', 'DUTY_MODE_1', 'DUTY_MODE_FORCE_LOW', 'DUTY_MODE_FORCE_HIGH', 'DUTY_MODE_MAX'), ...list(FORCE_LOW, 'HAL_GENERATOR_MODE_FORCE_LOW', 'HAL_GENERATOR_MODE_FORCE_HIGH'),
    ...list(0, 'DEADTIME_BYPASS', 'BYPASS_RED', 'BYPASS_FED', 'ACTIVE_HIGH_MODE', 'ACTIVE_LOW_MODE', 'ACTIVE_HIGH_COMPLIMENT_MODE', 'ACTIVE_LOW_COMPLIMENT_MODE', 'ACTIVE_RED_FED_FROM_PWMXA', 'ACTIVE_RED_FED_FROM_PWMXB', 'DEADTIME_TYPE_MAX'),
    ...list(0, 'ACTION_NO_CHANGE', 'ACTION_FORCE_LOW', 'ACTION_FORCE_HIGH', 'ACTION_TOGGLE'),
  },
  code: `${['io_signals', 'unit', 'timer', 'generator', 'operator', 'carrier_out_ivt', 'fault_signal', 'sync_signal', 'timer_sync_trigger', 'fault_input_level', 'capture_on_edge', 'counter_type', 'duty_type', 'deadtime_type', 'output_action', 'action_on_pwmxa', 'action_on_pwmxb', 'capture_signal', 'capture_channel_id'].map((name) => `typedef int mcpwm_${name}_t;`).join(' ')}
struct mcpwm_pin_config_t { int mcpwm0a_out_num; int mcpwm0b_out_num; int mcpwm1a_out_num; int mcpwm1b_out_num; int mcpwm2a_out_num; int mcpwm2b_out_num; int mcpwm_sync0_in_num; int mcpwm_sync1_in_num; int mcpwm_sync2_in_num; int mcpwm_fault0_in_num; int mcpwm_fault1_in_num; int mcpwm_fault2_in_num; int mcpwm_cap0_in_num; int mcpwm_cap1_in_num; int mcpwm_cap2_in_num; };
struct cap_event_data_t { mcpwm_capture_on_edge_t cap_edge; uint32_t cap_value; };
typedef bool (*cap_isr_cb_t)(mcpwm_unit_t mcpwm, mcpwm_capture_channel_id_t cap_channel, const cap_event_data_t *edata, void *user_data);
struct mcpwm_config_t { uint32_t frequency; float cmpr_a; float cmpr_b; mcpwm_duty_type_t duty_mode; mcpwm_counter_type_t counter_mode; };
struct mcpwm_carrier_config_t { uint8_t carrier_period; uint8_t carrier_duty; uint8_t pulse_width_in_os; mcpwm_carrier_out_ivt_t carrier_ivt_mode; };
struct mcpwm_capture_config_t { mcpwm_capture_on_edge_t cap_edge; uint32_t cap_prescale; cap_isr_cb_t capture_cb; void *user_data; };
struct mcpwm_sync_config_t { mcpwm_sync_signal_t sync_sig; uint32_t timer_val; int count_direction; };`,
  needs: ['esp_err.h', 'hal/mcpwm_types.h'],
  lacks: LACKS,
};
