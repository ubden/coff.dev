import { putChars, takes } from '../core.ts';
import { chars, hostOf, Ip } from '../libraries/net-base.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type FnRef, type Machine } from '../machine.ts';
import { drop, plan, post, type Plan } from './event.ts';
import { fields, handleOf, log, put, thingOf } from './kit.ts';
import { ERRORS } from './mode.ts';

/** esp_netif.h: the places at which the board stands in a network, each with its address. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_SUPPORTED: NEVER, ESP_ERR_ESP_NETIF_INVALID_PARAMS: PARAMS, ESP_ERR_ESP_NETIF_DHCP_ALREADY_STARTED: STARTED_ALREADY, ESP_ERR_ESP_NETIF_DHCP_ALREADY_STOPPED: STOPPED_ALREADY, ESP_ERR_ESP_NETIF_DHCP_NOT_STOPPED: NOT_STOPPED } = ERRORS;
export const IP_EVENT = chars('IP_EVENT');
export const IP_EVENTS = { IP_EVENT_STA_GOT_IP: 0, IP_EVENT_STA_LOST_IP: 1, IP_EVENT_AP_STAIPASSIGNED: 2, IP_EVENT_GOT_IP6: 3, IP_EVENT_ETH_GOT_IP: 4, IP_EVENT_ETH_LOST_IP: 5, IP_EVENT_PPP_GOT_IP: 6, IP_EVENT_PPP_LOST_IP: 7, IP_EVENT_TX_RX: 8 };
const [INIT, STARTED, STOPPED] = [0, 1, 2];
const TAG = 'esp_netif_lwip';
/** Seconds without a network until IP_EVENT_STA_LOST_IP: CONFIG_ESP_NETIF_IP_LOST_TIMER_INTERVAL. */
const LOST = 120;
const LONGEST_NAME = 32;

/** Three addresses as numbers, the first byte lowest: of the board, the mask, and of the way out. */
type Addresses = [ip: number, mask: number, gateway: number];
const NOTHING: Addresses = [0, 0, 0];
/** esp_netif_ip_info_t */
const info = ([ip, mask, gateway]: Addresses): unknown[] => [[ip], [mask], [gateway]];
const words = (n: number): string => Ip.from(n).toText();

export class Netif {
  readonly kind: 'sta' | 'ap';
  readonly key: string;
  readonly desc: string;
  readonly prio: number;
  readonly handle = handleOf(this);
  /** What the chip asks for an address, or gives addresses to others. */
  dhcp = INIT;
  addresses: Addresses = NOTHING;
  /** Those that it had last. */
  old: Addresses = NOTHING;
  dns = [0, 0, 0];
  hostname = '';
  up = false;
  /** The moment at which the address comes, or counts as lost. */
  next: Plan | undefined;
  /** What to do when the program gave the access point another address. */
  moved: (() => void) | undefined;
  constructor(kind: 'sta' | 'ap', { key, desc, prio, addresses }: { key?: string; desc?: string; prio?: number; addresses?: Addresses } = {}) {
    this.kind = kind;
    this.key = key ?? (kind === 'sta' ? 'WIFI_STA_DEF' : 'WIFI_AP_DEF');
    this.desc = desc ?? kind;
    this.prio = prio ?? (kind === 'sta' ? 100 : 10);
    if (addresses) this.addresses = addresses;
    else if (kind === 'ap') this.addresses = [Ip.of('192.168.4.1').number, Ip.of('255.255.255.0').number, Ip.of('192.168.4.1').number];
  }
}

/** Everything that is there, and whether esp_netif_init() has run. */
export interface Stack {
  ready: boolean;
  all: Netif[];
  /** The ones that WiFi uses. */
  sta?: Netif | undefined;
  ap?: Netif | undefined;
}
const stacks = new WeakMap<Machine, Stack>();
export const stackOf = (m: Machine): Stack => {
  let s = stacks.get(m);
  if (!s) stacks.set(m, (s = { ready: false, all: [] }));
  return s;
};
const netif = (h: unknown): Netif | undefined => thingOf(h, Netif);

