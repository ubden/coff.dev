import { clock, explain, hostOf, noInternet } from '../libraries/net-base.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import type { Lock } from '../net.ts';
import { ONE_WAY, type Socket } from '../net-way.ts';
import { take, openOf, type Open } from './descriptors.ts';
import { refusing, whyNumber, whyWords } from './errno.ts';
import { fields, log, put, wake } from './kit.ts';
import { ERRORS } from './mode.ts';
import { lookUp, online } from './online.ts';
import { ASKS, FIRST, MOST } from './sockets.ts';

/** esp_tls.h and the part below it: a connection to a server by its name, for the clients of HTTP and MQTT. */

/** What went wrong last: the error, the one of the lock, and the number of errno. */
export type Fault = [error: number, code: number, flags: number, number: number];
export interface Call {
  /** Second at which it is known how it went. */
  at: number;
  line?: Socket;
  /** The lines that tell of a failure, and what it was. */
  tells?: () => void;
  fault?: Fault;
  /** The number of the socket, which has to be given back. */
  socket?: number;
  /** Nobody was there: when the chip asks once more, and how. */
  again?: { at: number; dial: () => Socket | 'lost' | 'refused' };
}
/** Second of the next thing that can happen to a call. */
export const due = (call: Call): number => Math.min(call.at, call.again?.at ?? Infinity);
/** It is known how the call went. Until then the chip asks again and again: the other board may join a little later. */
export function settled(m: Machine, call: Call): boolean {
  for (let { again } = call; again && again.at <= clock(m) && again.at < call.at; again = call.again) {
    const found = again.dial();
    if (found === 'lost') again.at += ASKS;
    else {
      delete call.again;
      const socket = plug(m) ?? FIRST;
      Object.assign(call, { socket }, typeof found === 'string' ? turnedDown(m, socket, false, 2 * ONE_WAY) : { at: found.since, line: found });
      if (typeof found === 'string') hangUp(m, call);
      else found.heard = () => wake(m);
    }
  }
  return clock(m) >= call.at;
}
const { ESP_ERR_ESP_TLS_CANNOT_RESOLVE_HOSTNAME: NAMELESS, ESP_ERR_ESP_TLS_FAILED_CONNECT_TO_HOST: FAILED, ESP_ERR_ESP_TLS_CONNECTION_TIMEOUT: LATE, ESP_ERR_ESP_TLS_CANNOT_CREATE_SOCKET: FULL, ESP_ERR_MBEDTLS_SSL_SETUP_FAILED: LOCKLESS, ESP_ERR_MBEDTLS_SSL_HANDSHAKE_FAILED: BROKEN } = ERRORS;

/** It only keeps the number: nobody reads from such a socket by hand. */
const HELD: Open = { read: (m) => refusing(m)('EBADF'), write: (m) => refusing(m)('EBADF'), close: () => 0 };
export const hangUp = (m: Machine, call: Call): void => {
  call.line?.close(Math.max(clock(m), call.at));
  if (call.socket !== undefined) openOf(m).delete(call.socket);
};

/** Takes one of the numbers that sockets have. Undefined: all of them are taken, and a note says so. */
export function plug(m: Machine): number | undefined {
  const socket = take(m, FIRST, MOST, HELD);
  if (socket === undefined) m.world.note('too many sockets', `Aynı anda en çok ${MOST} soket açık olabilir. İşi biten istemciyi kapat, örneğin esp_http_client_cleanup(client); ile.`, `There is room for ${MOST} open sockets. Close the clients that are done, for example with esp_http_client_cleanup(client);`);
  return socket;
}
/** A call that came to nothing at this second. After its own lines come the same ones for all. */
export const fails = (m: Machine, secure: boolean, at: number, [error, number]: readonly [error: number, number: number], ...lines: [tag: string, text: string][]): Call => ({
  at,
  fault: [error, 0, 0, number],
  tells: () => {
    for (const [tag, text] of lines) log(m, 1, tag, text);
    if (secure) log(m, 1, 'esp-tls', 'Failed to open new connection');
    log(m, 1, 'transport_base', secure ? 'Failed to open a new connection' : `Failed to open a new connection: ${error}`);
  },
});
export const nameless = (m: Machine, name: string, secure: boolean, seconds: number): Call => fails(m, secure, clock(m) + seconds, [NAMELESS, whyNumber('EHOSTUNREACH')], ['esp-tls', `couldn't get hostname for :${name}: getaddrinfo() returns 202, addrinfo=0x0`]);
export const silent = (m: Machine, socket: number, secure: boolean, seconds: number): Call => fails(m, secure, clock(m) + seconds, [LATE, whyNumber('EINPROGRESS')], ['esp-tls', `[sock=${socket}] select() timeout`]);
export const turnedDown = (m: Machine, socket: number, secure: boolean, seconds: number): Call => fails(m, secure, clock(m) + seconds, [FAILED, whyNumber('ECONNRESET')], ['esp-tls', `[sock=${socket}] delayed connect error: ${whyWords(whyNumber('ECONNRESET'))}`]);
/** The program does not say how the board can know the server. `bundle`, `own`: the settings for that. */
export function lockless(m: Machine, name: string, bundle: string, own: string): Call {
  m.world.note('no trust', `Kart ${name} sunucusuna güvenip güvenmeyeceğini bilmiyor, bu yüzden bağlanmadı. Ayara ${bundle} = esp_crt_bundle_attach ekle ya da sunucunun kök sertifikasını ${own} ile ver. Gerçek kart da aynısını ister.`, `The board does not know whether it can trust the server ${name}, so it did not connect. Add ${bundle} = esp_crt_bundle_attach to the settings, or give it the root certificate of the server with ${own}. A real board wants the same.`);
  return fails(m, true, clock(m) + 2 * ONE_WAY, [LOCKLESS, 0], ['esp-tls-mbedtls', 'No server verification option set in esp_tls_cfg_t structure. Check esp_tls API reference'], ['esp-tls-mbedtls', `Failed to set client configurations, returned [0x${LOCKLESS.toString(16).toUpperCase()}] (ESP_ERR_MBEDTLS_SSL_SETUP_FAILED)`], ['esp-tls', 'create_ssl_handle failed']);
}

