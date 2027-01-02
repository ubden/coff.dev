import { mode } from '../core.ts';
import type { Functions } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { Ear, Watch } from './beats.ts';
import { ERRORS, fields, held, isChip, log, refuse } from './help.ts';
import { divide, give, groupOf, noGroup, TAG } from './mcpwm-group.ts';
import { driverOf } from './old.ts';

/** The clock of MCPWM that notes the moment of an edge, with up to three pins. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING } = ERRORS;

export class Clock {
  readonly hertz: number;
  readonly group: number;
  enabled = false;
  running = false;
  pins: Catch[] = [];
  private from = 0;
  private count = 0;
  constructor(group: number, hertz: number) {
    [this.group, this.hertz] = [group, hertz];
  }
  /** It counts with 32 bits. */
  read(time: number): number {
    return (this.count + (this.running ? Math.floor(((time - this.from) * this.hertz) / 1e6 + 1e-4) : 0)) % 2 ** 32;
  }
  run(on: boolean, time: number): void {
    this.set(this.read(time), time);
    this.running = on;
  }
  set(count: number, time: number): void {
    [this.count, this.from] = [count, time];
  }
}
export class Catch {
  private readonly m: Machine;
  readonly clock: Clock;
  readonly pin: number;
  /** Every how many pulses it tells. */
  private readonly every: number;
  /** Rising edges, falling edges, and whether they are turned round. */
  private readonly wants: readonly [up: boolean, down: boolean, flip: number];
  private readonly watch: Watch;
  private ear: Ear | undefined;
  private seen = 0;
  calls: ((count: number, edge: number) => void) | undefined;
  constructor(m: Machine, clock: Clock, pin: number, every: number, wants: readonly [boolean, boolean, number]) {
    [this.m, this.clock, this.pin, this.every, this.wants, this.watch] = [m, clock, pin, every, wants, new Watch(m)];
  }
  get enabled(): boolean {
    return !!this.ear;
  }
  enable(on: boolean): void {
    this.ear?.drop();
    const [up, down, flip] = this.wants;
    this.ear = !on
      ? undefined
      : new Ear(this.m, this.pin, (level, time) => {
          const rises = (level ^ flip) === 1;
          if (!this.clock.running || !(rises ? up : down)) return;
          // A prescaler counts the pulses before anything else sees them.
          if (this.every > 1 && (!rises || ++this.seen % this.every)) return;
          this.calls?.(this.clock.read(time), rises ? 0 : 1);
        });
    this.watch.set(on);
  }
}
const clockAt = (m: Machine, h: unknown): Clock => held(m, h, Clock, 'mcpwm_new_capture_timer');
const catchOf = (m: Machine, h: unknown): Catch => held(m, h, Catch, 'mcpwm_new_capture_channel');

