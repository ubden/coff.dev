<div align="center">

<img src="docs/images/logo.png" width="96" alt="">

# Coff.dev

**Bilgisayarında bir elektronik laboratuvarı.** Gerçek kartları ve parçaları yerleştir, kablola, programını yaz, çalışmasını izle.

Windows, macOS, Linux · internetsiz çalışır · ücretsiz ve açık kaynak

**[Tarayıcında dene](https://ubden.github.io/coff.dev/demo/?lang=tr)** · [İndir](#indir) · [Neler yapar](#neler-yapar) · [Karşılaştır](#karşılaştırma) · [English](README.md)

<img src="docs/images/tour.tr.gif" width="960" alt="Renkli ekranda top oyunu, aynı devrenin 3D hâli, Arduino'nun yerine geçen ESP32-S3 ve altı bacakla yürüyen robot">

</div>

> **Bu bir önizleme.** Işıklar, ekranlar, motorlar, sensörler ve robotlar bugün çalışıyor. Masadaki gerçek bir kartla henüz hiçbir şey denenmedi; kurulum dosyaları da imzalı değil. Yanlış bir şey görürsen [bize yaz](https://github.com/ubden/coff.dev/issues).

## İndir

| Sistem | Paket |
|---|---|
| Windows 10 ve 11 | `Coff.dev_…_x64-setup.exe` |
| macOS 13.3 ve sonrası | Apple çipli Mac için `Coff.dev_…_aarch64.dmg`, Intel için `Coff.dev_…_x64.dmg` |
| Linux, x86-64, Ubuntu 22.04 ya da o kadar yeni bir sistem | `.AppImage`, `.deb` ya da `.rpm` |

Hepsi [sürümler sayfasında](https://github.com/ubden/coff.dev/releases). Sayfa boşsa ilk önizleme hazırlanıyor demektir; o zamana kadar [tarayıcında dene](https://ubden.github.io/coff.dev/demo/?lang=tr) ya da [kaynaktan çalıştır](#kaynaktan-çalıştır). winget ve Microsoft Store ilk önizlemeden sonra gelir.

- **Windows**, yayımcıyı tanımadığını söyleyen mavi bir pencere açabilir. "Ek bilgi", sonra "Yine de çalıştır" seç.
- **macOS** bir kez izin ister. Coff.dev'i aç, uyarıyı kapat; sonra Sistem Ayarları, Gizlilik ve Güvenlik bölümünde "Yine de Aç" seç.

Coff.dev yeni sürümü kendi bulur, neyin değiştiğini gösterir ve sen isteyince kurar. Açık projen sonra geri gelir. "Hakkında" sayfasından kapatabilirsin.

## İçinden görüntüler

<table>
<tr>
<td width="50%"><img src="docs/images/touch.tr.webp" alt="ESP32’ye bağlı dokunmatik ekranda sekiz renkli çubuk"><br><b>Dokunabildiğin ekranlar</b><br>Yazı ekranı, renkli, dokunmatik ve e-kâğıt. Program ne gönderirse onu görürsün.</td>
<td width="50%"><img src="docs/images/3d.tr.webp" alt="Değerleri küçük ekranında gösteren hava istasyonu, 3D"><br><b>Aynı devre, 3D</b><br>Çevirip masandakiyle karşılaştır. Ekran kartı yoksa işlemci çizer.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/blocks.tr.webp" alt="Arduino Uno programı, tam cümleli bloklar halinde"><br><b>İstersen blok, istersen metin</b><br>Parçalarının adıyla kurulmuş tam cümleler. İkisi de aynı programdır, aralarında gidip gelirsin.</td>
<td width="50%"><img src="docs/images/greenhouse.tr.webp" alt="Bitkili, pompalı ve çatı pencereli küçük sera, 3D"><br><b>Gündelik hayattan yerler</b><br>Sera, garaj, asansör ya da akvaryum: ona senin devren bakar.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/turret.tr.webp" alt="Gezen hedefe dönen taret"><br><b>Hedefini izleyen taret</b><br>Mesafe sensörleri hedefi görür, iki servo başı çevirir.</td>
<td width="50%"><img src="docs/images/conveyor.tr.webp" alt="Renkli küpleri kutulara ayıran konveyör"><br><b>Renkleri ayıran konveyör</b><br>Renk sensörü her küpe bakar, servolar kutusuna iter.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/kits.tr.webp" alt="Kitler ve parçaları"><br><b>Kitler ve örnekler</b><br>İlk ışıktan yürüyen robota, 17 kitte 907 örnek.</td>
<td width="50%"><img src="docs/images/parts.tr.webp" alt="Katalogdaki kartlar"><br><b>Kartlar ve parçalar</b><br>Her biri sınırlarıyla ve değerlerin kaynağıyla.</td>
</tr>
</table>

## Karşılaştırma

<picture>
<source media="(prefers-color-scheme: dark)" srcset="docs/images/compare.tr.dark.svg">
<img src="docs/images/compare.tr.light.svg" alt="Tarayıcı simülatörlerinin, çizim programlarının, SPICE programlarının ve Coff.dev’in yapabildikleri. Aynı tablo aşağıda yazıyla da var.">
</picture>

<details>
<summary>Tablonun yazılı hâli</summary>

| | Tarayıcı simülatörleri | Çizim programları | SPICE programları | Coff.dev |
|---|---|---|---|---|
| İnternetsiz ve hesapsız çalışır | Nadiren | Evet | Evet | Evet |
| Program çizimin içinde çalışır | Evet | Nadiren | Nadiren | Evet |
| Gerçek gerilim ve akım hesaplanır | Bazıları | Bazıları | Evet | Evet |
| Kablo hatasını bulur, nedenini söyler | Bazıları | Nadiren | Nadiren | Evet |
| Pinler sınırını ve kaynağını gösterir | Nadiren | Nadiren | Nadiren | Evet |
| Ekran, sensör ve motor karşılık verir | Evet | Nadiren | Nadiren | Evet |
| Bloklar ile metin aynı programdır | Bazıları | Nadiren | Yok | Evet |
| Arduino Uno'nun .hex dosyası çalışır | Bazıları | Nadiren | Nadiren | Evet |
| WiFi, MQTT ve Bluetooth evdeki gibi | Bazıları | Nadiren | Yok | Evet |
| 3D robot yürür, tutar, taşır | Nadiren | Yok | Yok | Evet |
| Kart değişince kablo ve kod da uyar | Nadiren | Nadiren | Nadiren | Evet |
| Programı gerçek kartına yükler | Bazıları | Bazıları | Nadiren | Yazıldı, denenmedi |
| Gerçek kartın pinleri çizimde yanar | Nadiren | Nadiren | Nadiren | Yazıldı, denenmedi |
| Frekans ve gürültü analizi | Nadiren | Nadiren | Evet | Evet |
| Baskı devre tasarımı | Nadiren | Bazıları | Bazıları | Yok |

</details>

## Neler yapar

**Kur**
- **213 kart ve 1720 parça**, hepsi gerçek ürün: Arduino, ESP32, Raspberry Pi, Pico, STM32, Teensy, micro:bit, Deneyap Kart, XIAO ve başkaları. Her pin ve entegre tıklanır, kendini anlatır. Sınırlar kaynağıyla yazar; doğrulanmayan değer "bilinmiyor" görünür.
- **Tek adımda başka kart.** Arduino'nun yerine ESP32 koy: kablolar aynı işi yapan pinlere geçer, program uyar, yeni kart istiyorsa 5 V'luk sinyale iki direnç eklenir.
- **Derli toplu kablolar.** İster sarksınlar, ister düz çizgilerle parçaların çevresinden dolaşıp yan yana dursunlar. Bir çizgiyi ya da köşeyi istediğin yere çek.
- **Hatalar sen kablo çekerken bulunur:** kısa devre, 3,3 V pine 5 V, unutulan direnç ya da GND, fazla akım.

**Çalıştır**
- **Arduino ve MicroPython** programları devrede çalışır. Yazarken öneri gelir, istersen satır satır ilerlersin, hatalar sade sözlerle anlatılır. MicroPython'un komut satırı (`>>>`) da var: Ctrl+C ile programı durdurup karta değişkenlerinde ne olduğunu sorabilirsin.
- **Birkaç dosyalı programlar.** Sekmeli Arduino programları, başlık ve `.cpp` dosyaları, kendi modüllerinle MicroPython. Hazır gelmeyen bir kütüphane, Arduino’nun ve MicroPython’un açık listelerinde adıyla bulunur ve gerektirdikleriyle birlikte gelir; `.zip` ya da klasör olarak da eklenir.
- **Blok, metin ya da ikisi yan yana.** Her Arduino ve Python programı blok olarak açılır: her blok, masandaki parçaların adını taşıyan bir cümledir. [Blok ile metin aynı programdır](docs/block-coding.md) (İngilizce), istediğin an birinden öbürüne geçersin.
- **Raspberry Pi'de Python 3,** Pi 1'den Pi 5'e ve Zero ailesinde: `gpiozero`, `RPi.GPIO`, I2C, SPI ve seri hat, Adafruit kütüphaneleriyle sensörler ve ekranlar, dosyalar, iş parçacıkları, asyncio ve Flask ile küçük web sayfaları.
- **ESP-IDF.** `app_main()` ile başlayan ESP32 programları olduğu gibi çalışır: pin, PWM, analog giriş, I2C, SPI, seri hat, ekran, ışık şeridi, motor, darbe sayacı, zamanlayıcı, dokunma, kalıcı bellek, WiFi, HTTP, MQTT ve hafıza kartındaki ya da kartın içindeki dosyalar için [çip yapımcısının başlıklarıyla](docs/esp-idf.md) (İngilizce). Klasör olarak kaydedilen program, `idf.py build` ile derlenen bir projedir.
- **Makine kodu.** Uno, Nano, Mega, Leonardo ve Digispark'ta derlenmiş programlar (`.hex`, `.elf`) ve [assembly](docs/machine-code.md) (İngilizce) programları komut komut, saat vuruşuna kadar doğru çalışır. Çalışırken yazmaçlara, belleğe ve yığına bakarsın.
- **Gerçek sayılar.** Bütün devrenin gerilim ve akımları hesaplanır ve [formüllerle karşılaştırılır](docs/accuracy.md). Zamanı bin kat yavaşlat, kondansatörün dolmasını izle.
- **Yalnız bir kart.** Masada birkaç kart varken birini durdur, beklet, yeniden başlat ya da USB kablosunu çek; ötekiler çalışmayı sürdürür.
- **Kartın ayarları** Arduino programındaki gibi: ESP32 ailesi, ESP8266, Pico, STM32 ve Teensy için saat hızı, flash, bölüm tablosu, ek bellek, USB ve daha fazlası. Programın EEPROM'a, Preferences'a, dosyalara ya da karta yazdıkları istersen projede kalır.
- **Ekranlar, sensörler ve motorlar** bilinen kütüphaneleriyle karşılık verir. Kaydırıcıyla sensörü ısıt, ekrana dokun, kumandaya bas.
- **Ekranı, düğmesi ya da sensörü üstünde olan kartlar,** örneğin M5Stack ve LILYGO kartları. Ekranları yanar, kutudaki düğmelere basarsın, kartı eğer ve sallarsın. M5Unified, LovyanGFX, TFT_eSPI, Arduino_GFX ve Adafruit kütüphaneleri bu ekranlara çizer.
- **Satır satır yanan ışıklar.** Rakamları, LED matrislerini ve iki renkli LED'leri kendi programınla, bir 74HC595 ile ya da yalın bir MAX7219 ile yakarsın. Hızlı tararsan görüntü durur, yavaş tararsan titrer; gözün ne görürse o.
- **İki çipli kartlar, sigortalar ve RFID kartları.** Bir sensör kartındaki ya da saat modülündeki iki çip de yanıt verir, her biri kendi kütüphanesiyle. Sigorta fazla akımda erir, yenisini sen takarsın. Kart okuyucuya kart ve anahtarlık koyarsın; programın yazdığını saklarlar.
- **Parçalar huylarıyla.** Gaz sensörü dakikalarca ısınır, istersen beklemeyi atlarsın. Bir karttaki kızılötesi LED öteki kartın alıcısına ulaşır. Dokunma klavyesinde birkaç alanı birden tutar, hareket sensörünün üstünde elini sallarsın. Çıplak saat çipi, kristali takılana kadar durur.
- **Kendi çiplerin.** Katalogda olmayan bir sensörü ya da çipi yaz: pinleri, sürgüleri ve C ile kısa bir program. Öteki parçalar gibi bağlanır ve denetlenir, projeyle birlikte gider. Wokwi için yazılmış [çipler](docs/custom-chips.md) de açılır.
- **Robotlar:** tekerlekli, paletli, direksiyonlu ve yana da giden arabalar, iki, dört, altı ve sekiz bacaklılar, robot kolu, el, konveyör bandı, taretler, çizim makinesi ve dron; duvarlı, çizgili, lambalı, tozlu ve tepeli yerlerde.
- **Kendi zeminin.** Duvar, rampa, tepe, lamba ve çizgiyi fareyle ya da klavyeyle çiz; halı, kum, buz ve su yay; pisti bir resimden al; zeminini dosya olarak kaydedip başkalarına ver.
- **Gündelik yerler**, robot olmayan devreler için: garaj, otopark, yaya geçidi, gece sokağı, akıllı oda, termostatlı küçük ev, kilitli kapı, kapı zili, alarmlı koridor, mutfak, asansör, sera, su deposu, akvaryum, bitki rafı ve yel değirmeni. Hangi parçanın ne yapacağını uygulama kendisi bulur, sen değiştirebilirsin. Aynı program gerçek bir makette de çalışır.
- **Ağırlığı olan robotlar.** Yüksek yük hızlı dönüşte devrilir, pil biter ve robot yavaşlar, sensörler veri sayfalarında yazdığı kadar şaşar, toplar, kutular ve tenekeler çarpınca yuvarlanır ve kayar. Aynı başlangıç her bilgisayarda aynı sonucu verir.
- **Kendi robotun ve kendi dünyan.** Robotunu URDF olarak STL, OBJ ya da GLB dosyalarıyla aç, eklemlerini devrendeki servo ve motorlara bağla. Ya da JavaScript ile pinleri okuyan, sensörlere değer veren [küçük bir dünya](docs/worlds.md) yaz (İngilizce).
- **Lab içinde WiFi.** Masaya modem koy, uzaklaş ve sinyalin zayıfladığını gör. Kartının sayfasını ekrandaki telefonda aç, her paketi oku, Wireshark için kaydet. Programların gerçek internete yalnız sen [yolu açınca](docs/network.md) (İngilizce) çıkar; başka bir proje açılınca yol yeniden kapanır.
- **Yazı yazan kartlar.** Leonardo, Pico ya da ESP32-S3, programın yanındaki küçük bilgisayara [klavye, fare ya da ses düğmesi](docs/keyboard.md) olur. ESP32 bunu Bluetooth ile yapar.
- **Kartlar birbiriyle konuşur:** I2C, SPI ve seri hattan; Arduino, MicroPython ya da yazmaçlarla. Mesaj listesi kimin kime ne dediğini gösterir. Hızlar farklıysa harfler bozulur ve bir ipucu iki hızı da yazar.
- **Bluetooth Low Energy.** Aynı telefon kartını bulur, değerlerini okur ve yazar, Nordic UART servisi için terminal olur. İki kart da birbirini bulur.
- **Sesin kendisi.** Dijital sesle (I2S) çalan bir programı bilgisayarının hoparlöründen duyarsın, mikrofonlar ve Arduino kartlarının üstündeki mikrofonlar da çalışır. Pin yanlışsa ya da ses kesiliyorsa ekran söyler.
- **Kameralar ve hafıza kartları.** Kartın kamerası çizilmiş bir sahneye, kendi resmine ya da videona, ya da bilgisayarının kamerasına bakar. Çektiğini telefonda ya da hafıza kartının dosyalarında görürsün.
- **PIO ve RMT.** Pico'nun içindeki küçük makineler, seninkinin yanında kendi programlarını çalıştırır; bunları `@asm_pio` ile ya da pioasm'la yazarsın. ESP32'nin RMT birimi de darbeleri böyle gönderir ve ölçer. Işık şeritleri, servolar ve kadranlar bunlarla adımı adımına çalışır.
- **Seri ekran, çizici, ölçü aleti ve osiloskop,** masada da sinyal üreteci ve akım sınırlı güç kaynağı. Ölçü aleti gerilimi, etkin değeri, direnci ve kablodaki akımı okur, diyotun yönünü söyler; osiloskopta dört kanal, imleçler ve ölçülen değerler vardır, bir kenarı ya da darbeyi bekler, dalganın tayfını ve bozulmasını gösterir, kaydı CSV ya da VCD olarak indirir.
- **Hızlı hatların gerçek kenarları.** Ucu bir I2C, SPI, seri, tek kablo, DHT, NeoPixel ya da I2S hattına tak ve bitleri ekrandan oku; baytlar üstlerinde yazar. Kenarlar, dirençlerinin izin verdiği kadar yavaş yükselir. Mantık çözümleyici birçok pini alt alta gösterir, bir baytı ya da adresi bulur, başka programların `.vcd` kayıtlarını açar.
- **Üreticilerin yayımladığı modeller.** Bir diyotun, transistörün ya da MOSFET'in SPICE modelini aç. Bacakları olan bir parça olur ve devrenin geri kalanıyla birlikte hesaplanır. [Anlaşılmayan](docs/spice-models.md) satırın adı söylenir, hiçbir şey tahmin edilmez.
- **Pilin ne kadar dayanacağı,** çalışan devreden hesaplanır; kartın uykusu ve düşen gerilim de hesaba girer. Bir günü bir saniyede geçir ve kartın ne zaman kapandığını gör.
- **Gerçek masadaki gibi.** Düğmelere fareyle ya da klavyenden seçtiğin tuşla bas. Bir kabloyu başka bir kablonun üstüne bırak, birleşsinler. Dirençsiz LED yanar, yerine yenisini takarsın.
- **Frekans ve gürültü.** Bir ucu girişe, bir ucu çıkışa tak: ölçü aleti her frekansın ne kadarının geçtiğini, ne kadar kaydığını ve en çok hangi parçanın hışırdadığını çizer.
- **Gerçek parça hiç tam değildir.** Üstünde 1 kΩ yazan direnç 950 Ω çıkabilir. Ölçü aleti sonucun ne kadar oynayabileceğini ve en çok hangi parçanın oynattığını üreticilerin sayılarıyla gösterir.

**Kendi kartın**
- **Program USB ile karta gider:** bütün dosyalarıyla MicroPython ya da Arduino IDE'nin derlediği dosya. AVR çipli Arduino kartları, ESP32 ailesi, ESP8266, Pico ve micro:bit içindir. Kartta ne olduğu önce gösterilir, istersen [yedeği alınır](docs/real-board.md) (İngilizce).
- **Terminal:** hattın hızını kendi bulur.
- **Canlı pinler.** Arduino programına iki satır ekle, kartının pinleri çizimde yansın; 3D'deki robotu, gündelik yeri ya da kendi dünyanı oynatsın. Kütüphanesi [firmware/coff-link](firmware/coff-link) klasöründe. Kurulan program WiFi üzerinden de kart, Raspberry Pi ve WLED, Tasmota ya da ESPHome cihazı okur; [adresi sen yazarsın](docs/network.md#devices-that-you-have-at-home) (İngilizce).

**Öğren ve paylaş**
- **Örnekler ve kitler** Türkçe ve İngilizce, her biri adım adım anlatılmış. Konusuna, kartına ve zorluğuna göre süz. Yedi örnek kart da program da istemez.
- **Arıza sözlüğü.** Gördüğün hata metnini yapıştır, ne yapacağını oku.
- **Araçlar:** LED direnci, direnç renkleri, gerilim bölücü, Ohm kanunu, pil ömrü, kondansatör kodu, ekran için resim.
- **İstersen bir yapay zekâ.** Ne istediğini yaz: devreyi masana kurar, hatayı bulup onarımı önerir ya da sana alıştırma verir. Claude ya da OpenAI için kendi anahtarın veya bilgisayarındaki bir model gerekir. Bir yanıtın yaptıklarını tek tuşla geri alırsın. İstersen programının devamını gri yazıyla önerir, Tab ile alırsın. Sen açana kadar kapalıdır, okullar [kilitleyebilir](docs/assistant.md) (İngilizce).
- **Çalışan devreyi kaydet:** en çok 30 saniye. Sonra oynat, istediğin yerde dur, o andaki voltajları oku.
- **Yanında götür:** PNG, SVG, PDF ya da her tarayıcıda açılan bir sayfa; programlar, malzeme listesi ve bağlantı tablosuyla. İçine kayıt koyarsan ışıklar, ekranlar ve motorlar sayfada da oynar.
- **Başka yerlerden ve başka yerlere:** Wokwi projeleri programları, kütüphaneleri ve denemeleriyle açılır, seninki de Wokwi projesi olarak kaydedilir. GitHub'daki bir proje adresiyle açılır. Hafıza kartındaki dosyalar projeyle birlikte saklanır ya da kart görüntüsü (`.img`) olarak girip çıkar.
- **git için klasör.** Projeyi [düz dosyalar](docs/project-format.md) olarak kaydet: devre, her program ve her kütüphane ayrı ayrı durur. İstersen klasörde çalış: dosyaları başka bir düzenleyicide yazdıkça masa onları izler.
- **VS Code'da.** [Eklenti](docs/vscode.md) devreyi programının yanında açar, yanlışları VS Code'un Sorunlar listesine yazar.
- **Okulda.** [Soru sormadan kur](docs/schools.md), sınıfın devrelerini açılış sayfasına koy, yapay zekâyı kilitle (kılavuz İngilizce).
- **Penceresiz.** Devreleri [terminalde ya da GitHub'da çalıştırıp sına](docs/command-line.md), ya da Claude Code veya Codex senin için kurup çalıştırsın.

<img src="docs/images/boards.webp" alt="Katalogdaki kartlardan 40'ı">

<details>
<summary><b>Henüz çalışmayanlar</b></summary>

- Programı bir yorumlayıcı çalıştırır. Çalıştırdığı her şey gerçek karttaki sonucu verir (örnekler g++ çıktısıyla karşılaştırılır), komutların süresi yaklaşıktır. `std::vector`, `map`, `set`, `queue`, `string`, `unique_ptr`, `sort` ve benzerleri AVR çipli küçük kartlar dışında her kartta çalışır; o kartların kendi derleyicisinde de yoktur. Hata yakalama (`try`), `std::thread`, `std::bind` ve akışlar (`std::cout`) henüz çalışmaz; program satırını söyler.
- `PORTB`, `TCCR1A` ve `ISR(...)` gibi yazmaçlar ATmega328P, ATmega2560, ATmega32U4 ve ATtiny85 çipli kartlarda çalışır. I2C, SPI ve seri hat yazmaçları ATmega328P, ATmega2560 ve ATmega32U4'te çalışır. Öteki çiplerin yazmaçları henüz yok. `setup()` ve `loop()` yerine kendi `main()` fonksiyonuyla yazılmış programlar da bu kartlarda çalışır.
- Makine kodu ATmega328P, ATmega2560, ATmega32U4 ve ATtiny85 çipli kartlarda çalışır. ATmega32U4'ün USB bölümü yoktur: derlenmiş bir Leonardo programında `Serial` ile yazılanlar gelmez, `Serial1` çalışır. Assembly tek başına çalışır, Arduino programının içinde çalışmaz. [Çip neyi yapar, neyi yapmaz](docs/machine-code.md#what-does-not-work) (İngilizce).
- FreeRTOS'un görevleri, kuyrukları, semaforları ve zamanlayıcıları ESP32'de (iki çekirdekte) ve Uno'da çalışır. Görevin yığınındaki baytlar sayılmaz; biraz küçük kalan yığın burada fark edilmez.
- Bir kart I2C'de her çiple cevap veren taraf olabilir, SPI'da yalnız AVR, ESP32 ya da Pico çipi taşıyan kartlarda. CAN ve RS-485 henüz yok.
- MicroPython, 1.25 sürümü gibi davranır, 1.26'daki `machine.I2CTarget` da vardır; ESP32, ESP8266 ya da Pico çipi taşıyan kartlarda çalışır. BBC micro:bit V2'de ise kartın kendi MicroPython'u çalışır, `from microbit import *` ile: [neler çalışır, neler farklı](docs/microbit.md).
- Pico'da DMA MicroPython'da çalışır, Arduino C++'ta henüz çalışmaz. ESP32'de çekirdeğin kendi fonksiyonları (`rmtWrite`, `ledcAttach`) çalışır. [ESP-IDF sürücülerinden](docs/esp-idf.md) (İngilizce) pin, PWM, motor, analog giriş ve çıkış, I2C, SPI, seri hat, darbe, dokunma, ekran, ses, WiFi ve dosyalar için olanlar da çalışır; LVGL, CAN ve çip uyurken çalışan küçük işlemci (ULP) yoktur.
- Büyük Raspberry Pi kartları (1'den 5'e ve Zero ailesi) bizim yazdığımız bir Python 3 çalıştırır; pinler için bilinen kütüphaneler içindedir. Arkasında Linux yoktur: `pip`, `subprocess`, kamera, NumPy, pandas ve OpenCV çalışmaz. Uzun hesaplar gerçek karttakinden yaklaşık 10 ile 100 kat uzun sürer.
- 1720 parçanın 1176 tanesinde çip, sensör ya da motor işini yapar; bunların arkasında 173 ayrı davranış var. 1499 parça üreticisinin adını taşır, ötekiler markasız satılır. Henüz yapmayanları ekran yazar.
- 213 kartın 30 tanesinde kartın üstündeki bir şey burada henüz çalışmaz: Ethernet, Zigbee, hareket sensörü ya da hoparlör. Ne olduğu kartın sayfasında yazar.
- Kütüphaneleri, asıllarının herkese açık fonksiyonlarına bakarak biz yazdık. Az kullanılan bir fonksiyon eksik olabilir. Kendi eklediğin kütüphaneler olduğu gibi okunur; assembler içerenler ve bir sınıfını hazır bir kütüphanenin `Print` ya da `Stream` dışındaki bir sınıfı üzerine kuranlar henüz çalışmaz. Program dosyayı ve satırı söyler.
- Bluetooth Low Energy kartlar arasında ve telefonla çalışır, ama eşleşme (PIN, şifreleme) olmadan. Öteki üreticilerin nRF52 kartlarında ve micro:bit'te henüz yok.
- Dijital seste (I2S) devre her anın sesini tek bir ton olarak hesaplar; örneklerin kendisini yalnız bilgisayarının hoparlörü çalar. Mikrofon, sürgüyle ayarladığın yükseklikte 500 Hz'lik bir ton duyar.
- Gündelik yerler hazır maketlerdir: saati, havayı ve kimin ne yapacağını sen seçersin, ama duvarlar ve eşyalar yerinde kalır. Bu yerler uygulamada çalışır, terminalde çalışmaz.
- Yerdeki nesneler yuvarlanır ve kayar, ama devrilmez ve üst üste durmaz; yalnız tekerlekli ve paletli robotların ağırlığı vardır. URDF robotun yüzeylerinde resim olmaz, `.dae` çizimleri okunmaz. 3D'yi gerçek kart sürerken bir servo ancak programda bir kez `CoffLink.servo` ile adı verilince oynar. Kendi dünyan yalnız uygulamada çalışır, terminalde çalışmaz.
- Frekans analizi transistörleri sınırsız hızlı sayar. Gürültüde dirençler, diyotlar, transistörler ve yükselteçler hesaba girer; öteki çipler ve çok düşük frekanslardaki ek gürültü girmez.
- Yapay zekâ, Claude, OpenAI ve Ollama gibi yanıt veren kendi sunucumuzla denendi; hizmetlerin kendisiyle henüz denenmedi.
- İnternete ve evdeki cihazlara açılan yollar bizim taklit ettiğimiz sunucu ve cihazlarla denendi, gerçekleriyle henüz denenmedi. Tarayıcı, izin vermeyen sitelerin yanıtını göstermez (CORS); kurulan programda bu sınır yoktur. [Ne geçer, ne geçmez](docs/network.md) (İngilizce).
- Gerçek karta yükleme, üreticilerin anlattığı gibi yanıt veren taklit kartlarla denendi, gerçek kartlarla henüz denenmedi. Coff.dev Arduino C++ programını kart için derlemez: dosyayı Arduino IDE oluşturur, Coff.dev karta yazar. Uno R4, Nano Every, SAMD, nRF52, STM32 ve Teensy kartlarına henüz yazılamıyor. [Hangi kartla ne çalışır](docs/real-board.md) (İngilizce).

</details>

## Kaynaktan çalıştır

[Node.js](https://nodejs.org) 24 ya da sonrası gerekir:

```sh
npm ci
npm run dev
```

Sonra yazdığı adresi aç. Kendi penceresinde açılan program için [docs/releasing.md](docs/releasing.md#the-window-on-your-own-computer) dosyasına bak (İngilizce).

## Depo

| Yol | İçinde |
|---|---|
| `apps/desktop/` | Arayüz; `src-tauri/` içinde onu taşıyan pencere |
| `apps/vscode/` | [VS Code eklentisi](docs/vscode.md) |
| `packages/catalog/` | Parça biçimi, çizim, parça denetimi, arıza araması |
| `packages/project/` | Devreler: bağlantılar, kablo kuralları, güç bütçesi, örnekler, kitler |
| `packages/sketch/` | Arduino, MicroPython ve Python 3 programları: okur, devrede çalıştırır |
| `packages/tiles/` | Arduino ve Python programlarının [blok hali](docs/block-coding.md): okur, her adımı metne geri yazar (İngilizce) |
| `packages/avr/` | Arduino kartlarının [AVR çipleri](docs/machine-code.md) komut komut, yanında bir assembler (İngilizce) |
| `packages/robot/` | Robotlar ve gündelik yerler: nasıl hareket ettikleri, sensörlerin orada ne gördüğü |
| `packages/assistant/` | [Yapay zekâ](docs/assistant.md): bir modelle konuşur, ona devre için araçlar verir (İngilizce) |
| `packages/board-link/` | [Gerçek kartlarla](docs/real-board.md) konuşur: üzerindekini okur, program yazar (İngilizce) |
| `packages/cli/` | [Komut satırı](docs/command-line.md) ve yapay zekâ yardımcıları için sunucu |
| `packages/canvas/`, `packages/world3d/` | Çizim olarak ve 3D masa, robotun yürüdüğü yer, gündelik yerler |
| `firmware/` | Gerçek kartın pinlerini gösterenler: bir Arduino kütüphanesi, [MicroPython](firmware/coff-link-micropython/README.md) ve Raspberry Pi için birer Python dosyası |
| `boards/`, `parts/` | Her ürün için bir klasör: değerler, kaynaklar, çizim |
| `content/` | Örnekler, hazır bloklar, kitler, arıza sözlüğü |
| `docs/` | [Parça](docs/item-format.md), [örnek](docs/lesson-format.md) ve [hazır blok](docs/block-format.md) dosyası nasıl yazılır, [kendi çipin](docs/custom-chips.md) nasıl yapılır, [üretici modeli](docs/spice-models.md) nasıl açılır, devre [ne kadar doğru](docs/accuracy.md) hesaplanır, [makine kodu](docs/machine-code.md), [ESP-IDF](docs/esp-idf.md) programları ve [micro:bit'in Python'u](docs/microbit.md) nasıl çalışır, [yapay zekâ](docs/assistant.md) nasıl ayarlanır ya da kilitlenir, program [gerçek karta](docs/real-board.md) nasıl yüklenir, [ağ](docs/network.md) neler yapar, [sürüm](docs/releasing.md) nasıl çıkar (İngilizce) |
| `data/` | Aday kart ve parçalar, henüz doğrulanmadı |
| `site/` | Projenin [tanıtım sayfası](https://ubden.github.io/coff.dev/); `npm run site` yazar |
| `tools/` | Denetimler ve yardımcı betikler |

Arayüz React ve TypeScript ile yazıldı; çizim PixiJS, 3D three.js kullanır. Pencere, Rust ile yazılmış Tauri'dir. Bir şey göndermeden önce koşulacak denetimler: `npm test`, `npm run typecheck` ve `npm run items`.

## Katkı

Yeni bir kart ya da parça tek dosyadır, programlama istemez: [docs/item-format.md](docs/item-format.md). Gerisi [CONTRIBUTING.md](CONTRIBUTING.md) dosyasında. Güvenlik sorunlarını [SECURITY.md](SECURITY.md) dosyasındaki yolla bildir. İkisinde de Türkçe bölüm var; Türkçe yazabilirsin.

## Lisans

| Ne | Lisans |
|---|---|
| Kod | [MIT](LICENSE-MIT) ya da [Apache-2.0](LICENSE-APACHE), seçim senin |
| Çizimler ve örnekler | [CC BY-SA 4.0](LICENSES/CC-BY-SA-4.0.txt) |
| Pin ve parça verisi | [CC0 1.0](LICENSES/CC0-1.0.txt) |

Kart ve parça adları sahiplerine aittir. Yalnız bir çizimin ya da değerin hangi ürünü anlattığını belirtmek için kullanılır. Coff.dev'in bu şirketlerle bağı yoktur ve onların onayını taşımaz.

Yapan: Ubden®. İletişim: support@ubden.com
