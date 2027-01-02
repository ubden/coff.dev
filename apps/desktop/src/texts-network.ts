import type { Text } from '@coff/catalog';
import type { FarTrouble, Standing } from '@coff/sketch';
import { t } from './texts.ts';

/** Words of the window that shows the network. {…} is put in by the app. */
export const N = {
  title: t('Ağ', 'Network'),
  hint: t('Kim hangi ağda, hangi paketler gidip geliyor; internete ve gerçek cihazlara açılan yollar', 'Who is in which network, which packets come and go, and the ways to the internet and to real devices'),
  close: t('Ağ penceresini kapat', 'Close the network window'),
  noPower: t('Ağ, devre çalışınca kurulur. Önce elektrik ver.', 'The network starts when the circuit runs. Switch the power on first.'),
  power: t('Elektrik ver', 'Power on'),

  // Who is connected
  who: t('Kim bağlı', 'Who is here'),
  nobody: t('Hiçbir kart WiFi kullanmıyor. Programda WiFi.begin(...) ya da WiFi.softAP(...) olunca kart burada görünür.', 'No board uses WiFi. One appears here as soon as its program runs WiFi.begin(...) or WiFi.softAP(...).'),
  ready: t('Masada modem yok, bu yüzden laboratuvarın hazır ağı var: adı "{name}", parolası "{password}". Kendi ağını kurmak için masaya bir WiFi modemi koy.', 'There is no router on the desk, so the lab has a ready network: it is called "{name}" and its password is "{password}". To build your own, put a WiFi router on the desk.'),
  putRouter: t('Masaya modem koy', 'Put a router on the desk'),
  channel: t('kanal {n}', 'channel {n}'),
  open: t('parolasız', 'no password'),
  locked: t('parolalı', 'with a password'),
  hidden: t('gizli ad', 'hidden name'),
  online: t('internete çıkar', 'leads to the internet'),
  offline: t('internet yok', 'no internet'),
  portal: t('karşılama sayfalı', 'with a welcome page'),
  unplugged: t('fişi çekik', 'unplugged'),
  gateway: t('adresi {ip}', 'address {ip}'),
  empty: t('Bu ağda kimse yok.', 'Nobody is in this network.'),
  outside: t('Ağa giremeyenler', 'Not in a network'),
  name: t('Ad', 'Name'),
  address: t('Adres', 'Address'),
  mac: t('MAC', 'MAC'),
  signal: t('Sinyal', 'Signal'),
  opened: t('bu ağı açtı', 'opened this network'),
  strong: t('güçlü', 'strong'),
  good: t('iyi', 'good'),
  weak: t('zayıf', 'weak'),
  faint: t('neredeyse hiç', 'hardly any'),
  phone: t('Telefon', 'Phone'),
  computer: t('Bu bilgisayar', 'This computer'),
  wants: t('"{name}" ağını istiyor', 'wants the network "{name}"'),

  // Packets
  packets: t('Paketler', 'Packets'),
  noPackets: t('Henüz paket yok. Bir kart ağa girince ilk paketler burada görünür.', 'No packets yet. The first ones appear here when a board joins a network.'),
  noneLike: t('Bu süzgeçten geçen paket yok.', 'No packet passes this filter.'),
  all: t('Hepsi', 'All'),
  filter: t('Süz: ad, adres ya da söz', 'Filter: name, address or words'),
  kinds: t('Paket türü', 'Kind of packet'),
  live: t('Canlı', 'Live'),
  toList: t('Listeye dön', 'Back to the list'),
  clear: t('Listeyi boşalt', 'Empty the list'),
  savePackets: t('Kaydet (.pcap)', 'Save (.pcap)'),
  savePacketsHint: t('Listede görünen paketleri bir dosyaya kaydeder. Wireshark bu dosyayı açar.', 'Saves the packets of the list as a file. Wireshark opens it.'),
  pick: t('Bir pakete tıkla: kimden kime gittiği ve her baytı burada görünür.', 'Click a packet: this shows who sent it to whom, and every byte of it.'),
  everybody: t('herkes', 'everybody'),
  from: t('Gönderen', 'From'),
  to: t('Alan', 'To'),
  packetNo: t('{n}. paket, {at} saniye, {size} bayt', 'Packet {n}, second {at}, {size} bytes'),
  layers: t('Zarf içinde zarf: her katman kendi başlığını ekler.', 'Envelopes in envelopes: each layer adds a header of its own.'),
  content: t('içerik', 'content'),
  moreBytes: t('ve {n} bayt daha', 'and {n} more bytes'),

  // Internet
  internet: t('İnternet', 'Internet'),
  isShut: t('Bu proje için internet kapalı.', 'The internet is shut for this project.'),
  isOpen: t('Bu proje için internet açık.', 'The internet is open for this project.'),
  openIt: t('İnterneti aç', 'Open the internet'),
  shutIt: t('İnterneti kapat', 'Shut the internet'),
  means: t('Açarsan bu projedeki programlar gerçek sitelere istek gönderir. O siteler internet adresini görür ve programın gönderdiği her şeyi alır. Proje başkasındansa önce programını oku.', 'If you open it, the programs of this project send requests to real sites. Those sites see your internet address and get everything that the program sends. If the project comes from somebody else, read its program first.'),
  limits: t('Yalnız HTTP, HTTPS ve MQTT geçer. Evindeki cihazlara sen izin vermeden gidilmez. Başka bir proje açınca kendiliğinden kapanır.', 'Only HTTP, HTTPS and MQTT pass. Nothing goes to devices in your home unless you allow it. It shuts by itself when another project is opened.'),
  again: t('Program isteğini yalnız başta gönderiyorsa onu baştan başlat.', 'If the program only asks at its start, start it again.'),
  cors: t('Tarayıcı, başka bir sitenin cevabını ancak o site izin verirse gösterir (CORS). Cevap gelmezse sebebi çoğu zaman budur; gerçek kartta böyle bir sınır yoktur.', 'A browser shows the answer of another site only if that site agrees (CORS). When no answer comes, this is mostly why. A real board has no such limit.'),
  corsShell: t('http adresleri sınırsız çalışır. https adreslerinde cevabı tarayıcının kuralı (CORS) engelleyebilir; gerçek kartta böyle bir sınır yoktur.', 'Addresses with http work without limits. With https a rule of browsers (CORS) may keep the answer back. A real board has no such limit.'),
  shutForNew: t('Yapay zekâ programı değiştirdi, bu yüzden internet yolu kapandı. Programı oku, istersen Ağ penceresinden yeniden aç.', 'The assistant changed a program, so the way to the internet was shut. Read the program, and open the way again in the Network window if you like.'),
  asked: t('Programların istediği adresler', 'Addresses that the programs asked for'),
  noneAsked: t('Programlar henüz hiçbir adres istemedi.', 'The programs have not asked for any address yet.'),
  stayed: t('İnternet kapalıyken bu isteklerin hiçbiri bilgisayardan çıkmadı.', 'While the internet was shut, none of these requests left the computer.'),
  times: t('{n} kez', '{n} times'),
  waits: t('bekliyor', 'on its way'),
  done: t('oldu', 'done'),
  answered: t('cevap geldi ({n})', 'answered ({n})'),
  allow: t('İzin ver', 'Allow'),
  allowHint: t('Yalnız kendi cihazınsa izin ver.', 'Only allow a device of your own.'),
  allowed: t('Evinde izin verdiğin adresler', 'Addresses in your home that you allowed'),
  forbid: t('İzni kaldır', 'Take back'),

  // The page of a board in the browser
  page: t('Tarayıcıda aç', 'In the browser'),
  pageShell: t('Bir web sayfası bilgisayarında kapı açamaz, bu yüzden kartın sayfasını gerçek tarayıcıda açmak yalnız kurulan Coff.dev programında olur. Burada sayfayı masanın telefonunda açabilirsin: kartı ya da modemi seç, telefon onun bilgilerinin arasında görünür.', 'A web page cannot open a door on your computer, so only the Coff.dev program that you install can show the page of a board in the real browser. Here you can open it on the phone of the desk: pick the board or the router, and the phone appears among its details.'),
  pageNone: t('Sayfa açan bir kart yok. Program server.begin() satırına gelince kart burada görünür.', 'No board serves a page. One appears here as soon as its program has reached server.begin().'),
  pagePick: t('Hangi kartın sayfası bu bilgisayarın tarayıcısında açılsın?', 'Which board should show its page in the browser of this computer?'),
  pageOpen: t('Kapıyı aç', 'Open the door'),
  pageOpening: t('Açılıyor…', 'Opening…'),
  pageShow: t('Tarayıcıda göster', 'Show in the browser'),
  pageCopy: t('Adresi kopyala', 'Copy the address'),
  pageShut: t('Kapıyı kapat', 'Shut the door'),
  pageOwn: t('Bu adresi yalnız bu bilgisayar açabilir. Devre durunca kapanır.', 'Only this computer can open this address. It closes when the circuit stops.'),
  pageLan: t('Aynı ağdaki her telefon ve bilgisayar bu adresi açabilir. Devre durunca kapanır.', 'Every phone and computer in the same network can open this address. It closes when the circuit stops.'),
  pagePhone: t('Aynı ağdaki telefonum da açabilsin', 'My phone in the same network may open it too'),
  doorNo: t('Kapı açılamadı. Güvenlik duvarı engelliyor olabilir.', 'The door could not be opened. A firewall may keep it shut.'),
  doorLan: t('Bu bilgisayar bir ev ağında değil, bu yüzden telefon buraya ulaşamaz.', 'This computer is in no home network, so a phone cannot reach it.'),
  doorMany: t('Aynı anda en çok 8 kapı açık olabilir.', 'At most 8 doors can be open at the same time.'),

  // What the real browser shows when there is no page
  sayPaused: t('Devrenin zamanı duruyor. Coff.dev’de devam ettir, sayfa kendiliğinden gelir.', 'The time of the circuit stands still. Let it go on in Coff.dev, and the page comes by itself.'),
  sayGone: t('Kart şu anda hiçbir ağda değil. Ağa girince sayfa kendiliğinden gelir.', 'The board is in no network right now. The page comes by itself when it has joined one.'),
  sayRefused: t('Kart orada, ama bu kapıda sayfa açmıyor. Programda server.begin() var mı?', 'The board is there, but it serves no page here. Does the program have server.begin()?'),
  sayEmpty: t('Kart bağlantıyı tek kelime etmeden kapattı. Program bu istek için server.send(...) çalıştırıyor mu?', 'The board closed the connection without a word. Does the program run server.send(...) for this request?'),
  sayLate: t('Kart yanıt vermedi. loop() içinde server.handleClient() var mı?', 'The board did not answer. Is server.handleClient() in loop()?'),
  sayBroken: t('Gelen yanıt bir web sayfası değil. Yanıt "HTTP/1.1 200 OK" ile başlamalı.', 'What came is no web page. An answer has to start with "HTTP/1.1 200 OK".'),
  sayOther: t('Karta ulaşılamadı.', 'The board could not be reached.'),

  // A device of the person
  device: t('Ağdaki cihazım', 'My device'),
  devShell: t(
    'Bir web sayfası evindeki cihazlara ulaşamaz, bu yüzden bu bölüm yalnız kurulan Coff.dev programında çalışır. Kartını USB kablosuyla buradan da bağlayabilirsin: üstteki "Kartını bağla" düğmesi.',
    'A web page cannot reach devices in your home, so this part only works in the Coff.dev program that you install. A board on the USB cable works here too: the button "Connect your board" at the top.',
  ),
  devWhat: t('Cihaz', 'Device'),
  devAddress: t('Adresi', 'Its address'),
  devUser: t('Kullanıcı adı', 'User name'),
  devPassword: t('Parolası', 'Its password'),
  devIfAny: t('{what} (varsa)', '{what} (if it has one)'),
  devConnect: t('Bağlan', 'Connect'),
  devConnecting: t('Bağlanıyor…', 'Connecting…'),
  devLeave: t('Bağlantıyı kes', 'Disconnect'),
  devNothing: t('Coff.dev ağında hiçbir şey aramaz. Adresi sen yazarsın, yalnız o cihaza gidilir ve parola kaydedilmez.', 'Coff.dev searches for nothing in your network. You type the address, only that device is asked, and the password is not kept.'),
  devUntried: t('Burası yeni: henüz gerçek bir cihazla denenmedi.', 'This is new: it has not been tried with a real device yet.'),
  devAddressBad: t('Bu bir adres değil. Örnek: 192.168.1.20', 'This is no address. An example: 192.168.1.20'),
  devPasswordShort: t('Parola en az 8 işaret olmalı. Programa ya da Python dosyasına yazdığın parolanın aynısı.', 'The password needs at least 8 signs. It is the same one as in your program or in the Python file.'),
  devSaveLibrary: t('CoffLink.zip dosyasını kaydet', 'Save CoffLink.zip'),
  devSavePython: t('coff_link.py dosyasını kaydet', 'Save coff_link.py'),
  devBoard: t('Programına CoffLinkWiFi satırlarını ekle ve karta yükle. Adresi seri monitöre yazar: ESP32, ESP8266 ve Pico W.', 'Add the lines of CoffLinkWiFi to your program and upload it. It writes its address to the serial monitor: ESP32, ESP8266 and Pico W.'),
  devPi: t('Dosyayı Raspberry Pi’ye kopyala ve orada çalıştır: python3 coff_link.py. Bir parola sorar ve adresini yazar. Pinlere yalnız bakar, onları değiştirmez.', 'Copy the file to the Raspberry Pi and start it there: python3 coff_link.py. It asks for a password and writes its address. It only looks at the pins and never changes them.'),
  devPins: t('Bağlanınca pinler, USB kablosundaki gibi çizimde görünür.', 'Once connected, the pins show up in the drawing, as with the USB cable.'),
  devHome: t('Işıklarını, düğmelerini ve ölçtüğü değerleri burada görürsün. Yalnız sen tıklayınca açılıp kapanır.', 'You see its lights, switches and values here. They only switch when you click.'),
  devAsking: t('Cihaza soruluyor…', 'Asking the device…'),
  devEmpty: t('Cihaz cevap verdi, ama gösterecek bir şeyi yok.', 'The device answers, but it has nothing to show.'),
  devOn: t('açık', 'on'),
  devOff: t('kapalı', 'off'),
  devLevel: t('{name}: parlaklık', '{name}: brightness'),
  copyLines: t('Satırları kopyala', 'Copy the lines'),
} satisfies Record<string, Text>;