/** Another one of them. Without esp_netif_init() a real board stops right here. */
export function addNetif(m: Machine, made: Netif): Netif {
  const stack = stackOf(m);
  if (!stack.ready) {
    log(m, 1, 'assert', 'tcpip_send_msg_wait_sem (Invalid mbox)');
    return m.stop('Ağ yazılımı daha başlamadı, gerçek kart burada "assert failed: tcpip_send_msg_wait_sem (Invalid mbox)" yazar ve baştan başlar. Önce ESP_ERROR_CHECK(esp_netif_init()); yaz.', 'The network software has not started yet. A real board prints "assert failed: tcpip_send_msg_wait_sem (Invalid mbox)" here and starts again. Write ESP_ERROR_CHECK(esp_netif_init()); first.');
  }
  if (stack.all.some((n) => n.key === made.key)) {
    return m.stop(`"${made.key}" adlı ağ arayüzü zaten var: bu satır iki kez çalıştı. Gerçek kart burada durur ve baştan başlar.`, `There is a network interface "${made.key}" already: this line ran twice. A real board stops here and starts again.`);
  }
  stack.all.push(made);
  return made;
}

/** The address counts from now on. */
function own(m: Machine, n: Netif, addresses: Addresses): void {
  const changed = String(addresses) !== String(n.old);
  n.addresses = addresses;
  n.old = addresses;
  post(m, IP_EVENT, IP_EVENTS.IP_EVENT_STA_GOT_IP, [n.handle, info(addresses), Number(changed)]);
}
/** What the network knows about an address that the program chose itself. */
function choose(m: Machine, n: Netif): void {
  const host = hostOf(m);
  const [ip, , gateway] = n.addresses;
  const fixed = n.dhcp === STOPPED && ip ? words(ip) : undefined;
  host.fixed = fixed;
  host.ways = fixed === undefined ? undefined : { gateway: gateway ? words(gateway) : '', names: n.dns[0] ? words(n.dns[0]) : '' };
  const { link } = host;
  if (!link || fixed === undefined || link.ip === fixed) return;
  link.ip = fixed;
  link.to.guests.set(host, fixed);
  m.world.net.version++;
}
const still = (m: Machine, n: Netif): void => {
  drop(m, n.next);
  n.next = undefined;
};
/** Does something after so many seconds, unless something else comes first. */
function after(m: Machine, n: Netif, seconds: number, act: () => void): void {
  still(m, n);
  n.next = plan(m, seconds, act);
}
/** Asks the router for an address. */
function ask(m: Machine, n: Netif): void {
  n.dhcp = STARTED;
  // A question, an offer, a second question and the answer, and a look whether nobody else has the address.
  after(m, n, 0.5 + 0.6 * m.world.chance(), () => {
    const { link } = hostOf(m);
    if (!link) return;
    const gateway = Ip.of(link.to.gateway).number;
    n.dns = [gateway, 0, 0];
    own(m, n, [Ip.of(link.ip).number, Ip.of('255.255.255.0').number, gateway]);
  });
}

/** The station has joined a network. */
export function goesUp(m: Machine, n: Netif): void {
  n.up = true;
  still(m, n);
  if (n.dhcp !== STOPPED) return choose(m, n), ask(m, n);
  if (!n.addresses[0]) return log(m, 1, 'esp_netif_handlers', 'invalid static ip');
  choose(m, n);
  own(m, n, n.addresses);
}
/** It has left the network. */
export function goesDown(m: Machine, n: Netif): void {
  n.up = false;
  still(m, n);
  const had = n.old[0];
  if (n.dhcp === STARTED) n.dhcp = INIT;
  if (n.dhcp !== STOPPED) n.addresses = NOTHING;
  if (!had) return;
  after(m, n, LOST, () => {
    n.old = NOTHING;
    post(m, IP_EVENT, IP_EVENTS.IP_EVENT_STA_LOST_IP, [n.handle, info(NOTHING), 0]);
  });
}
/** The access point has opened: others can ask it for an address. */
export function opens(m: Machine, n: Netif): void {
  n.up = true;
  if (n.dhcp !== STOPPED) return serve(m, n);
  m.world.note('dhcps off', 'Kartın kendi ağı açıldı ama adres dağıtan DHCP sunucusu kapalı: ağa girenler adres alamaz. Adresi değiştirdikten sonra esp_netif_dhcps_start(netif); yaz.', 'The network of the board is open, but its DHCP server is off: whoever joins gets no address. Write esp_netif_dhcps_start(netif); after you have changed the address.');
}
function serve(m: Machine, n: Netif): void {
  n.dhcp = STARTED;
  log(m, 3, TAG, `DHCP server started on interface ${n.key} with IP: ${words(n.addresses[0])}`);
}

