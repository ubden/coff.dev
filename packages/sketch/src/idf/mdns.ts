import { takes } from '../core.ts';
import { chars, clock, hostOf, Ip } from '../libraries/net-base.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { ONE_WAY, type Host, type Service } from '../net-way.ts';
import { background, forget } from '../libraries/tools-help.ts';
import { listen, unlisten } from './event.ts';
import { handleOf, log, put, textIn, thingOf } from './kit.ts';
import { appOf, ERRORS } from './mode.ts';
import { IP_EVENT, stackOf } from './netif.ts';
import { hold, online, till } from './online.ts';

/** mdns.h, the component espressif/mdns: a name for the board in the network at home, and what it has to offer there. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE, ESP_ERR_NOT_FOUND: MISSING, ESP_ERR_NO_MEM: FULL } = ERRORS;
const LONGEST = 64;
/** CONFIG_MDNS_MAX_SERVICES */
const MOST = 10;
const TAG = 'mdns_responder';
/** Seconds that others keep an answer. */
const KEPT = 120;
/** Seconds until the others have answered: each of them waits a little, so that they do not all talk at once. */
const POLITE = 0.1;
const [A, PTR, TXT, SRV, ANY] = [1, 0x0c, 0x10, 0x21, 0xff];

interface Self {
  name: string;
  instance: string;
  heard: [run: FnRef, arg: unknown][];
  /** Hears of the network, when the system tells of it. */
  ear: (base: Ref) => void;
}
const selves = new WeakMap<Machine, Self>();
const plain = (v: unknown): string => (v instanceof Ref ? textIn(v.at.slice(v.i, v.i + 256)) : '');
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Everybody in the networks of this board, with the address there. */
function* others(m: Machine): Generator<[host: Host, ip: string]> {
  const me = hostOf(m);
  for (const net of me.networks) {
    for (const host of [...(net.host ? [net.host] : []), ...net.guests.keys()]) {
      const ip = host.at(net);
      if (host !== me && ip) yield [host, ip];
    }
  }
}

/** Takes the name. Somebody else in the network may have it: then a number comes behind it, as on a real board. */
function claim(m: Machine, self: Self): void {
  let name = self.name;
  for (let n = 2; [...others(m)].some(([h]) => h.local !== undefined && same(h.local, name)); n++) name = `${self.name.replace(/-\d+$/, '')}-${n}`;
  const host = hostOf(m);
  host.local = name;
  m.world.net.version++;
  if (name === self.name) return;
  m.world.note('mdns twin', `Bu ağda "${self.name}" adlı bir kart zaten var. Bu kart artık "${name}" adını kullanıyor.`, `There is a board called "${self.name}" in this network already. This board uses the name "${name}" now.`);
  self.name = name;
  for (const [run, arg] of self.heard) m.call(run, chars(name), arg);
}

