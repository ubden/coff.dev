import type { World } from '../machine.ts';
import { HOME_NAME, HOME_PASSWORD, Router, type Host, type Standing } from '../net.ts';
import { HEARS, JOINS } from '../net-points.ts';
import { fromBytes } from '../lex.ts';

/** The program gave the board an address that belongs to another network. */
export function misfit(world: World, host: Host): void {
  const base = host.link!.to.gateway.replace(/\d+$/, '');
  if (!host.link!.ip.startsWith(base)) world.note('config', `${host.link!.ip} adresi bu ağa uymuyor, karta kimse ulaşamaz. Buradaki adresler ${base}2 ile ${base}254 arasındadır.`, `The address ${host.link!.ip} does not belong to this network, so nobody can reach the board. The addresses here go from ${base}2 to ${base}254.`);
}

/** What the lab says about a network that a board joined or did not join. Programs in C++ and in Python get the same words. */
export function explainJoin(world: World, host: Host, how: Standing, wanted: string): void {
  const { net } = world;
  const name = fromBytes(wanted);
  const note = (key: string, tr: string, en: string) => world.note(key, tr, en);
  if (how === 'joined') {
    if (host.link) misfit(world, host);
    if (host.link?.to.like && !net.routers.length) note('adopted', `Bu laboratuvarın ev ağı, programın çalışsın diye "${name}" adını da kabul etti. Gerçek kartta yakında gerçekten bu adda bir ağ olmalı ve parolası da doğru yazılmalı.`, `The home network of this lab also took the name "${name}", so that your program runs. With a real board there has to be a network with this name nearby, and the password has to be right.`);
    return;
  }
  // The box on the desk that was meant, whether the board hears it or not.
  const box = net.routers.find((r) => r.name === wanted);
  const near = net.points().find((p) => p.name.toLowerCase() === wanted.toLowerCase() && p.host !== host);
  if (how === 'lost') {
    if (!(host.left instanceof Router)) return;
    if (!host.left.plugged) note('box off', `"${name}" modeminin fişi çekildi, kart bağlantıyı kaybetti. Fişi takılınca kart yeniden bağlanmayı dener.`, `The router "${name}" was unplugged, so the board lost the connection. It tries to join again once the router is back.`);
    else note('box far', `Kart "${name}" ağını kaybetti: sinyal çok zayıf. Kartı modeme yaklaştır, aradaki duvarları azalt ya da aynı adı taşıyan ikinci bir modem koy.`, `The board lost the network "${name}": the signal is too weak. Move the board closer, take away walls, or add a second router with the same name.`);
    return;
  }
  if (how === 'missing') {
    if (near && near.name !== wanted) return note(`missing ${name}`, `"${name}" bulunamadı, ama "${fromBytes(near.name)}" var. Büyük ve küçük harfler ağ adında farklıdır.`, `"${name}" was not found, but there is "${fromBytes(near.name)}". Capital and small letters are different in the name of a network.`);
    if (box && !box.plugged) return note('box off', `"${name}" modeminin fişi çekili, ağ bu yüzden yok.`, `The router "${name}" is unplugged, so there is no network.`);
    if (box && net.channelFor(host, box) === undefined) return note('box band', `"${name}" yalnız 5 GHz yayıyor. Bu kart yalnız 2,4 GHz duyar. Modemin ayarından 2,4 GHz ya da "İkisi birden" seç.`, `"${name}" only sends at 5 GHz. This board only hears 2.4 GHz. Choose 2.4 GHz or "Both" in the settings of the router.`);
    if (box) {
      const rssi = Math.round(net.signal(host, box));
      return note('box weak', `"${name}" çok uzakta: sinyal ${rssi} dBm. Kart bağlanmak için en az ${JOINS} dBm ister${rssi < HEARS ? ', bu sinyali hiç duymaz' : ''}. Kartı yaklaştır.`, `"${name}" is too far away: the signal is ${rssi} dBm. A board needs ${JOINS} dBm or more to join${rssi < HEARS ? ' and does not hear this one at all' : ''}. Move it closer.`);
    }
    if (net.routers.length) {
      const names = [...new Set(net.routers.filter((r) => !r.hidden).map((r) => `"${fromBytes(r.name)}"`))].join(', ');
      return note(`missing ${name}`, `"${name}" adında bir ağ burada yok. Masadaki modemler: ${names || 'adlarını göstermiyorlar'}. Programa bunlardan birinin adını ve parolasını yaz.`, `There is no network called "${name}" here. The routers on the desk: ${names || 'they hide their names'}. Write the name and the password of one of them into the program.`);
    }
    return note(`missing ${name}`, `"${name}" adında bir ağ burada yok. Bu laboratuvar evindeki gerçek ağı bilmez. Burada ev ağının adı "${HOME_NAME}", parolası "${HOME_PASSWORD}". Gerçek karta yüklerken kendi ağının adını yaz.`, `There is no network called "${name}" here. This lab does not know the real one in your home. Here the home network is called "${HOME_NAME}" and its password is "${HOME_PASSWORD}". Write the name of your own network when you load the program onto a real board.`);
  }
  if (how !== 'refused') return;
  if (host.wish?.why === 'list') return note('box list', `"${name}" modemi yalnız listesindeki MAC adreslerini kabul eder, bu kart listede yok. Kartın adresi ${host.mac}. Modemin ayarına ekle.`, `The router "${name}" only takes the MAC addresses on its list, and this board is not on it. The address of the board is ${host.mac}. Add it in the settings of the router.`);
  if (host.wish?.why === 'full') return note('full', `"${name}" ağında yer kalmadı: en çok ${near?.most ?? 4} cihaz girebilir.`, `There is no room left in the network "${name}": it takes ${near?.most ?? 4} devices.`);
  const right = near?.password ?? HOME_PASSWORD;
  if (near?.host) note('password', `"${name}" ağının parolası yanlış. Ağı açan kartın programındaki parolayı yaz.`, `The password for the network "${name}" is wrong. Write the one from the program of the board that opens it.`);
  else note('password', `"${name}" ağının parolası yanlış. Burada parola "${fromBytes(right)}".`, `The password for the network "${name}" is wrong. Here it is "${fromBytes(right)}".`);
}