/** A function that gets the network behind the first value of the program. `missing`: what it gives when there is none. */
const of = (run: (m: Machine, n: Netif, ...values: never[]) => number, missing = WRONG) => (m: Machine, h: unknown, ...values: never[]): number => {
  takes(m, 60, 15);
  const n = netif(h);
  return n ? run(m, n, ...values) : missing;
};
const readInfo = (from: unknown): Addresses => (fields(from) as [number[], number[], number[]]).map(([a]) => a! >>> 0) as Addresses;
/** esp_netif_dns_info_t holds one esp_ip_addr_t: a union of both kinds, and which one it is. */
const readDns = (from: unknown): number => {
  const [address] = fields(from) as [[union: [six: unknown[], four: number[]]]];
  return address[0][1][0]! >>> 0;
};
const writeDns = (to: unknown, n: number): void => {
  const address = (fields(to) as [unknown[]])[0];
  ((address[0] as unknown[][])[1] as number[])[0] = n;
  address[1] = 0;
};
const noSix = (m: Machine): number => {
  m.world.note('ipv6', 'Bu laboratuvardaki ağda yalnız IPv4 adresleri var (192.168.1.20 gibi). IPv6 fonksiyonları burada hata verir, IPv4 ile çalış.', 'The network of this lab has IPv4 addresses only, such as 192.168.1.20. Functions for IPv6 give an error here, so work with IPv4.');
  return NEVER;
};
const status = (kind: Netif['kind']) => of((_m, n, to: unknown) => (n.kind === kind ? (put(to, n.dhcp), OK) : PARAMS));