/** Things that people connect, in the order of the list. */
export const DEVICES = {
  board: t('Kartım (CoffLink, WiFi ile)', 'My board (CoffLink over WiFi)'),
  pi: t('Raspberry Pi', 'Raspberry Pi'),
  wled: t('WLED ışık', 'WLED light'),
  tasmota: t('Tasmota cihazı', 'Tasmota device'),
  esphome: t('ESPHome cihazı', 'ESPHome device'),
} satisfies Record<string, Text>;
export type DeviceKind = keyof typeof DEVICES;

/** Why a device of the person did not answer. */
export const DEVICE_WHY = {
  cancelled: t('İzin vermedin, bu yüzden cihaza gidilmedi.', 'You did not allow it, so the device was not asked.'),
  local: t('Bu adres için izin yok. Yeniden bağlan ve izin ver.', 'This address is not allowed. Connect again and allow it.'),
  name: t('Bu adı kimse tanımıyor. Adresi sayılarla yaz, örneğin 192.168.1.20.', 'Nobody knows this name. Write the address in numbers, for example 192.168.1.20.'),
  door: t('Bu kapıya gidilmez.', 'There is no way to this port.'),
  failed: t('Cihaza ulaşılamadı. Açık mı, aynı ağda mı, adresi doğru mu?', 'The device was not reached. Is it on, in the same network, and is the address right?'),
  many: t('Çok fazla bağlantı açık. Biraz sonra yeniden dene.', 'Too many connections are open. Try again in a moment.'),
  password: t('Parola uymadı.', 'The password does not fit.'),
  other: t('Cevap veren cihaz bu türden değil. Listeden doğru olanı seç.', 'The device that answers is of another kind. Choose the right one in the list.'),
  late: t('Cihaz bağlantıyı aldı, ama cevap vermedi.', 'The device took the call but did not answer.'),
  large: t('Cevap çok büyük.', 'The answer is too big.'),
  taken: t('Karta başka bir bilgisayar bağlı. Aynı anda yalnız biri bağlanabilir.', 'Another computer is connected to the board. Only one at a time can be.'),
  false: t('Cihaz parolayı kendisi bilmiyor. Bu senin kartın olmayabilir, bu yüzden bağlantı kesildi.', 'The device does not know the password itself. It may not be your board, so the connection was closed.'),
} satisfies Record<string, Text>;

