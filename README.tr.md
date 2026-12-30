# Coff.dev

Windows, macOS ve Linux için açık kaynak elektronik laboratuvarı. Gerçek kartları ve parçaları yerleştir, kablola, kodunu yaz, devreyi çalıştır ve masandaki gerçek kartı bağla.

[English](README.md)

> **Durum: geliştirmenin başındayız.** Henüz indirilecek bir şey yok. "Bugün ne çalışıyor" bölümü gerçek durumu yazar; "Ne yapıyoruz" bölümündekiler daha yapılacak.

## Bugün ne çalışıyor

Kaynaktan çalıştır ve tarayıcıda aç:

```sh
npm ci
npm run dev
```

- **Masa.** Kart ve parça yerleştir, bacakları breadboard'a tak, kablo çek, geri al, dosyaya kaydet. Aynı devre çizim olarak ya da 3D, koyu ya da açık renkte görünür.
- **Kablo denetimi.** Kısa devre, 3,3 V pine 5 V, unutulan direnç ya da GND, fazla akım: sen kablo çekerken veri sayfalarındaki değerlerden bulunur.
- **Program çalışır.** Arduino programını çizimin yanında yaz: renkli yazım, öneriler ve her komut için bir satır açıklama var. Çalıştırınca pinler devreye gerçek gerilim verir, `analogRead` onu okur, seri ekran seninle yazışır. Satır satır ilerlet, istediğin satırda durdur, değişkenleri izle. Hatalar sade sözlerle anlatılır.
- **MicroPython da çalışır.** ESP32, ESP8266 ve RP2040 taşıyan kartlarda: pinler, PWM, I2C, zamanlayıcılar, `_thread`, `asyncio`, dosyalar ve ekran, sensör, servo için bilinen modüller, `picozero` da içinde. Kartın verdiği hata mesajının yanında sade bir cümle durur.
- **Lab içinde WiFi.** Kart, yalnız Coff.dev içinde var olan bir ağa bağlanır. Sayfasını ekrandaki telefonda aç ya da iki kart birbirine haber yollasın. Program internete çıkmaz.
- **Kendi kartın için terminal.** Kartını tak, içinde hangi program olursa olsun yazdıklarını oku. Hattın hızını Coff.dev kendi bulur.
- **Kendi kartın, canlı.** Arduino programına iki satır ekle, kartı tak: pinleri çizimde yansın. Kütüphanesi [firmware/coff-link](firmware/coff-link) klasöründe. Gerçek kartla henüz denemedik; denersen bize yaz.
- **Ekranlar, sensörler ve motorlar bilinen kütüphaneleriyle çalışır.** Yazı ekranı, renkli ve dokunmatik ekran, e-kâğıt, renkli ışık, sayı göstergesi; sıcaklık, hareket, mesafe, ışık, ağırlık ve akım sensörleri; saat, tuş takımı, kart okuyucu, kumanda, servo, adım motoru ve küçük motorlar. Kaydırıcıyla sensörü ısıt, kumandaya bas, ekrana dokun; program bunu fark eder.
- **Elektrik ver.** Bütün devrenin gerilim ve akımları hesaplanır. Program yokken kartın pinlerini kendin açarsın. Düğmelere bas, potansiyometreyi çevir; LED'ler yansın, akım kablolarda aksın. Dirençsiz LED ve kısa devre sayılarla görünür.
- **Zaman akar.** Kondansatör dolar, pin `analogWrite` gibi açılıp kapanır, 555 yanıp söner, 4017 sayar, motor sürücü motoru iki yöne döndürür. Zamanı bin kat yavaşlatabilir ya da durdurabilirsin.
- **Robotlar.** İki dişli motoru olan bir devre tekerlek kazanır; duvarlı bir odada, çizgili bir pistte, lambaya ya da muma doğru yürür. Motorlar gerilimlerine göre döner; mesafe, çizgi, ışık ve alev sensörleri çevreyi fark eder. Robotu tutup taşı, kutuların yerini değiştir, kendi pistini çiz.
- **Ölçü aleti ve osiloskop.** Çizimdeki pinlere en çok üç uç tak; gerilimi, dalga şeklini, frekansı ve doluluk oranını gör.
- **Kendini anlatan parçalar.** Çizimdeki her pin ve entegre tıklanır. Sınırlar kaynağıyla yazar; doğrulanmayan değer "bilinmiyor" görünür.
- Her parça ve kart için **uyumluluk ve güç bütçesi**, kartlar tek tabloda yan yana.
- **Yanında götür.** Devreni PNG, SVG, PDF ya da her tarayıcıda açılan bir sayfa olarak al; malzeme listesi ve bağlantı tablosu hesap tablosunda açılır.
- **Wokwi devrelerini aç:** `diagram.json` dosyası ya da indirilen arşiv.
- **Araçlar:** LED direnci, direnç renkleri, gerilim bölücü, Ohm kanunu, pil ömrü, kondansatör kodu ve resmi ekran koduna çeviren dönüştürücü.
- **On kitte 53 ders.** Yedisi kart da program da istemez, ders sayfasında çalışır: yavaş sönen ışık, merdiven ışığı, yürüyen ışık, iki yöne dönen motor. Beşinde bir robot araba kurulur, sonuncusu telefondan sürülür; üçünde tank, robot kol ve yürüyen robot, birinde renkleri ayıran bir konveyör, ikisinde hedefini bulan bir taret. Hepsi ESP32'li beş ders daha var: labirentten çıkan, iki tekerlek üstünde dengede duran, iki ve altı bacakla yürüyen robotlar ve taş, kâğıt, makas oynayan bir el. Dördü ekranları anlatır: LCD ekranlı otopark bariyeri, dokunmatik ksilofon, renkli ekranda top oyunu ve elektriksiz de yazan e-kâğıt levha. Ötekiler Arduino Uno, ESP32 ve Raspberry Pi Pico içindir; devreleri kablo denetiminden geçer, programları Arduino IDE ya da MicroPython ile yüklenir. Hepsi kendi sayfasında çalışır.
- **Birine sor.** Devreni sınırları ve uyarılarıyla birlikte yazı olarak kopyala, bir arkadaşına ya da yapay zekâya yapıştır.
- **Arıza sözlüğü.** Gördüğün hata metnini yapıştır, ne yapacağını oku.