/** What the page of a router, a router without internet or a wrong setting puts between this board and the world. True when nothing does. */
export function wayOut(world: World, host: Host, what: 'internet' | 'time' | 'mqtt', name = ''): boolean {
  const { net } = world;
  const how = net.wayOut(host);
  if (net.nameless(host, name)) {
    world.note('no names', `"${name}" adı bulunamadı. Program karta sabit bir adres verdi, ama adları kimin bildiğini (DNS) yazmadı. Ayara bir DNS adresi ekle, örneğin 8.8.8.8 ya da modemin adresi ${host.link!.to.gateway}.`, `The name "${name}" was not found. The program gave the board a fixed address, but it did not say who knows names (DNS). Add a DNS address to that setting, such as 8.8.8.8 or that of the router, ${host.link!.to.gateway}.`);
    return false;
  }
  if (how === 'yes') return true;
  if (!host.link) return false;
  const slip = net.astray(host);
  if (slip === 'address') return misfit(world, host), false;
  if (slip) return world.note('gateway', `Programdaki ağ geçidi ${host.ways!.gateway || 'boş'}, ama bu ağın geçidi ${host.link.to.gateway}. Kart bu yüzden internete çıkamıyor.`, `The gateway in the program is ${host.ways!.gateway || 'empty'}, but in this network it is ${host.link.to.gateway}. That is why the board does not get to the internet.`), false;
  const box = host.link.to instanceof Router;
  if (how === 'page') world.note('portal', `"${fromBytes(host.link.to.name)}" ağında bir karşılama sayfası var: kart o sayfada kabul edene kadar internet açılmaz. Sayfa http://${host.link.to.gateway}/ adresinde, kabul için /accept adresine POST gönderilir.`, `The network "${fromBytes(host.link.to.name)}" has a welcome page: there is no internet until the board accepts there. The page is at http://${host.link.to.gateway}/, and a POST to /accept says yes.`);
  else if (box) world.note('box internet', `"${fromBytes(host.link.to.name)}" modeminde internet yok. Modemin ayarından açabilirsin.`, `The router "${fromBytes(host.link.to.name)}" has no internet. You can switch it on in its settings.`);
  else if (what === 'time') world.note('time home', 'Saat bilgisi yalnız ev ağından gelir. Başka bir kartın açtığı ağda internet saati olmaz.', 'The time only comes over the home network. The network of another board has no clock from the internet.');
  else if (what === 'mqtt') world.note('mqtt home', 'MQTT sunucusuna yalnız ev ağından ulaşılır. Kart başka bir ağda.', 'The MQTT server can only be reached from the home network. The board is in another one.');
  return false;
}
