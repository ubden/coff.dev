import type { Item } from '@coff/catalog';
import { clock, hostOf, noInternet, orAtHome } from '../../libraries/net-base.ts';
import { wayOut } from '../../libraries/net-why.ts';
import type { Net } from '../../net.ts';
import type { Host } from '../../net-way.ts';
import type { Runner } from '../runner.ts';
import { hinted, IMPORT_ERROR, OS_ERROR } from '../value.ts';
import { core, failed, familyOf } from './board.ts';

/** What the modules about WiFi share. The network itself is the same one as for Arduino programs: ../../net.ts. */

export const netOf = (m: Runner): Net => m.world.net;
export const host = (m: Runner): Host => hostOf(core(m));
/** Second of the circuit in which the program is. */
export const at = (m: Runner): number => clock(core(m));

/** The firmware of a board without a radio has none of these modules. */
export function needsRadio(m: Runner | undefined, name: string): void {
  const item = (m?.world as { item?: Item } | undefined)?.item;
  if (!item || item.features?.some((f) => f.what === 'wifi')) return;
  hinted(IMPORT_ERROR, `Bu kartta WiFi yok, bu yüzden ${name} modülü de yok. Adında W olan Pico'yu ya da ESP32 ve ESP8266 taşıyan bir kart seç.`, `This board has no WiFi and so no module ${name}. Choose the Pico with a W in its name, or a board with an ESP32 or ESP8266.`, `no module named '${name}'`);
}

/** Letters whose number is a byte, as the network carries them. */
export const toChars = (bytes: Uint8Array): string => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
};
export const toBytes = (chars: string): Uint8Array => Uint8Array.from(chars, (c) => c.charCodeAt(0));

/** Says why nothing goes out, when the board is in no network. True when it is in one. */
export function online(m: Runner): boolean {
  netOf(m).tend(at(m));
  const { networks, wish } = host(m);
  if (networks.length) return true;
  const { words } = netOf(m);
  if (!wish) m.world.note('no network', `Kart henüz bir ağda değil. Önce bağlan: wlan = network.WLAN(network.STA_IF), wlan.active(True), wlan.connect("${words.name}", "${words.password}")`, `The board is in no network yet. Join one first: wlan = network.WLAN(network.STA_IF), wlan.active(True), wlan.connect("${words.name}", "${words.password}")`);
  else if (wish.standing === 'trying') m.world.note('too early', 'Program WiFi bağlanmadan önce ağa bir şey gönderdi. Bağlanmasını bekle: while not wlan.isconnected(): time.sleep(1)', 'The program sent something before the WiFi was connected. Wait for it: while not wlan.isconnected(): time.sleep(1)');
  return false;
}

/** The address behind a name. Real boards give this number too when there is no network or no such name. */
export function lookup(m: Runner, name: string): string {
  if (name === '' || name === '0.0.0.0') return '0.0.0.0';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return name;
  if (!online(m)) nowhere(m);
  const ip = netOf(m).resolve(host(m), name, at(m));
  if (ip !== undefined) return ip;
  unknown(m, name);
  return nowhere(m, name);
}
/** The error of a real board when it finds no address for a name, or has no network to ask in. On an ESP32 it is the number of lwIP, EAI_FAIL. */
export const nowhere = (m: Runner, name?: string): never => {
  const number = familyOf(m) === 'esp32' ? -202 : -2;
  return name === undefined
    ? hinted(OS_ERROR, 'Kart bir ağda değil, bu yüzden istek hiçbir yere gidemedi. Önce WiFi bağlanmalı.', 'The board is in no network, so the request could not go anywhere. The WiFi has to be connected first.', number)
    : hinted(OS_ERROR, `"${name}" için bir adres bulunamadı.`, `No address was found for "${name}".`, number);
};
export function unknown(m: Runner, name: string): void {
  if (/\.local$/i.test(name)) m.world.note(`name ${name}`, `"${name}" adında bir kart bu ağda yok. O kartın programında network.hostname("${name.replace(/\.local$/i, '')}") yazıyor mu, kart ağa bağlı mı?`, `No board in this network is called "${name}". Does its program say network.hostname("${name.replace(/\.local$/i, '')}"), and has it joined?`);
  else noInternet(core(m), name);
}

/** Nobody answered at an address. */
export function unreachable(m: Runner, why: 'lost' | 'refused', ip: string, port: number): never {
  const me = host(m);
  const net = netOf(m);
  // On the internet: what stood in the way has been said already.
  if (net.open(me) && net.outside(me, ip)) return failed(m, 'ECONNABORTED', `${net.far!.nameOf(ip)} adresine bağlanılamadı. Nedeni mesajlarda yazıyor.`, `There was no connection to ${net.far!.nameOf(ip)}. The messages say why.`);
  if (net.wayOut(me) === 'page' && ip === me.link!.to.gateway) {
    wayOut(m.world, me, 'internet');
    return failed(m, 'ECONNRESET', 'Ağın karşılama sayfası yolu kesiyor.', 'The welcome page of the network stands in the way.');
  }
  const own = me.networks.some((n) => me.at(n) === ip);
  if (own && why === 'refused')
    return failed(m, 'ECONNRESET', `${ip} bu kartın kendi adresi. Öteki kartın adresini o kartta print(wlan.ifconfig()[0]) ile öğren.`, `${ip} is the address of this board itself. Find the address of the other board with print(wlan.ifconfig()[0]) there.`);
  if (why === 'refused')
    return failed(m, 'ECONNRESET', `${ip} adresinde biri var, ama ${port} numaralı kapıda dinlemiyor. O kartın programı bu kapıyı açıyor mu?`, `There is somebody at ${ip}, but nobody listens at port ${port}. Does the program of that board open this port?`);
  if (net.outside(me, ip)) noInternet(core(m), ip);
  const [tr, en] = orAtHome(m.world, ip);
  return failed(m, 'ECONNABORTED', `Bu ağda ${ip} adresinde kimse yok. Öteki kartın adresini o kartta print(wlan.ifconfig()[0]) ile öğren.${tr}`, `Nobody in this network has the address ${ip}. Find the address of the other board with print(wlan.ifconfig()[0]) there.${en}`);
}
/** Seconds until a board gives up on an address that nobody has. A real one keeps trying for much longer. */
export const PATIENCE = 5;