Arduino programını bir yorumlayıcı çalıştırır: sonuçlar gerçek karttakiyle aynıdır (örnekler g++ çıktısıyla karşılaştırılır), komutların süresi yaklaşıktır. MicroPython, 1.25 sürümü gibi davranır. Bluetooth Low Energy henüz yok. Katalogdaki 144 parçanın 78'inde çip, sensör ya da motor işini yapar; henüz yapmayanları ekran yazar. Kütüphaneleri, asıllarının herkese açık fonksiyonlarına bakarak biz yazdık; az kullanılan bir fonksiyon eksik olabilir.

## Ne yapıyoruz

- **Gerçek kart ve parçalar.** Gerçek ürünlerin çizimleri. Her pin ve entegre tıklanır; ne işe yaradığını, sınırlarını ve değerin kaynağını gösterir.
- **Gerçek devre.** Pinler, direnci olan birer gerilim kaynağıdır. Akım, kısa devre ve 5 V / 3,3 V hataları böylece görünür.
- **İnternetsiz çalışır.** Derleme ve simülasyon kendi bilgisayarında, hesap açmadan yapılır.
- **2D ve 3D.** Aynı proje masa üstü çizim ya da hareket eden bir robot olarak görünür.
- **Arıza bulma.** Kablo ya da kod hatasını gösteren kurallar, istersen yapay zekâ açıklaması.
- **Türkçe ve İngilizce** ilk günden.

## Nasıl yapılıyor

Arayüz React ve TypeScript ile yazılıyor; çizim PixiJS, 3D three.js kullanıyor. Simülasyon motoru Rust ile yazılacak, pencere Tauri ile açılacak. Birkaç açık kaynak mikrodenetleyici motoru tek bir arayüzün arkasında duracak; her kart ailesi kendisine en uygun olanı kullanacak.

## Depo

| Yol | İçinde |
|---|---|
| `apps/desktop/` | Arayüz |
| `packages/catalog/` | Parça biçimi, çizim, parça denetimi, arıza araması |
| `packages/project/` | Devreler: bağlantılar, kablo kuralları, güç bütçesi, dersler, kitler |
| `packages/sketch/` | Arduino ve MicroPython programları: okur, devrede çalıştırır |
| `packages/robot/` | Tekerlekli devre: nasıl yürüdüğü, sensörlerinin ne gördüğü |
| `packages/canvas/`, `packages/world3d/` | Çizim olarak ve 3D masa, robotun yürüdüğü yer |
| `firmware/` | Gerçek kartın pinlerini gösteren Arduino kütüphanesi |
| `boards/`, `parts/` | Her ürün için bir klasör: değerler, kaynaklar, çizim |
| `content/` | Dersler, kitler, arıza sözlüğü |
| `docs/` | [Parça dosyası](docs/item-format.md) ve [ders dosyası](docs/lesson-format.md) nasıl yazılır (İngilizce) |
| `data/` | Aday kart ve parçalar, henüz doğrulanmadı |
| `tools/` | Depo kuralları ve yardımcı betikler |

CI'ın koştuğu denetimler: `npm test`, `npm run typecheck` ve `npm run items`.

## Katkı

[CONTRIBUTING.md](CONTRIBUTING.md) dosyasına bak. Güvenlik sorunlarını [SECURITY.md](SECURITY.md) dosyasındaki yolla bildir. İkisinde de Türkçe bölüm var; Türkçe yazabilirsin.

## Lisans

| Ne | Lisans |
|---|---|
| Kod | [MIT](LICENSE-MIT) ya da [Apache-2.0](LICENSE-APACHE), seçim senin |
| Çizimler ve dersler | [CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt) |
| Pin ve parça verisi | [CC0 1.0](LICENSES/CC0-1.0.txt) |

Kart ve parça adları sahiplerine aittir. Yalnız bir çizimin ya da değerin hangi ürünü anlattığını belirtmek için kullanılır. Coff.dev'in bu şirketlerle bağı yoktur ve onların onayını taşımaz.

Yapan: Ubden®. İletişim: support@ubden.com
