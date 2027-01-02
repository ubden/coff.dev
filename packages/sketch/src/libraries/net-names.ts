import { takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { clock, hasWifi, hostOf, Ip, until } from './net-base.ts';

/** The library puts the underscore in front by itself. */
const scored = (name: string): string => name.replace(/^_?/, '_');
const MOST = 10;
/** Gives the board a name that works without knowing its address: lamba.local. */
const NAMES: LibClass = {
  make: {},
  methods: {
    'bool begin(text name)': (m: Machine, _d: unknown, name: string) => {
      takes(m, 5000, 2000);
      if (!hasWifi(m)) return 0;
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(name)) {
        const bare = name.replace(/\.local$/i, '');
        m.world.note(`mdns ${name}`, bare !== name ? `Adı ".local" olmadan yaz: MDNS.begin("${bare}"); Sonu kendiliğinden eklenir.` : `"${name}" ağda ad olamaz. Yalnız İngilizce harf, rakam ve eksi işareti kullan.`, bare !== name ? `Write the name without ".local": MDNS.begin("${bare}"); The end comes by itself.` : `"${name}" cannot be a name in a network. Use only letters from A to Z, digits and the minus sign.`);
        return 0;
      }
      hostOf(m).local = name;
      m.world.net.version++;
      return 1;
    },
    'bool begin(text name, IPAddress ip)': (m: Machine, _d: unknown, name: string) => {
      hostOf(m).local = name;
      m.world.net.version++;
      return 1;
    },
    'void end()': (m: Machine) => void (hostOf(m).local = undefined),
    'bool update()': (m: Machine) => (takes(m, 100, 10), 1),
    'bool addService(text service, text kind, uint16_t port)': (m: Machine, _d: unknown, service: string, kind: string, port: number) => {
      const { local, services } = hostOf(m);
      if (local !== undefined && services.length < MOST) services.unshift({ name: local, kind: scored(service), proto: scored(kind), port, texts: [] });
      return Number(local !== undefined);
    },
    'bool addServiceTxt(text service, text kind, text key, text value)': (m: Machine, _d: unknown, service: string, kind: string, key: string, value: string) => {
      const offer = hostOf(m).services.find((s) => s.kind === scored(service) && s.proto === scored(kind));
      offer?.texts.unshift([key, value]);
      return Number(!!offer);
    },
    'void setInstanceName(text name)': () => 0,
    'IPAddress queryHost(text name, uint32_t ms = 2000)': (m: Machine, _d: unknown, name: string, ms: number) => {
      const ip = m.world.net.resolve(hostOf(m), `${name.replace(/\.local$/i, '')}.local`, clock(m));
      return until(m, clock(m) + (ip === undefined ? ms / 1000 : 0.006), () => Ip.of(ip ?? ''));
    },
  },
};
const responder = (needs: string, instead: Library['instead']): Library => ({ needs: [needs], classes: { MDNSResponder: NAMES }, objects: { MDNS: ['MDNSResponder', () => ({})] }, instead: instead! });
export const MDNS: Library = responder('WiFi.h', { avr: '', esp8266: 'ESP8266mDNS.h', rp2040: 'LEAmDNS.h', other: 'WiFiS3.h' });
export const ESP8266_MDNS: Library = responder('ESP8266WiFi.h', { avr: '', esp32: 'ESPmDNS.h', rp2040: 'LEAmDNS.h', other: 'WiFiS3.h' });
export const PICO_MDNS: Library = responder('WiFi.h', { avr: '', esp32: 'ESPmDNS.h', esp8266: 'ESP8266mDNS.h', other: 'WiFiS3.h' });

/** Loads new programs over the network on a real board. There is nothing to load here. */
class Updater {
  name = '';
  begun = false;
}
/** The object itself, so that calls can hang on each other: `ArduinoOTA.onStart(...).onEnd(...)`. */
class Self extends Ref {
  constructor(o: object) {
    super([o], 0);
  }
}
const OTA_CLASS: LibClass = {
  make: {},
  methods: {
    'void begin(bool mdns = true)': (m: Machine, o: Updater) => {
      o.begun = true;
      if (o.name) hostOf(m).local = o.name;
      m.world.note('ota', 'ArduinoOTA gerçek kartta programı kablosuz yükler. Burada yükleme olmaz, programın geri kalanı çalışır.', 'ArduinoOTA loads a program without a cable on a real board. Nothing is loaded that way here, and the rest of the program works.');
    },
    'void end()': (_m: Machine, o: Updater) => void (o.begun = false),
    'void handle()': (m: Machine) => takes(m, 50, 10),
    'ArduinoOTAClass& setHostname(text name)': (_m: Machine, o: Updater, name: string) => ((o.name = name), new Self(o)),
    'String getHostname()': (_m: Machine, o: Updater) => o.name,
    'ArduinoOTAClass& setPassword(text password)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& setPasswordHash(text password)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& setPort(uint16_t port)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& setRebootOnSuccess(bool on)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& setMdnsEnabled(bool on)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& onStart(function run)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& onEnd(function run)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& onProgress(function run)': (_m: Machine, o: Updater) => new Self(o),
    'ArduinoOTAClass& onError(function run)': (_m: Machine, o: Updater) => new Self(o),
    'int getCommand()': () => 0,
  },
};
export const OTA: Library = {
  classes: { ArduinoOTAClass: OTA_CLASS },
  objects: { ArduinoOTA: ['ArduinoOTAClass', () => new Updater()] },
  constants: { U_FLASH: 0, U_FS: 100, U_SPIFFS: 100 },
  code: 'enum ota_error_t { OTA_AUTH_ERROR, OTA_BEGIN_ERROR, OTA_CONNECT_ERROR, OTA_RECEIVE_ERROR, OTA_END_ERROR };',
  instead: { avr: '' },
};
