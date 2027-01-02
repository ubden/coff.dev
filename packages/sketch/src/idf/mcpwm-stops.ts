import { mode } from '../core.ts';
import type { Functions } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { Ear, Watch } from './beats.ts';
import { ERRORS, fields, held, refuse } from './help.ts';
import { caller, Clock } from './mcpwm-capture.ts';
import { give, groupOf, noGroup, TAG } from './mcpwm-group.ts';
import { DOWN, DOWNWARD, EMPTY, FULL, Operator, UPWARD, Wave } from './motor.ts';

/** What stops a motor at once (a fault), and what makes timers run in step (a sync). */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;

/** Listens to a pin for as long as the program runs. */
function listen(m: Machine, pin: number, [up, down]: readonly [number, number], tell: (level: 0 | 1) => void): Ear {
  mode(m, pin, up ? 'up' : down ? 'down' : 'in');
  new Watch(m).set(true);
  return new Ear(m, pin, tell);
}

class Fault {
  readonly soft: boolean;
  active = false;
  enters: ((...data: number[]) => void) | undefined;
  leaves: ((...data: number[]) => void) | undefined;
  ear: Ear | undefined;
  readonly stops = new Map<Operator, { kind: 'cycle' | 'stop'; free: number }>();
  constructor(soft: boolean) {
    this.soft = soft;
  }
  set(on: boolean): void {
    if (on === this.active) return;
    this.active = on;
    for (const [oper, { kind, free }] of this.stops) {
      if (on) {
        oper.brake = kind;
        oper.show();
        oper.braked?.(kind);
      } else if (kind === 'cycle') this.release(oper, free);
    }
    (on ? this.enters : this.leaves)?.(0);
  }
  /** The motor goes on at the next end of the count. */
  private release(oper: Operator, event: number): void {
    const { wave } = oper;
    if (!wave) return;
    const go = (): void => {
      wave.leads.delete(go);
      if (this.active) return;
      oper.brake = 'none';
      oper.show();
    };
    wave.leads.set(go, event);
    wave.plan();
  }
}
class Sync {
  readonly from: readonly [wave: Wave, event: number] | undefined;
  readonly acts = new Map<object, () => void>();
  ear: Ear | undefined;
  constructor(from?: readonly [Wave, number]) {
    this.from = from;
  }
  readonly go = (): void => {
    for (const act of this.acts.values()) act();
  };
  /** From now on this happens with each sync. */
  add(who: object, act: () => void): void {
    this.acts.set(who, act);
    if (!this.from) return;
    this.from[0].leads.set(this.go, this.from[1]);
    this.from[0].plan();
  }
}
const faultOf = (m: Machine, h: unknown): Fault => held(m, h, Fault, 'mcpwm_new_gpio_fault');
const syncOf = (m: Machine, h: unknown): Sync => held(m, h, Sync, 'mcpwm_new_gpio_sync_src');
const synced = new WeakMap<object, Sync>();
/** Whoever listened to another one before does not any more. */
function follow(m: Machine, who: object, source: unknown, act: () => void): void {
  synced.get(who)?.acts.delete(who);
  if (!source) return;
  const s = syncOf(m, source);
  synced.set(who, s);
  s.add(who, act);
}

