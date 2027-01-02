import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { clockNames, only } from './chips.ts';
import { ERRORS, fields, givesOut, held, log, refuse } from './help.ts';
import { CAPTURE, caller } from './mcpwm-capture.ts';
import { divide, give, groupOf, noGroup, TAG } from './mcpwm-group.ts';
import { STOPS } from './mcpwm-stops.ts';
import { DOWN, DOWNWARD, EMPTY, FULL, HIGH, KEEP, LOW, Mark, Operator, Output, PAUSE, TOGGLE, UP, UP_DOWN, UPWARD, Wave } from './motor.ts';
import { driverOf } from './old.ts';
import { mode as setMode } from '../core.ts';

/** driver/mcpwm_prelude.h: waves for servos and motors. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING } = ERRORS;

const waveOf = (m: Machine, h: unknown): Wave => held(m, h, Wave, 'mcpwm_new_timer');
const operOf = (m: Machine, h: unknown): Operator => held(m, h, Operator, 'mcpwm_new_operator');
const markOf = (m: Machine, h: unknown): Mark => held(m, h, Mark, 'mcpwm_new_comparator');
const pinOf = (m: Machine, h: unknown): Output => held(m, h, Output, 'mcpwm_new_generator');
const peakOf = (mode: number, period: number): number => (mode === UP_DOWN ? Math.floor(period / 2) : period);
const badPeriod = (m: Machine, where: string): number => refuse(m, TAG, where, 'invalid period ticks', WRONG, 'period_ticks 1 ile 65535 arasında olmalı. Dalga daha yavaş olacaksa resolution_hz sayısını küçült.', 'period_ticks has to be between 1 and 65535. For a slower wave make resolution_hz smaller.');

type Action = readonly [unknown, unknown, number];
const onTimer = (m: Machine, h: unknown, [way, event, action]: Action): number => {
  const p = pinOf(m, h);
  const { wave } = p.owner;
  if (event === 2) return refuse(m, TAG, 'mcpwm_generator_set_action_on_timer_event(153)', 'invalid event', WRONG);
  if (!wave) return refuse(m, TAG, 'mcpwm_generator_set_action_on_timer_event(157)', 'no timer is connected to the operator', STATE, 'Önce mcpwm_operator_connect_timer(…) yaz.', 'Write mcpwm_operator_connect_timer(…) first.');
  if (wave.mode === UP_DOWN && (event === FULL) !== (way === DOWNWARD)) return refuse(m, TAG, 'mcpwm_generator_set_action_on_timer_event(165)', "UTEP and DTEZ can't be reached under MCPWM_TIMER_COUNT_MODE_UP_DOWN mode", WRONG, 'İki yönlü sayarken EMPTY olayı UP yönüyle, FULL olayı DOWN yönüyle yazılır.', 'When it counts both ways, EMPTY goes with the direction UP and FULL with DOWN.');
  p.on(`t${event as number}`, way as number, action);
  return OK;
};
const onMark = (m: Machine, h: unknown, [way, mark, action]: Action): number => {
  const p = pinOf(m, h);
  if (!mark) return refuse(m, TAG, 'mcpwm_generator_set_action_on_compare_event(206)', 'invalid comparator', WRONG);
  p.on(`c${p.owner.marks.indexOf(markOf(m, mark))}`, way as number, action);
  return OK;
};
const onBrake = (m: Machine, h: unknown, [way, kind, action]: Action): number => {
  if (kind === 2) return refuse(m, TAG, 'mcpwm_generator_set_action_on_brake_event(234)', 'invalid brake mode', WRONG);
  pinOf(m, h).on(`b${kind ? 'stop' : 'cycle'}`, way as number, action);
  return OK;
};
/** Actions one after another, up to `…_ACTION_END()`. */
const several = (one: typeof onTimer, last: (a: Action) => boolean) => (m: Machine, h: unknown, ...all: unknown[]): number => {
  for (const a of all) {
    if (!Array.isArray(a)) continue;
    if (last(a as unknown as Action)) return OK;
    const code = one(m, h, a as unknown as Action);
    if (code) return code;
  }
  return m.stop('Bu listenin sonu yok: en sona adı _ACTION_END() ile biten makroyu yaz.', 'This list has no end: write the macro whose name ends in _ACTION_END() last.');
};
const notHere = (tr: string, en: string) => (m: Machine) => m.stop(tr, en);