/** Calls a server. `secure`: how it makes sure who the server is, 'none' when the program says nothing about that. */
export function dial(m: Machine, name: string, port: number, secure: Lock | undefined, patience: number): Call {
  const { net } = m.world;
  const [host, now, safe] = [hostOf(m), clock(m), secure !== undefined];
  const isOnline = online(m);
  const ip = isOnline || /^[\d.]+$/.test(name) ? lookUp(m, name) : undefined;
  if (ip === undefined) {
    if (isOnline && /\.local$/i.test(name)) m.world.note(`name ${name}`, `"${name}" adında bir kart bu ağda yok. O kartın programında bu ad verilmiş mi, ikisi de aynı ağda mı?`, `No board in this network is called "${name}". Does its program set this name, and are both in the same network?`);
    else if (isOnline) noInternet(m, name);
    return nameless(m, name, safe, isOnline ? 0.03 : 0);
  }
  const socket = plug(m);
  if (socket === undefined) return fails(m, safe, now, [FULL, whyNumber('ENFILE')], ['esp-tls', 'Failed to create socket (family 2 socktype 1 protocol 0)']);
  const drops = (call: Call): Call => (openOf(m).delete(socket), call);
  if (!isOnline) return drops(fails(m, safe, now, [FAILED, whyNumber('EHOSTUNREACH')], ['esp-tls', `[sock=${socket}] connect() error: ${whyWords(whyNumber('EHOSTUNREACH'))}`]));
  if (net.beyond(host, ip)) {
    noInternet(m, name);
    return drops(silent(m, socket, safe, patience));
  }
  if (secure?.trust === 'none') return drops(lockless(m, name, '.crt_bundle_attach', '.cert_pem'));
  if (secure && !net.outside(host, ip)) {
    m.world.note('desk lock', 'Masadaki kartlar ve modem https konuşmaz, yalnız http konuşur. Adresi http:// ile yaz.', 'The boards and the router on the desk do not talk https, only http. Write the address with http://.');
    return drops(fails(m, safe, now + 4 * ONE_WAY, [BROKEN, 0], ['esp-tls-mbedtls', 'mbedtls_ssl_handshake returned -0x7200']));
  }
  const line = net.connect(host, ip, port, now, secure);
  if (line === 'lost') {
    const again = (): Socket | 'lost' | 'refused' => {
      const found = net.connect(host, ip, port, clock(m), secure);
      if (typeof found === 'string') explain(m, found, name, port);
      return found;
    };
    return drops({ ...silent(m, socket, safe, patience), again: { at: now + ASKS, dial: again } });
  }
  if (line === 'refused') {
    if (!net.outside(host, ip)) explain(m, line, name, port);
    return drops(turnedDown(m, socket, safe, 2 * ONE_WAY));
  }
  line.heard = () => wake(m);
  return { at: line.since, line, socket };
}

/** What a program hears of the last failure. */
export const clears = (m: Machine, h: unknown, code: unknown, flags: unknown): number => {
  const fault = fields(h) as Fault;
  const [error] = fault;
  put(code, fault[1]);
  put(flags, fault[2]);
  fault.fill(0);
  return error && m ? error : 0;
};
const alone = (name: string) => (m: Machine): never => m.stop(`${name}(…) ile elle şifreli bağlantı kurmak burada yok. Bir https sayfası için esp_http_client.h kullan: o kilidi kendi açar.`, `Making a locked connection by hand with ${name}(…) is not here. For a page over https use esp_http_client.h: it does the locking itself.`);
export const TLS: Library = {
  functions: {
    'esp_err_t esp_tls_get_and_clear_last_error(esp_tls_error_handle_t h, int* code, int* flags)': clears,
    'esp_tls_t* esp_tls_init()': alone('esp_tls_init'),
    'int esp_tls_conn_new_sync(const char* host, int length, int port, any config, any tls)': alone('esp_tls_conn_new_sync'),
    'int esp_tls_conn_http_new_sync(const char* url, any config, any tls)': alone('esp_tls_conn_http_new_sync'),
    'esp_err_t esp_tls_set_global_ca_store(any text, unsigned int size)': alone('esp_tls_set_global_ca_store'),
  },
  code: `struct esp_tls_last_error_t { esp_err_t last_error; int esp_tls_error_code; int esp_tls_flags; int __number; };
typedef esp_tls_last_error_t *esp_tls_error_handle_t;
struct esp_tls_t { int __none; };
struct esp_tls_cfg_t { const unsigned char *cacert_buf; unsigned int cacert_bytes; const char **alpn_protos; int timeout_ms; bool non_block; bool use_global_ca_store; const char *common_name; bool skip_common_name; esp_err_t (*crt_bundle_attach)(void *conf); };`,
  needs: ['esp_err.h'],
};
/** esp_crt_bundle.h: the certificates that browsers trust as well. */
export const BUNDLE: Library = { code: 'esp_err_t esp_crt_bundle_attach(void *conf) { return ESP_OK; }', needs: ['esp_err.h'] };