export const STOPS: Functions = {
  'esp_err_t mcpwm_new_gpio_fault(const mcpwm_gpio_fault_config_t* config, mcpwm_fault_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    if (!config || !to) return refuse(m, TAG, 'mcpwm_new_gpio_fault(70)', 'invalid argument', WRONG);
    const [id, , pin, [active, , up, down]] = fields(config) as unknown as [number, number, number, number[]];
    if (!groupOf(m, id)) return noGroup(m, 'mcpwm_new_gpio_fault(71)', id);
    const f = new Fault(false);
    f.ear = listen(m, pin, [up!, down!], (level) => f.set(level === (active ? 1 : 0)));
    give(to, f);
    if (f.ear.level === (active ? 1 : 0)) f.set(true);
    return OK;
  },
  'esp_err_t mcpwm_new_soft_fault(const mcpwm_soft_fault_config_t* config, mcpwm_fault_handle_t* to)': (m: Machine, config: Ref, to: Ref) => (config && to ? (give(to, new Fault(true)), OK) : refuse(m, TAG, 'mcpwm_new_soft_fault(180)', 'invalid argument', WRONG)),
  'esp_err_t mcpwm_del_fault(mcpwm_fault_handle_t fault)': (m: Machine, h: unknown) => {
    const f = faultOf(m, h);
    f.ear?.drop();
    f.stops.clear();
    return OK;
  },
  'esp_err_t mcpwm_soft_fault_activate(mcpwm_fault_handle_t fault)': (m: Machine, h: unknown) => {
    const f = faultOf(m, h);
    if (!f.soft) return refuse(m, TAG, 'mcpwm_soft_fault_activate(221)', 'not a valid soft fault', WRONG);
    f.set(true);
    // It is a call, not a level that lasts.
    f.set(false);
    return OK;
  },
  'esp_err_t mcpwm_fault_register_event_callbacks(mcpwm_fault_handle_t fault, const mcpwm_fault_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'mcpwm_fault_register_event_callbacks(240)', 'invalid argument', WRONG);
    const f = faultOf(m, h);
    const [enters, leaves] = fields<unknown[]>(calls);
    [f.enters, f.leaves] = [caller(m, h, enters, context), caller(m, h, leaves, context)];
    return OK;
  },
  'esp_err_t mcpwm_operator_set_brake_on_fault(mcpwm_oper_handle_t oper, const mcpwm_brake_config_t* config)': (m: Machine, h: unknown, config: Ref) => {
    if (!h || !config) return refuse(m, TAG, 'mcpwm_operator_set_brake_on_fault(258)', 'invalid argument', WRONG);
    const [source, kind, [empty, full]] = fields<[unknown, number, number[]]>(config);
    faultOf(m, source).stops.set(held(m, h, Operator, 'mcpwm_new_operator'), { kind: kind ? 'stop' : 'cycle', free: !empty && full ? FULL : EMPTY });
    return OK;
  },
  'esp_err_t mcpwm_operator_recover_from_fault(mcpwm_oper_handle_t oper, mcpwm_fault_handle_t fault)': (m: Machine, h: unknown, from: unknown) => {
    const [oper, f] = [held(m, h, Operator, 'mcpwm_new_operator'), faultOf(m, from)];
    if (f.active) return refuse(m, TAG, 'mcpwm_operator_recover_from_fault(325)', 'recover fail, fault signal still active', STATE, 'Hata sinyali sürüyor: önce nedeni ortadan kalkmalı.', 'The fault signal is still there: its cause has to go first.');
    oper.brake = 'none';
    oper.show();
    return OK;
  },
  'esp_err_t mcpwm_operator_register_event_callbacks(mcpwm_oper_handle_t oper, const mcpwm_operator_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'mcpwm_operator_register_event_callbacks(215)', 'invalid argument', WRONG);
    const [cycle, stop] = fields<unknown[]>(calls).map((fn) => caller(m, h, fn, context));
    held(m, h, Operator, 'mcpwm_new_operator').braked = (kind) => (kind === 'cycle' ? cycle : stop)?.(0);
    return OK;
  },
  'esp_err_t mcpwm_new_timer_sync_src(mcpwm_timer_handle_t timer, const mcpwm_timer_sync_src_config_t* config, mcpwm_sync_handle_t* to)': (m: Machine, h: unknown, config: Ref, to: Ref) => {
    if (!h || !config || !to) return refuse(m, TAG, 'mcpwm_new_timer_sync_src(63)', 'invalid argument', WRONG);
    const wave = held(m, h, Wave, 'mcpwm_new_timer');
    give(to, new Sync([wave, fields(config)[0]!]));
    return OK;
  },
  'esp_err_t mcpwm_new_gpio_sync_src(const mcpwm_gpio_sync_src_config_t* config, mcpwm_sync_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    if (!config || !to) return refuse(m, TAG, 'mcpwm_new_gpio_sync_src(141)', 'invalid argument', WRONG);
    const [id, pin, [falls, , up, down]] = fields(config) as unknown as [number, number, number[]];
    if (!groupOf(m, id)) return noGroup(m, 'mcpwm_new_gpio_sync_src(142)', id);
    const s = new Sync();
    s.ear = listen(m, pin, [up!, down!], (level) => {
      if (level === (falls ? 0 : 1)) s.go();
    });
    give(to, s);
    return OK;
  },
  'esp_err_t mcpwm_new_soft_sync_src(const mcpwm_soft_sync_config_t* config, mcpwm_sync_handle_t* to)': (m: Machine, config: Ref, to: Ref) => (config && to ? (give(to, new Sync()), OK) : refuse(m, TAG, 'mcpwm_new_soft_sync_src(216)', 'invalid argument', WRONG)),
  'esp_err_t mcpwm_del_sync_src(mcpwm_sync_handle_t sync)': (m: Machine, h: unknown) => {
    const s = syncOf(m, h);
    s.ear?.drop();
    s.from?.[0].leads.delete(s.go);
    s.acts.clear();
    return OK;
  },
  'esp_err_t mcpwm_soft_sync_activate(mcpwm_sync_handle_t sync)': (m: Machine, h: unknown) => (syncOf(m, h).go(), OK),
  'esp_err_t mcpwm_timer_set_phase_on_sync(mcpwm_timer_handle_t timer, const mcpwm_timer_sync_phase_config_t* config)': (m: Machine, h: unknown, config: Ref) => {
    if (!h || !config) return refuse(m, TAG, 'mcpwm_timer_set_phase_on_sync(290)', 'invalid argument', WRONG);
    const wave = held(m, h, Wave, 'mcpwm_new_timer');
    const [source, count, way] = fields<[unknown, number, number]>(config);
    if ((wave.mode === DOWN) !== (way === DOWNWARD) && wave.mode !== 3) return refuse(m, TAG, 'mcpwm_timer_set_phase_on_sync(307)', 'invalid sync direction', WRONG, `.direction = MCPWM_TIMER_DIRECTION_${wave.mode === DOWN ? 'DOWN' : 'UP'} yaz: zamanlayıcı bu yöne sayıyor.`, `Write .direction = MCPWM_TIMER_DIRECTION_${wave.mode === DOWN ? 'DOWN' : 'UP'}: the timer counts that way.`);
    follow(m, wave, source, () => wave.jump(wave.at(count, way) ?? 0));
    return OK;
  },
  'esp_err_t mcpwm_capture_timer_set_phase_on_sync(mcpwm_cap_timer_handle_t timer, const mcpwm_capture_timer_sync_phase_config_t* config)': (m: Machine, h: unknown, config: Ref) => {
    const clock = held(m, h, Clock, 'mcpwm_new_capture_timer');
    const [source, count, way] = fields<[unknown, number, number]>(config);
    if (way !== UPWARD) return refuse(m, TAG, 'mcpwm_capture_timer_set_phase_on_sync(429)', 'invalid sync direction', WRONG);
    follow(m, clock, source, () => clock.set(count, m.time));
    return OK;
  },
};