/** How somebody stands who is in no network. */
export const STANDS: Record<Standing, Text> = {
  idle: t('ağ aramıyor', 'looks for none'),
  trying: t('bağlanıyor', 'connecting'),
  joined: t('bağlı', 'connected'),
  missing: t('ağ bulunamadı', 'network not found'),
  refused: t('ağa alınmadı', 'not let in'),
  lost: t('ağ kayboldu, aranıyor', 'lost the network, looking for it'),
};
export const REFUSED: Record<'password' | 'list' | 'full', Text> = {
  password: t('parola yanlış', 'wrong password'),
  list: t('MAC adresi listede yok', 'MAC address not on the list'),
  full: t('ağda yer yok', 'network is full'),
};

/** Why a request did not work, in a few words. The long ones stand beside the program. */
export const WHY: Record<FarTrouble, Text> = {
  shut: t('internet kapalı', 'internet is shut'),
  local: t('evindeki bir adres', 'an address in your home'),
  many: t('çok sık istek', 'too many requests'),
  moved: t('başka yere yönlendiriyor', 'sends on to another address'),
  page: t('tarayıcı göstermedi (CORS)', 'the browser kept it back (CORS)'),
  plain: t('bu sayfadan http olmaz', 'no http from this page'),
  large: t('çok büyük', 'too big'),
  late: t('cevap gelmedi', 'no answer'),
  failed: t('ulaşılamadı', 'not reached'),
  door: t('bu kapıya gidilmez', 'no way to this port'),
  speech: t('web isteği değil', 'no web request'),
};