export const CAPTURE: Functions = {
  'esp_err_t mcpwm_new_capture_timer(const mcpwm_capture_timer_config_t* config, mcpwm_cap_timer_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    driverOf(m, 'mcpwm', false);
    if (!config || !to) return refuse(m, TAG, 'mcpwm_new_capture_timer(71)', 'invalid argument', WRONG);
    const [id, source, hertz] = fields(config) as [number, number, number];
    const g = groupOf(m, id);
    if (!g) return noGroup(m, 'mcpwm_new_capture_timer(72)', id);
    if (g.catches) {
      log(m, 1, TAG, `mcpwm_cap_timer_register_to_group(37): no free cap timer in group (${id})`);
      return refuse(m, TAG, 'mcpwm_new_capture_timer(82)', 'register timer failed', MISSING, 'Her grupta yalnız bir yakalama zamanlayıcısı var. Üç pin aynı zamanlayıcıyı kullanabilir.', 'Each group has only one capture timer. Three pins can share it.');
    }
    // On the first chips it has a clock of its own, which cannot be divided.
    const own = isChip(m, 'esp32', 'esp32s3');
    const pace = own ? 80e6 : divide(m, g, source, hertz || (isChip(m, 'esp32h2') ? 48e6 : 80e6), 1, 'mcpwm_new_capture_timer(97)');
    if (!pace) return STATE;
    if (own && hertz && hertz !== pace) log(m, 2, TAG, `cap_timer resolution is not adjustable in current target, still ${pace}Hz`);
    else if (hertz && hertz !== pace) log(m, 2, TAG, `adjust cap_timer resolution to ${pace}Hz`);
    give(to, (g.catches = new Clock(id, pace)));
    return OK;
  },
  'esp_err_t mcpwm_del_capture_timer(mcpwm_cap_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const c = clockAt(m, h);
    if (c.enabled) return refuse(m, TAG, 'mcpwm_del_capture_timer(144)', 'timer not in init state', STATE);
    if (c.pins.length) return refuse(m, TAG, 'mcpwm_del_capture_timer(146)', 'cap channel still in working', STATE);
    groupOf(m, c.group)!.catches = undefined;
    return OK;
  },
  'esp_err_t mcpwm_capture_timer_enable(mcpwm_cap_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const c = clockAt(m, h);
    if (c.enabled) return refuse(m, TAG, 'mcpwm_capture_timer_enable(159)', 'timer not in init state', STATE);
    c.enabled = true;
    return OK;
  },
  'esp_err_t mcpwm_capture_timer_disable(mcpwm_cap_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const c = clockAt(m, h);
    if (!c.enabled) return refuse(m, TAG, 'mcpwm_capture_timer_disable(170)', 'timer not in enable state', STATE);
    c.enabled = false;
    return OK;
  },
  'esp_err_t mcpwm_capture_timer_start(mcpwm_cap_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const c = clockAt(m, h);
    if (!c.enabled) return refuse(m, TAG, 'mcpwm_capture_timer_start(181)', 'timer not enabled yet', STATE, 'Önce mcpwm_capture_timer_enable(…) yaz.', 'Write mcpwm_capture_timer_enable(…) first.');
    c.run(true, m.time);
    return OK;
  },
  'esp_err_t mcpwm_capture_timer_stop(mcpwm_cap_timer_handle_t timer)': (m: Machine, h: unknown) => {
    const c = clockAt(m, h);
    if (!c.enabled) return refuse(m, TAG, 'mcpwm_capture_timer_stop(194)', 'timer not enabled yet', STATE);
    c.run(false, m.time);
    return OK;
  },
  'esp_err_t mcpwm_capture_timer_get_resolution(mcpwm_cap_timer_handle_t timer, uint32_t* to)': (m: Machine, h: unknown, to: unknown) => {
    if (!(to instanceof Ref)) return refuse(m, TAG, 'mcpwm_capture_timer_get_resolution(206)', 'invalid argument', WRONG);
    to.at[to.i] = clockAt(m, h).hertz;
    return OK;
  },
  'esp_err_t mcpwm_new_capture_channel(mcpwm_cap_timer_handle_t timer, const mcpwm_capture_channel_config_t* config, mcpwm_cap_channel_handle_t* to)': (m: Machine, h: unknown, config: Ref, to: Ref) => {
    if (!h || !config || !to) return refuse(m, TAG, 'mcpwm_new_capture_channel(256)', 'invalid argument', WRONG);
    const c = clockAt(m, h);
    const [pin, , every, flags] = fields(config) as unknown as [number, number, number, number[]];
    if (!every || every > 256) return refuse(m, TAG, 'mcpwm_new_capture_channel(257)', 'invalid prescale', WRONG, '.prescale = 1 yaz: her kenar sayılsın.', 'Write .prescale = 1, so that every edge counts.');
    if (c.pins.length > 2) {
      log(m, 1, TAG, `mcpwm_capture_channel_register_to_timer(223): no free channel in the timer (${c.group})`);
      return refuse(m, TAG, 'mcpwm_new_capture_channel(268)', 'register channel failed', MISSING);
    }
    const [up, down, high, low, flip] = flags;
    if (pin >= 0) mode(m, pin, high ? 'up' : low ? 'down' : 'in');
    const one = new Catch(m, c, pin, every, [!!up, !!down, flip ? 1 : 0]);
    c.pins.push(one);
    give(to, one);
    return OK;
  },
  'esp_err_t mcpwm_del_capture_channel(mcpwm_cap_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = catchOf(m, h);
    if (c.enabled) return refuse(m, TAG, 'mcpwm_del_capture_channel(319)', 'channel not in init state', STATE);
    c.clock.pins = c.clock.pins.filter((p) => p !== c);
    return OK;
  },
  'esp_err_t mcpwm_capture_channel_enable(mcpwm_cap_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = catchOf(m, h);
    if (c.enabled) return refuse(m, TAG, 'mcpwm_capture_channel_enable(344)', 'channel not in init state', STATE);
    c.enable(true);
    return OK;
  },
  'esp_err_t mcpwm_capture_channel_disable(mcpwm_cap_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = catchOf(m, h);
    if (!c.enabled) return refuse(m, TAG, 'mcpwm_capture_channel_disable(361)', 'channel not in enable state', STATE);
    c.enable(false);
    return OK;
  },
  'esp_err_t mcpwm_capture_channel_register_event_callbacks(mcpwm_cap_channel_handle_t channel, const mcpwm_capture_event_callbacks_t* calls, void* context)': (m: Machine, h: unknown, calls: Ref, context: unknown) => {
    if (!h || !calls) return refuse(m, TAG, 'mcpwm_capture_channel_register_event_callbacks(378)', 'invalid argument', WRONG);
    const c = catchOf(m, h);
    if (c.enabled) return refuse(m, TAG, 'mcpwm_capture_channel_register_event_callbacks(395)', 'channel not in init state', STATE, 'Bu satır mcpwm_capture_channel_enable(…) satırından önce gelmeli.', 'This line has to come before mcpwm_capture_channel_enable(…).');
    c.calls = caller(m, h, fields<unknown[]>(calls)[0], context);
    return OK;
  },
  'esp_err_t mcpwm_capture_channel_trigger_soft_catch(mcpwm_cap_channel_handle_t channel)': (m: Machine, h: unknown) => {
    const c = catchOf(m, h);
    if (!c.enabled) return refuse(m, TAG, 'mcpwm_capture_channel_trigger_soft_catch(416)', 'channel not enabled yet', STATE);
    c.calls?.(c.clock.read(m.time), 1);
    return OK;
  },
};

/** A function of the program for an event: it gets its handle, a struct with these numbers and what the program gave along. */
export function caller(m: Machine, self: unknown, fn: unknown, context: unknown): ((...data: number[]) => void) | undefined {
  return fn instanceof FnRef ? (...data) => m.serve(fn, [self, new Ref([[...data]], 0), context], () => undefined) : undefined;
}