class Search {
  found: unknown = 0;
  count = 0;
  done = Infinity;
}
/** What the others have to say: a list of mdns_result_t, each pointing to the next one. */
function collect(m: Machine, s: Search, name: string, service: string, proto: string, type: number, most: number): void {
  const list: unknown[][] = [];
  const netif = stackOf(m).sta?.handle ?? 0;
  const row = (host: Host, ip: string, offer?: Service): void => {
    if (most && list.length >= most) return;
    const all = type === PTR || type === ANY;
    const names = offer !== undefined && (all || type === SRV);
    const texts = offer && (all || type === TXT) ? offer.texts : [];
    const address = names || (!offer && type !== TXT) ? new Ref([[[[[0, 0, 0, 0], [Ip.of(ip).number]], 0], 0, KEPT]], 0) : 0;
    list.push([
      0, netif, KEPT, 0,
      offer ? chars(offer.name) : 0, offer ? chars(offer.kind) : 0, offer ? chars(offer.proto) : 0,
      names || !offer ? chars(host.local ?? '') : 0, names ? offer.port : 0,
      texts.length ? new Ref(texts.map(([key, value]) => [chars(key), value === undefined ? 0 : chars(value)]), 0) : 0,
      texts.length ? new Ref(texts.map(([, value]) => value?.length ?? 0), 0) : 0,
      texts.length, address, 0, 0, 0, KEPT, KEPT,
    ]);
  };
  for (const [host, ip] of others(m)) {
    if (host.local === undefined) continue;
    if (!service) {
      if (same(host.local, name) && (type === A || type === ANY)) row(host, ip);
    } else for (const offer of host.services) if (same(offer.kind, service) && same(offer.proto, proto) && (!name || same(offer.name, name))) row(host, ip, offer);
  }
  list.forEach((r, i) => (r[0] = list[i + 1] ? new Ref([list[i + 1]], 0) : 0));
  s.count = list.length;
  s.found = list.length ? new Ref([list[0]], 0) : 0;
}
/** Begins to ask. It is over when enough have answered, or with the time. */
function seek(m: Machine, name: unknown, service: unknown, proto: unknown, type: number, ms: number, most: number): Search {
  takes(m, 2000, 300);
  const s = new Search();
  const asks = plain(name).replace(/\.local$/i, '');
  const now = clock(m);
  s.done = now + ms / 1000;
  if (!online(m)) return s;
  const soon = now + 2 * ONE_WAY + (type === PTR ? POLITE : 0);
  collect(m, s, asks, plain(service), plain(proto), type, most);
  if (most && s.count >= most && soon < s.done) s.done = soon;
  return s;
}
/** Waits for the end of it. */
const wait = (m: Machine, s: Search, then: () => number): number => hold(m, s.done - clock(m), () => undefined, then, () => till(m, s.done));
function ask(m: Machine, name: unknown, service: unknown, proto: unknown, type: number, ms: number, most: number, to: unknown): number {
  put(to, 0);
  if (!selves.has(m)) return STATE;
  if (!ms || !plain(service) !== !plain(proto)) return WRONG;
  const s = seek(m, name, service, proto, type, ms, most);
  return wait(m, s, () => (put(to, s.found), OK));
}

/** The service of this kind that the board itself offers, by its own name or by any. */
const offered = (m: Machine, name: unknown, kind: unknown, proto: unknown): Service | undefined => hostOf(m).services.find((s) => same(s.kind, plain(kind)) && same(s.proto, plain(proto)) && (!plain(name) || same(s.name, plain(name))));
/** Changes one of them. */
const change = (m: Machine, kind: unknown, proto: unknown, act: (s: Service) => unknown, name: unknown = 0): number => {
  const self = selves.get(m);
  if (!self) return STATE;
  if (!hostOf(m).services.length || !plain(kind) || !plain(proto)) return log(m, 1, TAG, 'Invalid state or arguments'), WRONG;
  const s = offered(m, name, kind, proto);
  if (!s) return log(m, 1, TAG, 'Service doesn\'t exist'), MISSING;
  act(s);
  return OK;
};
const readTexts = (from: unknown, count: number): Service['texts'] => (from instanceof Ref ? (from.at.slice(from.i, from.i + count) as [unknown, unknown, number?][]).map(([key, value, length]) => [plain(key), value instanceof Ref ? (length === undefined ? plain(value) : String.fromCharCode(...(value.at.slice(value.i, value.i + length) as number[]))) : undefined]) : []);
const setText = (s: Service, key: string, value: string | undefined): void => {
  const at = s.texts.find(([k]) => k === key);
  if (at) at[1] = value;
  else s.texts.unshift([key, value]);
};

function add(m: Machine, name: unknown, kind: unknown, proto: unknown, port: number, texts: unknown, count: number): number {
  const self = selves.get(m);
  if (!self) return STATE;
  takes(m, 2000, 200);
  const host = hostOf(m);
  if (host.local === undefined) {
    m.world.note('mdns first', 'Kartın ağda adı yokken hizmet eklenmez. Önce mdns_hostname_set("lamba"); yaz.', 'A board without a name in the network cannot offer anything. Write mdns_hostname_set("lamp"); first.');
    return WRONG;
  }
  if (!plain(kind) || !plain(proto)) return WRONG;
  if (!/^_/.test(plain(kind)) || !/^_(?:tcp|udp)$/.test(plain(proto))) m.world.note('mdns kind', 'Hizmetin türü alt çizgiyle başlar: mdns_service_add("Sayfam", "_http", "_tcp", 80, NULL, 0);', 'The kind of a service begins with an underscore: mdns_service_add("My page", "_http", "_tcp", 80, NULL, 0);');
  if (host.services.length >= MOST) return log(m, 1, TAG, `Cannot add more services, please increase CONFIG_MDNS_MAX_SERVICES (${MOST})`), FULL;
  if (offered(m, name, kind, proto)) return log(m, 1, TAG, 'Service already exists'), WRONG;
  host.services.unshift({ name: plain(name) || self.instance || host.local, kind: plain(kind), proto: plain(proto), port, texts: readTexts(texts, count) });
  return OK;
}

