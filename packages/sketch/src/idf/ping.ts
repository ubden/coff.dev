import { clock, hostOf, Ip } from '../libraries/net-base.ts';
import { answers, pingOut } from '../libraries/net-wifi.ts';
import { bytesInto } from '../libraries/radio-bytes.ts';
import type { Library } from '../library.ts';
import { copy, Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { fields, handleOf, log, put, thingOf, wake } from './kit.ts';
import { ERRORS } from './mode.ts';
import { online, till } from './online.ts';

/** ping/ping_sock.h: a task asks somebody for a sign of life, again and again. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_SIZE: SIZE } = ERRORS;
const TAG = 'ping_sock';
const [GONE, SUCCESS, TIMEOUT, END] = [0, 1, 2, 3];
/** What ESP_PING_PROF_… names, with the bytes that each of them takes. */
const PROFILE = { SEQNO: 2, TOS: 1, TTL: 1, REQUEST: 4, REPLY: 4, IPADDR: 24, SIZE: 4, TIMEGAP: 4, DURATION: 4 };

class Ping {
  readonly ip: string;
  readonly address: unknown;
  readonly count: number;
  readonly every: number;
  readonly patience: number;
  readonly size: number;
  readonly calls: unknown[];
  readonly arg: unknown;
  there = true;
  /** It was told to begin, and it may go on. */
  asked = false;
  goes = false;
  seq = 0;
  sent = 0;
  came = 0;
  took = 0;
  all = 0;
  ttl = 0;
  work: Generator<number | undefined, never> | undefined;
  /** Second at which it is worth to look again. */
  next = Infinity;
  constructor(config: unknown[], calls: unknown[]) {
    const [count, every, patience, size, , , address] = config as [number, number, number, number, number, number, unknown];
    const [arg, ...rest] = calls;
    [this.count, this.every, this.patience, this.size, this.arg, this.calls] = [count, every / 1000, patience / 1000, size, arg ?? 0, rest];
    this.address = copy(address);
    this.ip = Ip.from(((address as unknown[][])[0]![1] as number[])[0]!).toText();
  }
  /** What happens, one after the other. `undefined`: nothing to tell yet. */
  *life(m: Machine): Generator<number | undefined, never> {
    for (;;) {
      while (!this.asked) yield undefined;
      this.asked = false;
      this.seq = this.sent = this.came = this.all = 0;
      let turn = clock(m);
      while (this.goes && (!this.count || this.seq < this.count)) {
        this.seq++;
        this.sent++;
        const ms = this.reach(m);
        const start = clock(m);
        this.next = start + (ms === undefined ? this.patience : ms / 1000);
        while (clock(m) < this.next) yield undefined;
        this.took = Math.round((clock(m) - start) * 1000);
        this.all += this.took;
        if (ms !== undefined) {
          this.came++;
          this.ttl = 64;
        }
        yield ms === undefined ? TIMEOUT : SUCCESS;
        turn += this.every;
        this.next = turn;
        while (clock(m) < this.next) yield undefined;
      }
      this.next = Infinity;
      yield END;
    }
  }
  /** Milliseconds until the answer. */
  private reach(m: Machine): number | undefined {
    if (!online(m)) return undefined;
    const host = hostOf(m);
    const { net } = m.world;
    if (answers(m, this.ip)) return 4 + Math.round(6 * m.world.chance());
    if (net.outside(host, this.ip)) pingOut(m, this.ip);
    return undefined;
  }
}
const pingOf = (h: unknown): Ping | undefined => thingOf(h, Ping);
const none = (m: Machine, where: string): number => (log(m, 1, TAG, `${where}: ping handle can't be null`), WRONG);

export const PING: Library = {
  functions: {
    'esp_err_t __ping_new(const esp_ping_config_t* config, const esp_ping_callbacks_t* calls, esp_ping_handle_t* to)': (m: Machine, config: unknown, calls: unknown, to: unknown) => {
      if (!(config instanceof Ref)) return log(m, 1, TAG, "esp_ping_new_session(218): ping config can't be null"), WRONG;
      if (!(to instanceof Ref)) return none(m, 'esp_ping_new_session(219)');
      const p = new Ping(fields(config), calls instanceof Ref ? [...fields(calls)] : []);
      p.work = p.life(m);
      put(to, handleOf(p));
      return OK;
    },
    'int __ping_next(esp_ping_handle_t ping, __ping_call_t* to)': (m: Machine, h: unknown, to: Ref) => {
      const p = pingOf(h);
      const look = (): number | undefined => {
        if (!p?.there) return GONE;
        const what = p.work!.next().value as number | undefined;
        if (what !== undefined) fields(to).splice(0, 2, p.calls[what - 1] ?? 0, p.arg);
        return what;
      };
      const now = look();
      if (now !== undefined) return now;
      m.wait = {
        until: Infinity,
        test: look,
        get each() {
          return Math.max(1, Math.min(1e6, till(m, p!.next)));
        },
      };
      return 0;
    },
    'esp_err_t esp_ping_start(esp_ping_handle_t ping)': (m: Machine, h: unknown) => {
      const p = pingOf(h);
      if (!p) return none(m, 'esp_ping_start(367)');
      p.asked = p.goes = true;
      wake(m);
      return OK;
    },
    'esp_err_t esp_ping_stop(esp_ping_handle_t ping)': (m: Machine, h: unknown) => {
      const p = pingOf(h);
      if (!p) return none(m, 'esp_ping_stop(380)');
      p.goes = false;
      return OK;
    },
    'esp_err_t esp_ping_delete_session(esp_ping_handle_t ping)': (m: Machine, h: unknown) => {
      const p = pingOf(h);
      if (!p) return none(m, 'esp_ping_delete_session(355)');
      p.there = false;
      wake(m);
      return OK;
    },
    'esp_err_t esp_ping_get_profile(esp_ping_handle_t ping, int which, any to, uint32_t size)': (m: Machine, h: unknown, which: number, to: unknown, t: Type, size: number) => {
      const p = pingOf(h);
      if (!p) return none(m, 'esp_ping_get_profile(393)');
      if (!(to instanceof Ref)) return log(m, 1, TAG, "esp_ping_get_profile(394): profile data can't be null"), WRONG;
      const needs = Object.values(PROFILE)[which];
      if (needs === undefined) return log(m, 1, TAG, `esp_ping_get_profile(433): unknown profile: ${which}`), WRONG;
      if (size < needs) return log(m, 1, TAG, `esp_ping_get_profile(436): unmatched data size for profile ${which}`), SIZE;
      if (which === 5) {
        to.at[to.i] = copy(p.address);
        return OK;
      }
      const value = [p.seq, 0, p.ttl, p.sent, p.came, 0, p.size, p.took, p.all][which]!;
      bytesInto(m, to, t, Array.from({ length: needs }, (_, i) => (value >>> (8 * i)) & 255));
      return OK;
    },
  },
  constants: { ...Object.fromEntries(Object.keys(PROFILE).map((name, i) => [`ESP_PING_PROF_${name}`, i])), ESP_PING_COUNT_INFINITE: 0 },
  code: `typedef void *esp_ping_handle_t;
typedef int esp_ping_profile_t;
struct esp_ping_callbacks_t { void *cb_args; void (*on_ping_success)(esp_ping_handle_t hdl, void *args); void (*on_ping_timeout)(esp_ping_handle_t hdl, void *args); void (*on_ping_end)(esp_ping_handle_t hdl, void *args); };
struct esp_ping_config_t { uint32_t count; uint32_t interval_ms; uint32_t timeout_ms; uint32_t data_size; int tos; int ttl; ip_addr_t target_addr; uint32_t task_stack_size; uint32_t task_prio; uint32_t interface; };
struct __ping_call_t { void (*run)(esp_ping_handle_t hdl, void *args); void *arg; };
void __ping_run(void *ping) {
  __ping_call_t c;
  while (__ping_next(ping, &c)) if (c.run != NULL) c.run(ping, c.arg);
  vTaskDelete(NULL);
}
esp_err_t esp_ping_new_session(const esp_ping_config_t *config, const esp_ping_callbacks_t *cbs, esp_ping_handle_t *out) {
  esp_err_t e = __ping_new(config, cbs, out);
  if (e == ESP_OK) xTaskCreate(__ping_run, "ping", config->task_stack_size, *out, config->task_prio, NULL);
  return e;
}`,
  needs: ['esp_err.h', 'lwip/ip_addr.h'],
};