const FUNCTIONS: Functions = {
  'esp_err_t esp_netif_init()': (m: Machine) => {
    takes(m, 500, 900);
    stackOf(m).ready = true;
    return OK;
  },
  // What has started stays: the real one cannot be taken apart either.
  'esp_err_t esp_netif_deinit()': () => NEVER,
  'void esp_netif_destroy(esp_netif_t* netif)': (m: Machine, h: unknown) => {
    const [n, stack] = [netif(h), stackOf(m)];
    if (!n) return;
    still(m, n);
    stack.all = stack.all.filter((x) => x !== n);
    if (stack.sta === n) stack.sta = undefined;
    if (stack.ap === n) stack.ap = undefined;
  },
  'esp_err_t esp_netif_get_ip_info(esp_netif_t* netif, esp_netif_ip_info_t* to)': of((_m, n, to: Ref) => (to ? (fields(to).splice(0, 3, ...info(n.addresses)), OK) : WRONG)),
  'esp_err_t esp_netif_get_old_ip_info(esp_netif_t* netif, esp_netif_ip_info_t* to)': of((_m, n, to: Ref) => (to ? (fields(to).splice(0, 3, ...info(n.old)), OK) : WRONG)),
  'esp_err_t esp_netif_set_ip_info(esp_netif_t* netif, const esp_netif_ip_info_t* from)': of((m, n, from: Ref) => {
    if (!from) return STATE;
    if (n.dhcp !== STOPPED) {
      if (n.kind === 'sta') m.world.note('static ip', 'Adres değişmedi: kart adresini hâlâ modemden istiyor. Önce esp_netif_dhcpc_stop(netif); yaz.', 'The address did not change: the board still asks the router for one. Write esp_netif_dhcpc_stop(netif); first.');
      else m.world.note('static ip', 'Adres değişmedi: DHCP sunucusu çalışıyor. Önce esp_netif_dhcps_stop(netif);, sonra da esp_netif_dhcps_start(netif); yaz.', 'The address did not change: the DHCP server is at work. Write esp_netif_dhcps_stop(netif); before it and esp_netif_dhcps_start(netif); after it.');
      return NOT_STOPPED;
    }
    const now = readInfo(from);
    if (n.kind === 'ap') {
      n.addresses = now;
      n.moved?.();
      return OK;
    }
    n.dns = [0, 0, 0];
    n.addresses = now;
    choose(m, n);
    if (n.up && now[0]) own(m, n, now);
    return OK;
  }, STATE),
  'esp_err_t esp_netif_dhcpc_start(esp_netif_t* netif)': of((m, n) => {
    if (n.dhcp === STARTED) return STARTED_ALREADY;
    [n.dhcp, n.addresses, n.dns] = [INIT, NOTHING, [0, 0, 0]];
    choose(m, n);
    if (n.up) ask(m, n);
    return OK;
  }),
  'esp_err_t esp_netif_dhcpc_stop(esp_netif_t* netif)': of((m, n) => {
    if (n.dhcp === STOPPED) return STOPPED_ALREADY;
    if (n.dhcp === STARTED) n.addresses = NOTHING;
    still(m, n);
    n.dhcp = STOPPED;
    return OK;
  }, PARAMS),
  'esp_err_t esp_netif_dhcpc_get_status(esp_netif_t* netif, esp_netif_dhcp_status_t* to)': status('sta'),
  'esp_err_t esp_netif_dhcps_start(esp_netif_t* netif)': of((m, n) => {
    if (n.dhcp === STARTED) return STARTED_ALREADY;
    n.dhcp = INIT;
    if (n.up) serve(m, n);
    return OK;
  }),
  'esp_err_t esp_netif_dhcps_stop(esp_netif_t* netif)': of((_m, n) => {
    if (n.dhcp === STOPPED) return STOPPED_ALREADY;
    n.dhcp = STOPPED;
    return OK;
  }),
  'esp_err_t esp_netif_dhcps_get_status(esp_netif_t* netif, esp_netif_dhcp_status_t* to)': status('ap'),
  // The length of a lease, the DNS address that guests get and the like change nothing on the desk.
  'esp_err_t esp_netif_dhcps_option(esp_netif_t* netif, int what, int which, any value, uint32_t count)': of((_m, n) => (n.kind === 'ap' ? OK : PARAMS)),
  'esp_err_t esp_netif_dhcpc_option(esp_netif_t* netif, int what, int which, any value, uint32_t count)': of((_m, n) => (n.kind === 'sta' ? OK : PARAMS)),
  'esp_err_t esp_netif_dhcps_get_clients_by_mac(esp_netif_t* netif, int count, esp_netif_pair_mac_ip_t* list)': of((m, n, count: number, list: Ref) => {
    if (n.kind !== 'ap' || n.dhcp !== STARTED) return PARAMS;
    const guests = [...(hostOf(m).own?.guests ?? [])];
    for (let i = 0; i < count; i++) {
      const pair = list.at[list.i + i] as [mac: number[], ip: number[]];
      const mac = pair[0].map((b) => (b & 255).toString(16).padStart(2, '0').toUpperCase()).join(':');
      pair[1][0] = Ip.of(guests.find(([h]) => h.mac === mac)?.[1] ?? '').number;
    }
    return OK;
  }),
  'esp_err_t esp_netif_set_dns_info(esp_netif_t* netif, esp_netif_dns_type_t which, esp_netif_dns_info_t* dns)': of((m, n, which: number, dns: Ref) => {
    if (!dns || which < 0 || which > 2) return PARAMS;
    n.dns[which] = readDns(dns);
    if (n.kind === 'sta') choose(m, n);
    return OK;
  }, PARAMS),
  'esp_err_t esp_netif_get_dns_info(esp_netif_t* netif, esp_netif_dns_type_t which, esp_netif_dns_info_t* dns)': of((_m, n, which: number, dns: Ref) => {
    if (!dns || which < 0 || which > 2) return PARAMS;
    writeDns(dns, n.dns[which]!);
    return OK;
  }, PARAMS),
  'esp_err_t esp_netif_set_hostname(esp_netif_t* netif, text name)': of((m, n, name: string) => {
    if (name.length > LONGEST_NAME) return PARAMS;
    n.hostname = name;
    if (n.kind === 'sta') hostOf(m).name = name;
    return OK;
  }),
  'esp_err_t esp_netif_get_hostname(esp_netif_t* netif, const char** to)': of((_m, n, to: Ref) => (put(to, chars(n.hostname || 'espressif')), OK)),
  'bool esp_netif_is_netif_up(esp_netif_t* netif)': (_m: Machine, h: unknown) => Number(netif(h)?.up ?? false),
  'esp_err_t esp_netif_get_mac(esp_netif_t* netif, uint8_t* to)': of((m, n, to: Ref) => {
    const mac = hostOf(m).mac.split(':').map((x) => parseInt(x, 16));
    mac.forEach((b, i) => (to.at[to.i + i] = i === 5 && n.kind === 'ap' ? (b + 1) & 255 : b));
    return OK;
  }),
  'esp_netif_t* esp_netif_get_handle_from_ifkey(text key)': (m: Machine, key: string) => stackOf(m).all.find((n) => n.key === key)?.handle ?? 0,
  'const char* esp_netif_get_ifkey(esp_netif_t* netif)': (_m: Machine, h: unknown) => (netif(h) ? chars(netif(h)!.key) : 0),
  'const char* esp_netif_get_desc(esp_netif_t* netif)': (_m: Machine, h: unknown) => (netif(h) ? chars(netif(h)!.desc) : 0),
  'int esp_netif_get_route_prio(esp_netif_t* netif)': (_m: Machine, h: unknown) => netif(h)?.prio ?? -1,
  'int esp_netif_get_netif_impl_index(esp_netif_t* netif)': (m: Machine, h: unknown) => (netif(h) ? stackOf(m).all.indexOf(netif(h)!) + 1 : -1),
  'esp_err_t esp_netif_get_netif_impl_name(esp_netif_t* netif, char* to)': of((m, n, to: Ref) => (putChars(m, to, `${n.kind === 'sta' ? 'st' : 'ap'}${stackOf(m).all.indexOf(n) + 1}`), OK)),
  'esp_err_t esp_netif_set_default_netif(esp_netif_t* netif)': of(() => OK),
  'esp_netif_t* esp_netif_get_default_netif()': (m: Machine) => [...stackOf(m).all].filter((n) => n.up).sort((a, b) => b.prio - a.prio)[0]?.handle ?? 0,
  'size_t esp_netif_get_nr_of_ifs()': (m: Machine) => stackOf(m).all.length,
  'esp_netif_t* esp_netif_next_unsafe(esp_netif_t* netif)': (m: Machine, h: unknown) => stackOf(m).all[h ? stackOf(m).all.indexOf(netif(h)!) + 1 : 0]?.handle ?? 0,
  'esp_netif_t* esp_netif_next(esp_netif_t* netif)': (m: Machine, h: unknown) => stackOf(m).all[h ? stackOf(m).all.indexOf(netif(h)!) + 1 : 0]?.handle ?? 0,
  'esp_err_t esp_netif_napt_enable(esp_netif_t* netif)': of((m) => {
    m.world.note('napt', 'Kart burada modem gibi davranıp kendi ağındakileri başka bir ağa geçiremez (NAPT). Kendi ağındaki cihazlar yalnız karta ulaşır.', 'The board cannot act as a router here and pass its guests on to another network (NAPT). Devices in its own network reach only the board.');
    return NEVER;
  }),
  'esp_err_t esp_netif_napt_disable(esp_netif_t* netif)': of(() => OK),
  'esp_err_t esp_netif_create_ip6_linklocal(esp_netif_t* netif)': noSix,
  'esp_err_t esp_netif_get_ip6_linklocal(esp_netif_t* netif, esp_ip6_addr_t* to)': noSix,
  'esp_err_t esp_netif_get_ip6_global(esp_netif_t* netif, esp_ip6_addr_t* to)': noSix,
  'int esp_netif_get_all_ip6(esp_netif_t* netif, esp_ip6_addr_t* to)': (m: Machine) => (noSix(m), 0),
  'void esp_netif_set_ip4_addr(esp_ip4_addr_t* to, uint8_t a, uint8_t b, uint8_t c, uint8_t d)': (_m: Machine, to: Ref, ...parts: number[]) => void (fields(to)[0] = new Ip(...parts).number),
  'char* esp_ip4addr_ntoa(const esp_ip4_addr_t* address, char* to, int room)': (m: Machine, address: Ref, to: Ref, room: number) => {
    const text = words(fields(address)[0] as number);
    return text.length < room ? (putChars(m, to, text, room), to) : 0;
  },
  'uint32_t esp_ip4addr_aton(text address)': (_m: Machine, text: string) => Ip.of(text).number,
  'esp_err_t esp_netif_str_to_ip4(text from, esp_ip4_addr_t* to)': (_m: Machine, text: string, to: Ref) => {
    const good = /^\d+\.\d+\.\d+\.\d+$/.test(text) && text.split('.').every((n) => Number(n) < 256);
    if (good) fields(to)[0] = Ip.of(text).number;
    return good ? OK : ERRORS.ESP_FAIL;
  },
  'esp_err_t esp_netif_tcpip_exec(function run, void* value)': (m: Machine, run: FnRef, value: unknown) => (m.call(run, value), OK),
};