const FUNCTIONS: Functions = {
  'esp_err_t mdns_init()': (m: Machine) => {
    if (selves.has(m)) return OK;
    const self: Self = { name: '', instance: '', heard: [], ear: (base) => void (base === IP_EVENT && self.name && claim(m, self)) };
    if (appOf(m) && listen(m, self.ear)) return STATE;
    takes(m, 5000, 800);
    selves.set(m, self);
    return OK;
  },
  'void mdns_free()': (m: Machine) => {
    const self = selves.get(m);
    if (!self) return;
    unlisten(m, self.ear);
    selves.delete(m);
    const host = hostOf(m);
    host.local = undefined;
    host.services.length = 0;
    m.world.net.version++;
  },
  'esp_err_t mdns_hostname_set(const char* name)': (m: Machine, to: unknown) => {
    const self = selves.get(m);
    const name = plain(to);
    if (!self || !name || name.length > LONGEST) return WRONG;
    if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(name)) {
      const bare = name.replace(/\.local$/i, '');
      m.world.note(`mdns ${name}`, bare !== name ? `Adı ".local" olmadan yaz: mdns_hostname_set("${bare}"); Sonu kendiliğinden eklenir.` : `"${name}" adı bir adreste yazılamaz. Yalnız İngilizce harf, rakam ve eksi işareti kullan.`, bare !== name ? `Write the name without ".local": mdns_hostname_set("${bare}"); The end comes by itself.` : `"${name}" cannot be written in an address. Use only letters from A to Z, digits and the minus sign.`);
    }
    takes(m, 2000, 300);
    self.name = name;
    claim(m, self);
    return OK;
  },
  'esp_err_t mdns_hostname_get(char* to)': (m: Machine, to: unknown) => {
    const name = hostOf(m).local;
    if (!(to instanceof Ref)) return WRONG;
    if (!selves.has(m) || name === undefined) return STATE;
    [...name, '\0'].forEach((c, i) => (to.at[to.i + i] = c.charCodeAt(0)));
    return OK;
  },
  'bool mdns_hostname_exists(const char* name)': (m: Machine, name: unknown) => Number(hostOf(m).local !== undefined && same(hostOf(m).local!, plain(name))),
  'esp_err_t mdns_register_hostname_changed_callback(mdns_hostname_changed_cb_t run, void* arg)': (m: Machine, run: unknown, arg: unknown) => {
    const self = selves.get(m);
    if (!self) return STATE;
    return run instanceof FnRef ? (self.heard.push([run, arg]), OK) : WRONG;
  },
  'esp_err_t mdns_instance_name_set(const char* name)': (m: Machine, name: unknown) => {
    const self = selves.get(m);
    if (!self) return STATE;
    if (!plain(name) || !self.name || plain(name).length > LONGEST) return WRONG;
    self.instance = plain(name);
    return OK;
  },
  'esp_err_t mdns_service_add(const char* name, const char* kind, const char* proto, uint16_t port, mdns_txt_item_t* texts, size_t count)': add,
  'esp_err_t mdns_service_add_with_explicit_txt_item_value_len(const char* name, const char* kind, const char* proto, uint16_t port, mdns_txt_item_with_value_len_t* texts, size_t count)': add,
  'bool mdns_service_exists(const char* kind, const char* proto, const char* host)': (m: Machine, kind: unknown, proto: unknown) => Number(!!offered(m, 0, kind, proto)),
  'bool mdns_service_exists_with_instance(const char* name, const char* kind, const char* proto, const char* host)': (m: Machine, name: unknown, kind: unknown, proto: unknown) => Number(!!offered(m, name, kind, proto)),
  'esp_err_t mdns_service_remove(const char* kind, const char* proto)': (m: Machine, kind: unknown, proto: unknown) => change(m, kind, proto, (s) => hostOf(m).services.splice(hostOf(m).services.indexOf(s), 1)),
  'esp_err_t mdns_service_remove_all()': (m: Machine) => (selves.has(m) ? ((hostOf(m).services.length = 0), OK) : WRONG),
  'esp_err_t mdns_service_instance_name_set(const char* kind, const char* proto, const char* name)': (m: Machine, kind: unknown, proto: unknown, name: unknown) => (plain(name) ? change(m, kind, proto, (s) => (s.name = plain(name))) : WRONG),
  'esp_err_t mdns_service_port_set(const char* kind, const char* proto, uint16_t port)': (m: Machine, kind: unknown, proto: unknown, port: number) => (port ? change(m, kind, proto, (s) => (s.port = port)) : WRONG),
  'esp_err_t mdns_service_txt_set(const char* kind, const char* proto, mdns_txt_item_t* texts, uint8_t count)': (m: Machine, kind: unknown, proto: unknown, texts: unknown, count: number) => change(m, kind, proto, (s) => (s.texts = readTexts(texts, count))),
  'esp_err_t mdns_service_txt_item_set(const char* kind, const char* proto, const char* key, const char* value)': (m: Machine, kind: unknown, proto: unknown, key: unknown, value: unknown) => (plain(key) ? change(m, kind, proto, (s) => setText(s, plain(key), value instanceof Ref ? plain(value) : undefined)) : WRONG),
  'esp_err_t mdns_service_txt_item_set_with_explicit_value_len(const char* kind, const char* proto, const char* key, const char* value, uint8_t length)': (m: Machine, kind: unknown, proto: unknown, key: unknown, value: unknown, length: number) => (plain(key) ? change(m, kind, proto, (s) => setText(s, plain(key), plain(value).slice(0, length))) : WRONG),
  'esp_err_t mdns_service_txt_item_remove(const char* kind, const char* proto, const char* key)': (m: Machine, kind: unknown, proto: unknown, key: unknown) => change(m, kind, proto, (s) => (s.texts = s.texts.filter(([k]) => k !== plain(key)))),
  // A smaller group inside of a kind. Nobody here looks for one.
  'esp_err_t mdns_service_subtype_add_for_host(const char* name, const char* kind, const char* proto, const char* host, const char* sub)': (m: Machine, name: unknown, kind: unknown, proto: unknown, _host: unknown, sub: unknown) => (plain(sub) ? change(m, kind, proto, () => 0, name) : WRONG),

  'esp_err_t mdns_query(const char* name, const char* kind, const char* proto, uint16_t type, uint32_t ms, size_t most, mdns_result_t** to)': ask,
  'esp_err_t mdns_query_ptr(const char* kind, const char* proto, uint32_t ms, size_t most, mdns_result_t** to)': (m: Machine, kind: unknown, proto: unknown, ms: number, most: number, to: unknown) => (plain(kind) && plain(proto) ? ask(m, 0, kind, proto, PTR, ms, most, to) : WRONG),
  'esp_err_t mdns_query_srv(const char* name, const char* kind, const char* proto, uint32_t ms, mdns_result_t** to)': (m: Machine, name: unknown, kind: unknown, proto: unknown, ms: number, to: unknown) => (plain(name) && plain(kind) && plain(proto) ? ask(m, name, kind, proto, SRV, ms, 1, to) : WRONG),
  'esp_err_t mdns_query_txt(const char* name, const char* kind, const char* proto, uint32_t ms, mdns_result_t** to)': (m: Machine, name: unknown, kind: unknown, proto: unknown, ms: number, to: unknown) => (plain(name) && plain(kind) && plain(proto) ? ask(m, name, kind, proto, TXT, ms, 1, to) : WRONG),
  'esp_err_t mdns_query_a(const char* name, uint32_t ms, esp_ip4_addr_t* to)': (m: Machine, name: unknown, ms: number, to: unknown) => {
    const text = plain(name);
    if (!text || !ms) return WRONG;
    if (!selves.has(m)) return STATE;
    if (/\.local/.test(text)) log(m, 2, 'mdns_querier', "Please note that hostname must not contain domain name, as mDNS uses '.local' domain");
    const s = seek(m, /\.local/.test(text) ? chars(`${text}.`) : name, 0, 0, A, ms, 1);
    return wait(m, s, () => {
      if (!(s.found instanceof Ref)) {
        m.world.note(`name ${text}`, `"${text}" adında bir kart bu ağda yok. O kartın programında mdns_hostname_set("${text.replace(/\.local$/, '')}"); var mı, ikisi de aynı ağda mı?`, `No board in this network is called "${text}". Does its program have mdns_hostname_set("${text.replace(/\.local$/, '')}"); and are both in the same network?`);
        return MISSING;
      }
      const address = (s.found.at[0] as unknown[])[12] as Ref;
      const [union] = (address.at[0] as [[unknown[][]]])[0];
      (to as Ref).at[(to as Ref).i] = [...(union![1] as number[])];
      return OK;
    });
  },
  'void mdns_query_results_free(mdns_result_t* results)': () => undefined,

  'mdns_search_once_t* mdns_query_async_new(const char* name, const char* kind, const char* proto, uint16_t type, uint32_t ms, size_t most, mdns_query_notify_t run)': (m: Machine, name: unknown, kind: unknown, proto: unknown, type: number, ms: number, most: number, run: unknown) => {
    if (!selves.has(m) || !ms || !plain(kind) !== !plain(proto)) return 0;
    const s = seek(m, name, kind, proto, type, ms, most);
    const handle = handleOf(s);
    if (run instanceof FnRef) {
      const place = background(m, () => {
        if (clock(m) < s.done) return;
        forget(m, place);
        m.call(run, handle);
      });
    }
    return handle;
  },
  'bool mdns_query_async_get_results(mdns_search_once_t* search, uint32_t ms, mdns_result_t** to, uint8_t* count)': (m: Machine, h: unknown, ms: number, to: unknown, count: unknown) => {
    const s = thingOf(h, Search);
    if (!s) return 0;
    const look = (): number | undefined => {
      if (clock(m) < s.done) return undefined;
      put(to, s.found);
      put(count, s.count);
      return 1;
    };
    return hold(m, ms / 1000, look, () => 0, () => till(m, s.done));
  },
  'esp_err_t mdns_query_async_delete(mdns_search_once_t* search)': (m: Machine, h: unknown) => {
    const s = thingOf(h, Search);
    return !s ? WRONG : clock(m) < s.done ? STATE : OK;
  },
};