const CALLS: Functions = {
  'esp_err_t mcpwm_new_timer(const mcpwm_timer_config_t* config, mcpwm_timer_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'mcpwm', false);
    if (!config || !to) return refuse(m, TAG, 'mcpwm_new_timer(70)', 'invalid argument', WRONG);
    const [id, source, hertz, mode, period] = fields(config) as [number, number, number, number, number];
    const g = groupOf(m, id);
    if (!g) return noGroup(m, 'mcpwm_new_timer(71)', id);
    const peak = peakOf(mode, period);
    if (peak <= 0 || peak >= 65536) return badPeriod(m, 'mcpwm_new_timer(82)');
    if (g.waves.size > 2) {
      log(m, 1, TAG, `mcpwm_timer_register_to_group(37): no free timer in group (${id})`);
      return refuse(m, TAG, 'mcpwm_new_timer(91)', 'register timer failed', MISSING, 'Her grupta üç zamanlayıcı var ve üçü de kullanılıyor.', 'Each group has three timers, and all of them are in use.');
    }
    const real = divide(m, g, source, hertz, 256, 'mcpwm_new_timer(108)');
    if (!real) return hertz ? STATE : WRONG;
    if (real !== hertz) log(m, 2, TAG, `adjust timer resolution to ${real}Hz`);
    if (mode === PAUSE) m.world.note('mcpwm pause', '.count_mode = MCPWM_TIMER_COUNT_MODE_PAUSE olan bir zamanlayıcı saymaz. MCPWM_TIMER_COUNT_MODE_UP yaz.', 'A timer with .count_mode = MCPWM_TIMER_COUNT_MODE_PAUSE does not count. Write MCPWM_TIMER_COUNT_MODE_UP.');
    const wave = new Wave(m, id, 1e6 / real, mode, peak);
    g.waves.add(wave);
    give(to, wave);
    return OK;
  },
  'esp_err_t mcpwm_del_timer(mcpwm_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const w = waveOf(m, h);
    if (w.enabled) return refuse(m, TAG, 'mcpwm_del_timer(152)', 'timer not in init state', STATE);
    w.running = false;
    w.change();
    groupOf(m, w.group)!.waves.delete(w);
    return OK;
  },
  'esp_err_t mcpwm_timer_set_period(mcpwm_timer_handle_t timer, uint32_t period)': (m: Machine, h: unknown, period: number) => {
    const w = waveOf(m, h);
    const peak = peakOf(w.mode, period);
    if (peak <= 0 || peak >= 65536) return badPeriod(m, 'mcpwm_timer_set_period(179)');
    w.setPeak(peak);
    return OK;
  },
  'esp_err_t mcpwm_timer_enable(mcpwm_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const w = waveOf(m, h);
    if (w.enabled) return refuse(m, TAG, 'mcpwm_timer_enable(249)', 'timer not in init state', STATE);
    w.enabled = true;
    return OK;
  },
  'esp_err_t mcpwm_timer_disable(mcpwm_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const w = waveOf(m, h);
    if (!w.enabled) return refuse(m, TAG, 'mcpwm_timer_disable(264)', 'timer not in enable state', STATE);
    w.enabled = false;
    return OK;
  },
  'esp_err_t mcpwm_timer_start_stop(mcpwm_timer_handle_t timer, mcpwm_timer_start_stop_cmd_t command)': (m: Machine, h: unknown, command: number) => {
    const w = waveOf(m, h);
    if (!w.enabled) return refuse(m, TAG, 'mcpwm_timer_start_stop(279)', 'timer not in enable state', STATE, 'Önce mcpwm_timer_enable(…) yaz.', 'Write mcpwm_timer_enable(…) first.');
    if (command < 2) w.halt(command === 0 ? EMPTY : FULL);
    else w.go(command === 2 ? undefined : command === 3 ? EMPTY : FULL);
    return OK;
  },
  'esp_err_t mcpwm_timer_register_event_callbacks(mcpwm_timer_handle_t timer, const mcpwm_timer_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'mcpwm_timer_register_event_callbacks(187)', 'invalid argument', WRONG);
    const w = waveOf(m, h);
    if (w.enabled) return refuse(m, TAG, 'mcpwm_timer_register_event_callbacks(210)', 'timer not in init state', STATE, 'Bu satır mcpwm_timer_enable(…) satırından önce gelmeli.', 'This line has to come before mcpwm_timer_enable(…).');
    const [full, empty, stop] = fields<unknown[]>(calls).map((fn) => caller(m, h, fn, context));
    w.calls = full || empty || stop ? (event, count, way) => ({ full, empty, stop })[event]?.(count, way) : undefined;
    w.plan();
    return OK;
  },
  'esp_err_t mcpwm_new_operator(const mcpwm_operator_config_t* config, mcpwm_oper_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    if (!config || !to) return refuse(m, TAG, 'mcpwm_new_operator(68)', 'invalid argument', WRONG);
    const [id] = fields(config) as [number];
    const g = groupOf(m, id);
    if (!g) return noGroup(m, 'mcpwm_new_operator(69)', id);
    if (g.opers.size > 2) {
      log(m, 1, TAG, `mcpwm_operator_register_to_group(35): no free operators in group (${id})`);
      return refuse(m, TAG, 'mcpwm_new_operator(79)', 'register operator failed', MISSING, 'Her grupta üç operatör var ve üçü de kullanılıyor.', 'Each group has three operators, and all of them are in use.');
    }
    const o = new Operator(id);
    g.opers.add(o);
    give(to, o);
    return OK;
  },
  'esp_err_t mcpwm_del_operator(mcpwm_oper_handle_t oper)': (m: Machine, h: unknown) => {
    const o = operOf(m, h);
    if (o.marks.length) return refuse(m, TAG, 'mcpwm_del_operator(121)', 'comparator still in working', STATE);
    if (o.pins.length) return refuse(m, TAG, 'mcpwm_del_operator(124)', 'generator still in working', STATE);
    o.wave?.drives.delete(o);
    groupOf(m, o.group)!.opers.delete(o);
    return OK;
  },
  'esp_err_t mcpwm_operator_connect_timer(mcpwm_oper_handle_t oper, mcpwm_timer_handle_t timer)': (m: Machine, h: unknown, timer: unknown) => {
    const [o, w] = [operOf(m, h), waveOf(m, timer)];
    if (o.group !== w.group) return refuse(m, TAG, 'mcpwm_operator_connect_timer(150)', 'operator and timer should reside in the same group', WRONG, 'İkisine de aynı group_id sayısını ver.', 'Give both the same group_id.');
    o.wave?.drives.delete(o);
    o.wave = w;
    w.drives.add(o);
    w.change();
    return OK;
  },
  'esp_err_t mcpwm_operator_apply_carrier(mcpwm_oper_handle_t oper, const mcpwm_carrier_config_t* config)': (m: Machine, h: unknown, config: Ref | 0) => {
    operOf(m, h);
    if (config) m.world.note('mcpwm carrier', 'Taşıyıcı dalga burada çizilmez: pinde yalnız asıl dalga görünür. Gerçek kartta her darbe çok hızlı küçük darbelere bölünür.', 'The carrier is not drawn here: the pin shows only the wave itself. On a real board each pulse is cut into many very short ones.');
    return OK;
  },
  'esp_err_t mcpwm_new_comparator(mcpwm_oper_handle_t oper, const mcpwm_comparator_config_t* config, mcpwm_cmpr_handle_t* to)': (m: Machine, h: unknown, config: Ref, to: Ref) => {
    if (!h || !config || !to) return refuse(m, TAG, 'mcpwm_new_comparator(99)', 'invalid argument', WRONG);
    const o = operOf(m, h);
    if (o.marks.length > 1) {
      log(m, 1, TAG, `mcpwm_comparator_register_to_operator(44): no free comparator in operator (${o.group},${[...groupOf(m, o.group)!.opers].indexOf(o)})`);
      return refuse(m, TAG, 'mcpwm_new_comparator(108)', 'register comparator failed', MISSING, 'Bir operatörün iki karşılaştırıcısı var ve ikisi de kullanılıyor.', 'An operator has two comparators, and both are in use.');
    }
    const c = new Mark(o);
    o.marks.push(c);
    give(to, c);
    return OK;
  },
  'esp_err_t mcpwm_del_comparator(mcpwm_cmpr_handle_t comparator)': (m: Machine, h: unknown) => {
    const c = markOf(m, h);
    c.calls = undefined;
    c.owner.wave?.plan();
    c.owner.marks = c.owner.marks.filter((x) => x !== c);
    return OK;
  },
  'esp_err_t mcpwm_comparator_set_compare_value(mcpwm_cmpr_handle_t comparator, uint32_t ticks)': (m: Machine, h: unknown, ticks: number) => {
    const c = markOf(m, h);
    const { wave } = c.owner;
    if (!wave) return refuse(m, TAG, 'mcpwm_comparator_set_compare_value(194)', 'timer and operator are not connected', STATE, 'Önce mcpwm_operator_connect_timer(…) yaz.', 'Write mcpwm_operator_connect_timer(…) first.');
    if (ticks > wave.peak) return refuse(m, TAG, 'mcpwm_comparator_set_compare_value(195)', 'compare value out of range', WRONG, `${ticks} çok büyük: zamanlayıcı ${wave.peak} sayısına kadar sayıyor.`, `${ticks} is too large: the timer counts up to ${wave.peak}.`);
    c.set(ticks);
    return OK;
  },
  'esp_err_t mcpwm_comparator_register_event_callbacks(mcpwm_cmpr_handle_t comparator, const mcpwm_comparator_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'mcpwm_comparator_register_event_callbacks(214)', 'invalid argument', WRONG);
    const c = markOf(m, h);
    c.calls = caller(m, h, fields<unknown[]>(calls)[0], context);
    c.owner.wave?.plan();
    return OK;
  },
  'esp_err_t mcpwm_new_generator(mcpwm_oper_handle_t oper, const mcpwm_generator_config_t* config, mcpwm_gen_handle_t* to)': (m: Machine, h: unknown, config: Ref, to: Ref) => {
    if (!h || !config || !to) return refuse(m, TAG, 'mcpwm_new_generator(56)', 'invalid argument', WRONG);
    const o = operOf(m, h);
    const [pin, [flip, , drain]] = fields(config) as unknown as [number, number[]];
    if (o.pins.length > 1) {
      log(m, 1, TAG, `mcpwm_generator_register_to_operator(26): no free generator in operator (${o.group},${[...groupOf(m, o.group)!.opers].indexOf(o)})`);
      return refuse(m, TAG, 'mcpwm_new_generator(61)', 'register generator failed', MISSING, 'Bir operatör iki pin sürer ve ikisi de kullanılıyor.', 'An operator drives two pins, and both are in use.');
    }
    if (!givesOut(m, pin)) return WRONG;
    if (drain) m.world.note('mcpwm drain', 'io_od_mode burada yok: pin HIGH olduğunda 3,3 V verir.', 'io_od_mode is not here: the pin gives 3.3 V while it is HIGH.');
    setMode(m, pin, 'out');
    const p = new Output(m, o, pin, !!flip);
    o.pins.push(p);
    give(to, p);
    return OK;
  },
  'esp_err_t mcpwm_del_generator(mcpwm_gen_handle_t generator)': (m: Machine, h: unknown) => {
    const p = pinOf(m, h);
    p.drop();
    p.owner.pins = p.owner.pins.filter((x) => x !== p);
    setMode(m, p.pin, 'in');
    return OK;
  },
  'esp_err_t mcpwm_generator_set_force_level(mcpwm_gen_handle_t generator, int level, bool hold)': (m: Machine, h: unknown, level: number, hold: unknown) => {
    const p = pinOf(m, h);
    if (level > 1) return refuse(m, TAG, 'mcpwm_generator_set_force_level(126)', 'invalid argument', WRONG);
    if (hold) {
      p.hold = Math.max(-1, level);
      p.owner.show();
    } else if (level >= 0) p.put(level);
    return OK;
  },
  'esp_err_t mcpwm_generator_set_action_on_timer_event(mcpwm_gen_handle_t generator, mcpwm_gen_timer_event_action_t action)': onTimer,
  'esp_err_t mcpwm_generator_set_actions_on_timer_event(mcpwm_gen_handle_t generator, ...)': several(onTimer, (a) => a[1] === 2),
  'esp_err_t mcpwm_generator_set_action_on_compare_event(mcpwm_gen_handle_t generator, mcpwm_gen_compare_event_action_t action)': onMark,
  'esp_err_t mcpwm_generator_set_actions_on_compare_event(mcpwm_gen_handle_t generator, ...)': several(onMark, (a) => !a[1]),
  'esp_err_t mcpwm_generator_set_action_on_brake_event(mcpwm_gen_handle_t generator, mcpwm_gen_brake_event_action_t action)': onBrake,
  'esp_err_t mcpwm_generator_set_actions_on_brake_event(mcpwm_gen_handle_t generator, ...)': several(onBrake, (a) => a[1] === 2),
  'esp_err_t mcpwm_generator_set_action_on_fault_event(mcpwm_gen_handle_t generator, mcpwm_gen_fault_event_action_t action)': notHere('mcpwm_generator_set_action_on_fault_event(…) burada yok: mcpwm_operator_set_brake_on_fault(…) ve mcpwm_generator_set_action_on_brake_event(…) yaz.', 'mcpwm_generator_set_action_on_fault_event(…) is not here: write mcpwm_operator_set_brake_on_fault(…) and mcpwm_generator_set_action_on_brake_event(…).'),
  'esp_err_t mcpwm_generator_set_action_on_sync_event(mcpwm_gen_handle_t generator, mcpwm_gen_sync_event_action_t action)': notHere('mcpwm_generator_set_action_on_sync_event(…) burada yok: zamanlayıcıyı mcpwm_timer_set_phase_on_sync(…) ile eşle, pin EMPTY olayında değişsin.', 'mcpwm_generator_set_action_on_sync_event(…) is not here: bring the timer in step with mcpwm_timer_set_phase_on_sync(…), and let the pin change at the event EMPTY.'),
  'esp_err_t mcpwm_generator_set_dead_time(mcpwm_gen_handle_t in, mcpwm_gen_handle_t out, const mcpwm_dead_time_config_t* config)': (m: Machine, from: unknown, to: unknown, config: Ref) => {
    if (!from || !to || !config) return refuse(m, TAG, 'mcpwm_generator_set_dead_time(316)', 'invalid argument', WRONG);
    const [a, b] = [pinOf(m, from), pinOf(m, to)];
    const [rise, fall, [turned]] = fields(config) as unknown as [number, number, number[]];
    if (a.owner !== b.owner) return refuse(m, TAG, 'mcpwm_generator_set_dead_time(317)', 'in/out generator are not derived from the same operator', WRONG, 'İki pin de aynı operatöre bağlı olmalı.', 'Both pins have to belong to the same operator.');
    if (rise >= 65536 || fall >= 65536) return refuse(m, TAG, 'mcpwm_generator_set_dead_time(318)', 'delay time out of range', WRONG);
    const taken = (part: 'rise' | 'fall') => a.owner.pins.some((p) => p !== b && p.late?.[part] && p.late.from !== a);
    if ((rise && taken('rise')) || (fall && taken('fall'))) return refuse(m, TAG, 'mcpwm_generator_set_dead_time(353)', 'delay module is in use by other generator', STATE, 'Operatörün bir yükselen, bir de düşen kenar gecikmesi var. İkisini de aynı giriş piniyle kullan.', 'An operator has one delay for rising and one for falling edges. Use both with the same input pin.');
    b.late = rise || fall ? { from: a, rise, fall, flip: !!turned } : undefined;
    b.owner.show();
    return OK;
  },
  ...CAPTURE,
  ...STOPS,
};

