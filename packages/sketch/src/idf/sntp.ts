import { clock, hostOf } from '../libraries/net-base.ts';
import { clockLeft, clockNow, setClock, slewClock, timeServer } from '../libraries/net-time.ts';
import { background, forget } from '../libraries/tools-help.ts';
import type { Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { ticksOver } from '../tasks.ts';
import { fields, log, put, wake } from './kit.ts';
import { appOf, ERRORS } from './mode.ts';
import { stackOf } from './netif.ts';
import { till } from './online.ts';

/** esp_sntp.h and esp_netif_sntp.h: the board asks a server on the internet what time it is, and again every hour. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_TIMEOUT: LATE, ESP_ERR_NOT_FINISHED: SOON } = ERRORS;
const [RESET, COMPLETED, SLOWLY] = [0, 1, 2];
/** Seconds: the first question comes after a random while, CONFIG_LWIP_SNTP_MAXIMUM_STARTUP_DELAY, then until an answer, and until the next try after none. */
const [PATIENCE, ANSWER, AGAIN] = [5, 0.05, 15];
const EVERY = 3_600_000;

class Sntp {
  on = false;
  mode = 0;
  sync = 0;
  servers: unknown[] = [];
  status = RESET;
  every = EVERY;
  /** What hears of a new time. */
  run: unknown = 0;
  /** esp_netif_sntp: whether it has begun, and whether a new time has come that nobody waited for. Undefined: it was not asked to keep that in mind. */
  begun = false;
  fresh: boolean | undefined;
  /** Second of the next question, or of the answer. */
  due = Infinity;
  asked = false;
  tasked = false;
}
const all = new WeakMap<Machine, Sntp>();
const of = (m: Machine): Sntp => {
  let s = all.get(m);
  if (!s) all.set(m, (s = new Sntp()));
  return s;
};
const nameOf = (s: Sntp): string => {
  const at = s.servers.find((x) => x instanceof Ref) as Ref | undefined;
  return at ? String.fromCharCode(...(at.at.slice(at.i, at.at.indexOf(0, at.i)) as number[])) : '';
};

/** 1: the task that asks has to be made. */
function begin(m: Machine): number {
  const s = of(m);
  // What runs inside of the network software needs esp_netif_init().
  if (appOf(m) && !stackOf(m).ready) m.stop('Ağ yazılımı daha başlamadı. Önce ESP_ERROR_CHECK(esp_netif_init()); yaz. Gerçek kart da burada durur.', 'The network software has not started yet. Write ESP_ERROR_CHECK(esp_netif_init()); first. A real board stops here as well.');
  if (!s.on) Object.assign(s, { on: true, asked: false, due: clock(m) + m.world.chance() * PATIENCE });
  wake(m);
  const first = !s.tasked;
  s.tasked = true;
  return Number(first);
}
const stop = (m: Machine): number => ((of(m).on = false), (of(m).due = Infinity), 0);

/** Waits for the next time that comes in. */
function next(m: Machine, to: Ref): number {
  const s = of(m);
  const look = (): number | undefined => {
    while (s.on && clock(m) >= s.due) {
      const server = nameOf(s);
      if (!s.asked) {
        if (!server) m.world.note('sntp server', 'Saat sunucusunun adı yok. esp_sntp_setservername(0, "pool.ntp.org"); yaz.', 'There is no name of a time server. Write esp_sntp_setservername(0, "pool.ntp.org");');
        s.asked = !!server && timeServer(m, server);
        s.due = clock(m) + (s.asked ? ANSWER : AGAIN);
        continue;
      }
      s.asked = false;
      s.due = clock(m) + s.every / 1000;
      const time = m.world.net.time(hostOf(m), server, clock(m) - ANSWER);
      fields(to).splice(0, 2, Math.floor(time), Math.floor((time % 1) * 1e6));
      return 1;
    }
    return undefined;
  };
  const now = look();
  if (now !== undefined) return now;
  m.wait = {
    until: Infinity,
    test: look,
    get each() {
      return Math.max(1, Math.min(1e6, till(m, s.due)));
    },
  };
  return 0;
}

/** Sets the clock, at once or slowly. Gives the function that has to hear of it. */
function sync(m: Machine, tv: Ref): unknown {
  const s = of(m);
  const [sec, us] = fields(tv) as [number, number];
  const time = sec + us / 1e6;
  if (s.sync && slewClock(m, time - clockNow(m))) s.status = SLOWLY;
  else {
    setClock(m, time);
    s.status = COMPLETED;
  }
  if (s.fresh !== undefined) s.fresh = true;
  wake(m);
  return s.run;
}

/** A sketch asks with configTime(). Its function is called once the time is there. */
function notify(m: Machine, run: unknown): number {
  of(m).run = run;
  if (appOf(m) || !(run instanceof FnRef)) return 0;
  const place = background(m, () => {
    const time = clockNow(m);
    if (time < 1e9) return;
    forget(m, place);
    m.call(run, new Ref([[Math.floor(time), Math.floor((time % 1) * 1e6)]], 0));
  });
  return 0;
}
const status = (m: Machine): number => {
  const s = of(m);
  if (s.status === SLOWLY && clockLeft(m)) return SLOWLY;
  const was = s.status;
  s.status = RESET;
  return was && COMPLETED;
};
const interval = (m: Machine, ms: number): number => ((of(m).every = Math.max(15_000, ms)), 0);
/** Names that are only another way to write the same. */
const both = (rest: string, run: (m: Machine, ...values: never[]) => unknown, ...names: string[]): Record<string, (m: Machine, ...values: never[]) => unknown> => Object.fromEntries(names.map((name) => [rest.replace('*name*', name), run]));
export const SNTP: Library = {
  functions: {
    'bool __sntp_begin()': begin,
    'int __sntp_next(timeval* to)': next,
    'sntp_sync_time_cb_t __sntp_sync(timeval* tv)': sync,
    ...both('void *name*()', stop, 'esp_sntp_stop', 'sntp_stop'),
    ...both('bool *name*()', (m: Machine) => Number(of(m).on), 'esp_sntp_enabled', 'sntp_enabled'),
    ...both('bool *name*()', (m: Machine) => (of(m).on ? (stop(m), begin(m), 1) : 0), 'sntp_restart', 'esp_sntp_restart'),
    ...both('void *name*(int mode)', (m: Machine, mode: number) => void (of(m).mode = mode), 'esp_sntp_setoperatingmode', 'sntp_setoperatingmode'),
    ...both('int *name*()', (m: Machine) => of(m).mode, 'esp_sntp_getoperatingmode', 'sntp_getoperatingmode'),
    ...both('void *name*(uint8_t which, const char* name)', (m: Machine, which: number, name: unknown) => void (of(m).servers[which] = name), 'esp_sntp_setservername', 'sntp_setservername'),
    ...both('const char* *name*(uint8_t which)', (m: Machine, which: number) => of(m).servers[which] ?? 0, 'esp_sntp_getservername', 'sntp_getservername'),
    ...both('void *name*(const char* address, uint8_t which)', (m: Machine, address: unknown, which: number) => void (of(m).servers[which] = address), '__sntp_address'),
    ...both('uint8_t *name*(uint8_t which)', (m: Machine, which: number) => (of(m).servers[which] && of(m).status === COMPLETED ? 1 : 0), 'esp_sntp_getreachability', 'sntp_getreachability'),
    ...both('void *name*(bool on)', () => undefined, 'esp_sntp_servermode_dhcp', 'sntp_servermode_dhcp'),
    ...both('void *name*(sntp_sync_time_cb_t run)', notify, 'sntp_set_time_sync_notification_cb', 'esp_sntp_set_time_sync_notification_cb'),
    ...both('void *name*(sntp_sync_mode_t mode)', (m: Machine, mode: number) => void (of(m).sync = mode), 'sntp_set_sync_mode', 'esp_sntp_set_sync_mode'),
    ...both('sntp_sync_mode_t *name*()', (m: Machine) => of(m).sync, 'sntp_get_sync_mode', 'esp_sntp_get_sync_mode'),
    ...both('sntp_sync_status_t *name*()', status, 'sntp_get_sync_status', 'esp_sntp_get_sync_status'),
    ...both('void *name*(sntp_sync_status_t status)', (m: Machine, s: number) => void (of(m).status = s), 'sntp_set_sync_status', 'esp_sntp_set_sync_status'),
    ...both('void *name*(uint32_t ms)', interval, 'sntp_set_sync_interval', 'esp_sntp_set_sync_interval'),
    ...both('uint32_t *name*()', (m: Machine) => of(m).every, 'sntp_get_sync_interval', 'esp_sntp_get_sync_interval'),
  },
  constants: { SNTP_SYNC_MODE_IMMED: 0, SNTP_SYNC_MODE_SMOOTH: 1, SNTP_SYNC_STATUS_RESET: RESET, SNTP_SYNC_STATUS_COMPLETED: COMPLETED, SNTP_SYNC_STATUS_IN_PROGRESS: SLOWLY, ESP_SNTP_OPMODE_POLL: 0, ESP_SNTP_OPMODE_LISTENONLY: 1, SNTP_OPMODE_POLL: 0, SNTP_OPMODE_LISTENONLY: 1 },
  code: `typedef int sntp_sync_mode_t;
typedef int sntp_sync_status_t;
typedef int esp_sntp_operatingmode_t;
typedef void (*sntp_sync_time_cb_t)(struct timeval *tv);
void sntp_sync_time(struct timeval *tv) {
  sntp_sync_time_cb_t run = __sntp_sync(tv);
  if (run != NULL) run(tv);
}
void __sntp_run(void *pv) {
  struct timeval tv;
  while (__sntp_next(&tv)) sntp_sync_time(&tv);
}
void esp_sntp_init() { if (__sntp_begin()) xTaskCreate(__sntp_run, "tiT", 3072, NULL, 18, NULL); }
void sntp_init() { esp_sntp_init(); }
void esp_sntp_setserver(uint8_t which, const ip_addr_t *address) { __sntp_address(ipaddr_ntoa(address), which); }
const ip_addr_t *esp_sntp_getserver(uint8_t which) {
  static ip_addr_t address;
  ipaddr_aton(esp_sntp_getservername(which) == NULL ? "0.0.0.0" : esp_sntp_getservername(which), &address);
  return &address;
}
const ip_addr_t *sntp_getserver(uint8_t which) { return esp_sntp_getserver(which); }`,
  needs: ['time.h', 'lwip/ip_addr.h'],
};

const TAG = 'esp_netif_sntp';
function setUp(m: Machine, config: Ref): number {
  const s = of(m);
  const [smooth, dhcp, waits, , run, , , , count, servers, most] = fields(config) as [number, number, number, number, unknown, number, number, number, number, unknown[], number];
  if (s.begun) return log(m, 1, TAG, 'esp_netif_sntp_init(94): esp_netif_sntp already initialized'), STATE;
  const fails = (line: number, text: string): number => {
    log(m, 1, TAG, `sntp_init_api(${line}): ${text}`);
    log(m, 1, TAG, 'esp_netif_sntp_init(119): Failed initialize SNTP service');
    return WRONG;
  };
  if (count > (most || 1)) {
    m.world.note('sntp most', `Burada ${most || 1} saat sunucusu için yer var, program ${count} tane yazıyor. sdkconfig.defaults dosyasına CONFIG_LWIP_SNTP_MAX_SERVERS=${count} yaz.`, `There is room for ${most || 1} time server here, and the program names ${count}. Write CONFIG_LWIP_SNTP_MAX_SERVERS=${count} into the file sdkconfig.defaults.`);
    return fails(48, 'Tried to configure more servers than enabled in lwip. Please update CONFIG_SNTP_MAX_SERVERS');
  }
  if (dhcp && !appOf(m)?.set['CONFIG_LWIP_DHCP_GET_NTP_SRV']) {
    m.world.note('sntp dhcp', 'Modem burada saat sunucusu adı vermez. .server_from_dhcp satırını sil ve sunucunun adını kendin yaz.', 'The router does not name a time server here. Take .server_from_dhcp out and write the name of the server yourself.');
    return fails(61, 'Tried to configure SNTP server from DHCP, while disabled. Please enable CONFIG_LWIP_DHCP_GET_NTP_SRV');
  }
  Object.assign(s, { begun: true, fresh: waits ? false : undefined, run, sync: Number(!!smooth), servers: servers.slice(0, count) });
  return OK;
}
export const NETIF_SNTP: Library = {
  functions: {
    'esp_err_t __netif_sntp(const esp_sntp_config_t* config)': setUp,
    'void esp_netif_sntp_deinit()': (m: Machine) => {
      const s = of(m);
      if (!s.begun) return;
      stop(m);
      Object.assign(s, { begun: false, fresh: undefined, run: 0 });
      wake(m);
    },
    'esp_err_t esp_netif_sntp_sync_wait(TickType_t ticks)': (m: Machine, ticks: number) => {
      const s = of(m);
      if (s.fresh === undefined) return STATE;
      const look = (): number | undefined => {
        if (!s.fresh) return undefined;
        s.fresh = false;
        return s.sync && status(m) === SLOWLY ? SOON : OK;
      };
      const now = look() ?? (ticks ? undefined : LATE);
      if (now !== undefined) return now;
      m.wait = { until: ticksOver(m, ticks), late: LATE, test: look };
      return 0;
    },
    'esp_err_t esp_netif_sntp_reachability(unsigned int which, unsigned int* to)': (m: Machine, which: number, to: unknown) => {
      if (!(to instanceof Ref)) return WRONG;
      if (!of(m).begun || !of(m).on) return STATE;
      put(to, of(m).servers[which] && clockNow(m) > 1e9 ? 1 : 0);
      return OK;
    },
  },
  code: `typedef void (*esp_sntp_time_cb_t)(struct timeval *tv);
struct esp_sntp_config_t { bool smooth_sync; bool server_from_dhcp; bool wait_for_sync; bool start; esp_sntp_time_cb_t sync_cb; bool renew_servers_after_new_IP; ip_event_t ip_event_to_renew; size_t index_of_first_server; size_t num_of_servers; const char *servers[16]; int __most; };
esp_err_t esp_netif_sntp_start() { esp_sntp_stop(); esp_sntp_init(); return ESP_OK; }
esp_err_t esp_netif_sntp_init(const esp_sntp_config_t *config) {
  esp_err_t e = __netif_sntp(config);
  if (e == ESP_OK && config->start) esp_sntp_init();
  return e;
}`,
  needs: ['esp_sntp.h', 'esp_netif.h', 'esp_err.h'],
};