export const MDNS_COMPONENT: Library = {
  functions: FUNCTIONS,
  constants: { MDNS_TYPE_A: A, MDNS_TYPE_PTR: PTR, MDNS_TYPE_TXT: TXT, MDNS_TYPE_AAAA: 0x1c, MDNS_TYPE_SRV: SRV, MDNS_TYPE_OPT: 0x29, MDNS_TYPE_NSEC: 0x2f, MDNS_TYPE_ANY: ANY, MDNS_NAME_MAX_LEN: LONGEST, MDNS_NAME_BUF_LEN: LONGEST + 1, MDNS_IP_PROTOCOL_V4: 0, MDNS_IP_PROTOCOL_V6: 1, MDNS_IP_PROTOCOL_MAX: 2 },
  objects: { ESP_MDNS_VERSION_NUMBER: ['__mdns_text_t', () => chars('1.16.1')] },
  code: `typedef const char *__mdns_text_t;
struct mdns_search_once_t { int busy; };
typedef int mdns_ip_protocol_t;
struct mdns_txt_item_t { const char *key; const char *value; };
struct mdns_txt_item_with_value_len_t { const char *key; const uint8_t *value; uint8_t value_len; };
struct mdns_ip_addr_t { esp_ip_addr_t addr; mdns_ip_addr_t *next; uint32_t ttl; };
struct mdns_result_t { mdns_result_t *next; esp_netif_t *esp_netif; uint32_t ttl; mdns_ip_protocol_t ip_protocol; char *instance_name; char *service_type; char *proto; char *hostname; uint16_t port; mdns_txt_item_t *txt; uint8_t *txt_value_len; size_t txt_count; mdns_ip_addr_t *addr; char *subtype; uint16_t priority; uint16_t weight; uint32_t srv_ttl; uint32_t txt_ttl; };
typedef void (*mdns_query_notify_t)(mdns_search_once_t *search);
typedef void (*mdns_hostname_changed_cb_t)(const char *hostname, void *arg);`,
  needs: ['esp_netif.h', 'esp_err.h'],
};