export const LACKS = only('motors', 'motorlar için dalga üreten birim (MCPWM) yok. Servo ve motor için driver/ledc.h, bir kenarın zamanı için esp_timer_get_time() kullan.', 'has no unit that makes waves for motors (MCPWM). Use driver/ledc.h for a servo or a motor, and esp_timer_get_time() for the moment of an edge.');
const handles = (...names: string[]): string => names.map((n) => `struct mcpwm_${n}_t { int id; }; typedef mcpwm_${n}_t *mcpwm_${n}_handle_t;`).join('\n');
export const MCPWM_TYPES: Library = {
  constants: {
    ...clockNames('MCPWM_TIMER'),
    ...clockNames('MCPWM_CAPTURE'),
    ...clockNames('MCPWM_CARRIER'),
    MCPWM_TIMER_DIRECTION_UP: UPWARD,
    MCPWM_TIMER_DIRECTION_DOWN: DOWNWARD,
    MCPWM_TIMER_EVENT_EMPTY: EMPTY,
    MCPWM_TIMER_EVENT_FULL: FULL,
    MCPWM_TIMER_EVENT_INVALID: 2,
    MCPWM_TIMER_COUNT_MODE_PAUSE: PAUSE,
    MCPWM_TIMER_COUNT_MODE_UP: UP,
    MCPWM_TIMER_COUNT_MODE_DOWN: DOWN,
    MCPWM_TIMER_COUNT_MODE_UP_DOWN: UP_DOWN,
    MCPWM_TIMER_STOP_EMPTY: 0,
    MCPWM_TIMER_STOP_FULL: 1,
    MCPWM_TIMER_START_NO_STOP: 2,
    MCPWM_TIMER_START_STOP_EMPTY: 3,
    MCPWM_TIMER_START_STOP_FULL: 4,
    MCPWM_GEN_ACTION_KEEP: KEEP,
    MCPWM_GEN_ACTION_LOW: LOW,
    MCPWM_GEN_ACTION_HIGH: HIGH,
    MCPWM_GEN_ACTION_TOGGLE: TOGGLE,
    MCPWM_OPER_BRAKE_MODE_CBC: 0,
    MCPWM_OPER_BRAKE_MODE_OST: 1,
    MCPWM_OPER_BRAKE_MODE_INVALID: 2,
    MCPWM_CAP_EDGE_POS: 0,
    MCPWM_CAP_EDGE_NEG: 1,
  },
  code: 'typedef int mcpwm_timer_clock_source_t; typedef int mcpwm_capture_clock_source_t; typedef int mcpwm_carrier_clock_source_t; typedef int mcpwm_timer_direction_t; typedef int mcpwm_timer_event_t; typedef int mcpwm_timer_count_mode_t; typedef int mcpwm_timer_start_stop_cmd_t; typedef int mcpwm_generator_action_t; typedef int mcpwm_operator_brake_mode_t; typedef int mcpwm_capture_edge_t;',
  lacks: LACKS,
};
export const MCPWM: Library = {
  functions: CALLS,
  code: `${handles('timer', 'oper', 'cmpr', 'gen', 'fault', 'sync', 'cap_timer', 'cap_channel')}
struct mcpwm_timer_event_data_t { uint32_t count_value; mcpwm_timer_direction_t direction; };
typedef bool (*mcpwm_timer_event_cb_t)(mcpwm_timer_handle_t timer, const mcpwm_timer_event_data_t *edata, void *user_ctx);
struct mcpwm_brake_event_data_t { int none_; };
typedef bool (*mcpwm_brake_event_cb_t)(mcpwm_oper_handle_t oper, const mcpwm_brake_event_data_t *edata, void *user_ctx);
struct mcpwm_fault_event_data_t { int none_; };
typedef bool (*mcpwm_fault_event_cb_t)(mcpwm_fault_handle_t fault, const mcpwm_fault_event_data_t *edata, void *user_ctx);
struct mcpwm_compare_event_data_t { uint32_t compare_ticks; mcpwm_timer_direction_t direction; };
typedef bool (*mcpwm_compare_event_cb_t)(mcpwm_cmpr_handle_t comparator, const mcpwm_compare_event_data_t *edata, void *user_ctx);
struct mcpwm_capture_event_data_t { uint32_t cap_value; mcpwm_capture_edge_t cap_edge; };
typedef bool (*mcpwm_capture_event_cb_t)(mcpwm_cap_channel_handle_t cap_channel, const mcpwm_capture_event_data_t *edata, void *user_ctx);
struct mcpwm_timer_event_callbacks_t { mcpwm_timer_event_cb_t on_full; mcpwm_timer_event_cb_t on_empty; mcpwm_timer_event_cb_t on_stop; };
struct mcpwm_timer_flags_ { uint32_t update_period_on_empty; uint32_t update_period_on_sync; uint32_t allow_pd; };
struct mcpwm_timer_config_t { int group_id; mcpwm_timer_clock_source_t clk_src; uint32_t resolution_hz; mcpwm_timer_count_mode_t count_mode; uint32_t period_ticks; int intr_priority; mcpwm_timer_flags_ flags; };
struct mcpwm_timer_sync_phase_config_t { mcpwm_sync_handle_t sync_src; uint32_t count_value; mcpwm_timer_direction_t direction; };
struct mcpwm_operator_flags_ { uint32_t update_gen_action_on_tez; uint32_t update_gen_action_on_tep; uint32_t update_gen_action_on_sync; uint32_t update_dead_time_on_tez; uint32_t update_dead_time_on_tep; uint32_t update_dead_time_on_sync; };
struct mcpwm_operator_config_t { int group_id; int intr_priority; mcpwm_operator_flags_ flags; };
struct mcpwm_brake_flags_ { uint32_t cbc_recover_on_tez; uint32_t cbc_recover_on_tep; };
struct mcpwm_brake_config_t { mcpwm_fault_handle_t fault; mcpwm_operator_brake_mode_t brake_mode; mcpwm_brake_flags_ flags; };
struct mcpwm_operator_event_callbacks_t { mcpwm_brake_event_cb_t on_brake_cbc; mcpwm_brake_event_cb_t on_brake_ost; };
struct mcpwm_carrier_flags_ { uint32_t invert_before_modulate; uint32_t invert_after_modulate; };
struct mcpwm_carrier_config_t { mcpwm_carrier_clock_source_t clk_src; uint32_t frequency_hz; uint32_t first_pulse_duration_us; float duty_cycle; mcpwm_carrier_flags_ flags; };
struct mcpwm_comparator_flags_ { uint32_t update_cmp_on_tez; uint32_t update_cmp_on_tep; uint32_t update_cmp_on_sync; };
struct mcpwm_comparator_config_t { int intr_priority; mcpwm_comparator_flags_ flags; };
struct mcpwm_comparator_event_callbacks_t { mcpwm_compare_event_cb_t on_reach; };
struct mcpwm_generator_flags_ { uint32_t invert_pwm; uint32_t io_loop_back; uint32_t io_od_mode; uint32_t pull_up; uint32_t pull_down; };
struct mcpwm_generator_config_t { int gen_gpio_num; mcpwm_generator_flags_ flags; };
struct mcpwm_gen_timer_event_action_t { mcpwm_timer_direction_t direction; mcpwm_timer_event_t event; mcpwm_generator_action_t action; };
struct mcpwm_gen_compare_event_action_t { mcpwm_timer_direction_t direction; mcpwm_cmpr_handle_t comparator; mcpwm_generator_action_t action; };
struct mcpwm_gen_brake_event_action_t { mcpwm_timer_direction_t direction; mcpwm_operator_brake_mode_t brake_mode; mcpwm_generator_action_t action; };
struct mcpwm_gen_fault_event_action_t { mcpwm_timer_direction_t direction; mcpwm_fault_handle_t fault; mcpwm_generator_action_t action; };
struct mcpwm_gen_sync_event_action_t { mcpwm_timer_direction_t direction; mcpwm_sync_handle_t sync; mcpwm_generator_action_t action; };
struct mcpwm_dead_time_flags_ { uint32_t invert_output; };
struct mcpwm_dead_time_config_t { uint32_t posedge_delay_ticks; uint32_t negedge_delay_ticks; mcpwm_dead_time_flags_ flags; };
struct mcpwm_capture_timer_flags_ { uint32_t allow_pd; };
struct mcpwm_capture_timer_config_t { int group_id; mcpwm_capture_clock_source_t clk_src; uint32_t resolution_hz; mcpwm_capture_timer_flags_ flags; };
struct mcpwm_capture_timer_sync_phase_config_t { mcpwm_sync_handle_t sync_src; uint32_t count_value; mcpwm_timer_direction_t direction; };
struct extra_capture_channel_flags { uint32_t pos_edge; uint32_t neg_edge; uint32_t pull_up; uint32_t pull_down; uint32_t invert_cap_signal; uint32_t io_loop_back; uint32_t keep_io_conf_at_exit; };
struct mcpwm_capture_channel_config_t { int gpio_num; int intr_priority; uint32_t prescale; extra_capture_channel_flags flags; };
struct mcpwm_capture_event_callbacks_t { mcpwm_capture_event_cb_t on_cap; };
struct mcpwm_timer_sync_flags_ { uint32_t propagate_input_sync; };
struct mcpwm_timer_sync_src_config_t { mcpwm_timer_event_t timer_event; mcpwm_timer_sync_flags_ flags; };
struct mcpwm_gpio_sync_flags_ { uint32_t active_neg; uint32_t io_loop_back; uint32_t pull_up; uint32_t pull_down; };
struct mcpwm_gpio_sync_src_config_t { int group_id; int gpio_num; mcpwm_gpio_sync_flags_ flags; };
struct mcpwm_soft_sync_config_t { int none_; };
struct mcpwm_gpio_fault_flags_ { uint32_t active_level; uint32_t io_loop_back; uint32_t pull_up; uint32_t pull_down; };
struct mcpwm_gpio_fault_config_t { int group_id; int intr_priority; int gpio_num; mcpwm_gpio_fault_flags_ flags; };
struct mcpwm_soft_fault_config_t { int none_; };
struct mcpwm_fault_event_callbacks_t { mcpwm_fault_event_cb_t on_fault_enter; mcpwm_fault_event_cb_t on_fault_exit; };`,
  needs: ['esp_err.h', 'hal/mcpwm_types.h'],
  lacks: LACKS,
};