export const NETIF: Library = {
  functions: FUNCTIONS,
  constants: {
    ...IP_EVENTS,
    ESP_NETIF_DNS_MAIN: 0,
    ESP_NETIF_DNS_BACKUP: 1,
    ESP_NETIF_DNS_FALLBACK: 2,
    ESP_NETIF_DNS_MAX: 3,
    ESP_NETIF_DHCP_INIT: INIT,
    ESP_NETIF_DHCP_STARTED: STARTED,
    ESP_NETIF_DHCP_STOPPED: STOPPED,
    ESP_NETIF_OP_START: 0,
    ESP_NETIF_OP_SET: 1,
    ESP_NETIF_OP_GET: 2,
    ESP_NETIF_SUBNET_MASK: 1,
    ESP_NETIF_DOMAIN_NAME_SERVER: 6,
    ESP_NETIF_ROUTER_SOLICITATION_ADDRESS: 32,
    ESP_NETIF_REQUESTED_IP_ADDRESS: 50,
    ESP_NETIF_IP_ADDRESS_LEASE_TIME: 51,
    ESP_NETIF_IP_REQUEST_RETRY_TIME: 52,
    ESP_NETIF_VENDOR_CLASS_IDENTIFIER: 60,
    ESP_NETIF_VENDOR_SPECIFIC_INFO: 43,
    ESP_NETIF_CAPTIVEPORTAL_URI: 114,
    ESP_IPADDR_TYPE_V4: 0,
    ESP_IPADDR_TYPE_V6: 6,
    ESP_IPADDR_TYPE_ANY: 46,
  },
  objects: { IP_EVENT: ['esp_event_base_t', () => IP_EVENT] },
  code: `struct esp_netif_obj { int id; };
typedef esp_netif_obj esp_netif_t;
typedef int ip_event_t;
typedef int esp_netif_dns_type_t;
typedef int esp_netif_dhcp_status_t;
typedef int esp_netif_dhcp_option_mode_t;
typedef int esp_netif_dhcp_option_id_t;
struct esp_ip4_addr_t { uint32_t addr; };
typedef esp_ip4_addr_t esp_ip4_addr;
struct esp_ip6_addr_t { uint32_t addr[4]; uint8_t zone; };
typedef esp_ip6_addr_t esp_ip6_addr;
union __esp_ip_union_t { esp_ip6_addr_t ip6; esp_ip4_addr_t ip4; };
struct esp_ip_addr_t { __esp_ip_union_t u_addr; uint8_t type; };
struct esp_netif_ip_info_t { esp_ip4_addr_t ip; esp_ip4_addr_t netmask; esp_ip4_addr_t gw; };
struct esp_netif_ip6_info_t { esp_ip6_addr_t ip; };
struct esp_netif_dns_info_t { esp_ip_addr_t ip; };
struct esp_netif_pair_mac_ip_t { uint8_t mac[6]; esp_ip4_addr_t ip; };
struct ip_event_got_ip_t { esp_netif_t *esp_netif; esp_netif_ip_info_t ip_info; bool ip_changed; };
struct ip_event_got_ip6_t { esp_netif_t *esp_netif; esp_netif_ip6_info_t ip6_info; int ip_index; };
struct ip_event_ap_staipassigned_t { esp_netif_t *esp_netif; esp_ip4_addr_t ip; uint8_t mac[6]; };`,
  needs: ['esp_err.h', 'esp_event.h'],
};
