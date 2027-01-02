# 0.1.0

## Türkçe

- İlk önizleme: Windows, macOS ve Linux’a kurulan program. Kurulduktan sonra internetsiz çalışır.
- 213 gerçek kart ve 1720 parça. Uno, Nano, ESP32, Pico, STM32, Teensy ve başkaları.
- Arduino ve MicroPython programları çizimin içinde çalışır; ışıklar, ekranlar, motorlar ve sensörler karşılık verir.
- Kartın üstündeki ekranlar da çalışır: M5StickC, LilyGO T-Display, Heltec LoRa, Feather TFT, “sarı ekran” kartı, MacroPad. Kameraları ve hafıza kartı yuvaları da: çizilmiş bir sahneye, kendi resmine ya da bilgisayarın kamerasına bakarlar. Kameranın canlı yayını ekrandaki telefonda akar.
- Raspberry Pi 1–5 ve Zero, Python 3 programı çalıştırır: `gpiozero`, `RPi.GPIO`, Flask ile küçük web sayfası. Gerçek Raspberry Pi’de henüz denenmedi.
- Kartlar birbiriyle konuşur: I2C, SPI, seri hat, Bluetooth LE ve ESP-NOW. Ekrandaki telefon da kartını Bluetooth’la bulur.
- Leonardo, Pro Micro, Pico, ESP32-S2 ve S3 bilgisayara klavye, fare ya da ses düğmesi olur; ESP32 bunu Bluetooth ile yapar. Yazdıklarını programın yanındaki küçük bilgisayarda görürsün.
- Pico’nun PIO’su ve ESP32’nin RMT’si çalışır.
- Dijital ses (I2S): MAX98357A’ya gönderilen sesi bilgisayarının hoparlöründen duyarsın, INMP441 ve kartların üstündeki mikrofonlar da çalışır. `ESP_I2S.h`, `driver/i2s.h`, Pico’nun `I2S.h`’si, `PDM.h` ve MicroPython’da `machine.I2S`.
- BBC micro:bit V2 kendi MicroPython’uyla çalışır: `from microbit import *`, 25 ışık, düğmeler, hareket, pusula, mikrofon, hoparlör ve kartlar arası radyo.
- ESP-IDF programları: ESP32’de `app_main()` ile başlayan C programları çalışır. Pin, PWM, analog giriş, I2C, seri hat, ışık şeridi ve kalıcı bellek çip yapımcısının kendi başlıklarıyla.
- Motorlar gerçeğe yakın davranır: kalkarken çok akım çeker, yük altında yavaşlar, iki ucu birbirine değince frenler. Robotların tekerlekleri yokuşta ve duvarda zorlanır. Kartın üstündeki motor sürücüsü, röle ve buzzer da çalışır: Maker Pi RP2040, Romeo, Olimex ESP32-EVB.
- Robotların ağırlığı var: yüksek yükle sert dönen devrilir, pili biten yavaşlar, toplar ve kutular yuvarlanıp kayar. Kendi robotunu URDF dosyasından aç, kendi küçük 3D dünyanı JavaScript ile yaz.
- Robot olmayan devreler için 16 gündelik yer: garaj, kavşak, sera, asansör, akvaryum, kapı zili. Zemini de kendin çizersin. 3D çizen ekran kartı olmayan bilgisayarda bu yerleri ve devrenin 3D görünümünü işlemci çizer. Masa yavaş çiziliyorsa çizim kendini hafifletir.
- Dört kanallı osiloskop I2C, SPI, seri, tek kablo, DHT, NeoPixel ve I2S hatlarının gerçek kenarlarını gösterir; lojik çözümleyici baytları okur ve kaydeder. Üreticinin SPICE modelini aç, devreyle birlikte hesaplansın. Pilin kaç saat gideceğini çalışan devreden öğren.
- Kablolar düz çizgilerle parçaların arasından yolunu bulur. Üstte menüler, Ctrl+K ile komut arama, devre ve program için ayrı geri alma, dosya ağacı, yan yana iki dosya ve tek kartı durdurma var. Kartın saat hızı, flash paylaşımı ve ek belleği seçilir.
- Kod penceresi hatayı yerinde gösterir ve düzeltmeyi önerir. Noktadan sonra o nesnenin yapabildikleri çıkar, bir listenin içinden alınmış olsa da. MicroPython'un komut satırında Tab yarım sözcüğü tamamlar. Seri ekran, parçalara giden ve kimsenin dinlemediği seri hatları da gösterir; boş hatta sen yazabilirsin. @ yazınca masadaki parçalar, # yazınca pinler gelir; 135 hazır blok tek tıkla programa eklenir.
- Bir program birkaç dosyadan oluşabilir; hazır gelmeyen kütüphaneyi `.zip` ya da klasör olarak eklersin. Katalogda olmayan çipi C ile kendin yazarsın.
- Wokwi projeleri dosyaları, kütüphaneleri ve denemeleriyle açılır, seninki de öyle kaydedilir. Projeyi git için düz dosyalar olarak da saklayabilirsin.
- Bir klasörde çalış: masada değiştirdiğin dosyalara yazılır, başka bir düzenleyicinin yazdığı masaya gelir. Kurulan programda `.coff` dosyası çift tıklayınca açılır.
- Çalışan devreyi kaydet, oynat, paylaştığın sayfanın içine koy. Hafıza kartındaki dosyalar projeyle birlikte gider.
- 908 örnek ve 17 kit: ekranlar, robotlar, taret, konveyör, WiFi.
- Masaya modem koy, kendi WiFi ağını kur. Ağ penceresinde her paketi oku ve Wireshark için kaydet. Yolu açarsan programın gerçek internete çıkar; kurulan program kartının sayfasını kendi tarayıcında gösterir, evindeki WLED, Tasmota ve ESPHome cihazlarını da okur. Gerçek cihazlarla henüz denenmedi.
- VS Code eklentisi: devreyi programının yanında aç, `.ino` dosyanı VS Code’da yaz. Kablolarla uyuşmayan satırlar Sorunlar listesine düşer.
- Devreleri terminalde ya da GitHub’da çalıştırıp sına. Claude Code ya da Codex de Coff.dev ile devre kurup çalıştırabilir.
- İstersen masanın yanında bir yapay zekâ: devre kurar, hatayı bulur, alıştırma verir, program yazarken devamını gri yazıyla önerir. Kendi anahtarınla ya da bilgisayarındaki bir modelle çalışır; sen açana kadar kapalıdır. Henüz gerçek hizmetlerle denenmedi.
- Kendi kartını USB ile bağla, yazdıklarını terminalde oku. Henüz gerçek kartta denenmedi.
- Programını gerçek kartına yükle: MicroPython dosyaları doğrudan, Arduino programı Arduino IDE’nin derlediği dosyayla. Uno, Nano, Mega, Leonardo, ESP32, ESP8266, Pico ve micro:bit. Karttaki programın yedeği alınabilir. Henüz gerçek kartta denenmedi.
- Uno, Nano, Mega, Leonardo ve Digispark derlenmiş programları (`.hex`, `.elf`) ve assembly programlarını komut komut çalıştırır. Yazmaçlara, belleğe ve yığına bak, istediğin komutta dur.
- Program yeni sürümleri kendisi bulur ve kurmadan önce sana sorar.

## English

- The first preview: a program for Windows, macOS and Linux. Once installed, it works without the internet.
- 213 real boards and 1720 parts: Uno, Nano, ESP32, Pico, STM32, Teensy and others.
- Arduino and MicroPython programs run inside of the drawing, and lights, displays, motors and sensors answer.
- Displays that are part of a board work too: M5StickC, LilyGO T-Display, Heltec LoRa, Feather TFT, the “cheap yellow display”, MacroPad. So do their cameras and card slots: a camera sees a drawn scene, your own picture or what the camera of the computer sees, and the phone on the screen shows its live pictures.
- Raspberry Pi 1 to 5 and Zero run Python 3 programs: `gpiozero`, `RPi.GPIO`, a small web page with Flask. This has not been compared with a real Raspberry Pi yet.
- Boards talk to each other over I2C, SPI, serial lines, Bluetooth LE and ESP-NOW. The phone on the screen finds your board over Bluetooth too.
- A Leonardo, Pro Micro, Pico, ESP32-S2 or S3 is a keyboard, a mouse or a volume knob for a computer; an ESP32 does it over Bluetooth. What it types appears on the small computer next to the program.
- The PIO of a Pico and the RMT of an ESP32 work.
- Digital sound (I2S): you hear what a program sends to a MAX98357A on the speakers of your computer, and the INMP441 and the microphones on boards work too. With `ESP_I2S.h`, `driver/i2s.h`, the `I2S.h` of the Pico, `PDM.h`, and `machine.I2S` in MicroPython.
- The BBC micro:bit V2 runs its own MicroPython: `from microbit import *`, the 25 lights, buttons, motion, compass, microphone, speaker and radio between boards.
- ESP-IDF: programs in C that begin with `app_main()` run on an ESP32, with the headers of the chip maker for pins, PWM, analog inputs, I2C, serial lines, lights and the memory that stays.
- Motors behave close to real ones: they take much current when they start, slow down under a load and brake when their two wires touch. The wheels of a robot struggle uphill and at a wall. The motor driver, the relays and the buzzer on a board work too: Maker Pi RP2040, Romeo, Olimex ESP32-EVB.
- Robots have weight: a high load tips over in a quick curve, an empty battery makes them slow, and balls and boxes roll and slide. Open a robot of your own from a URDF file, and write a small 3D world of your own in JavaScript.
- 16 everyday places for circuits that are no robots: a garage, a crossing, a greenhouse, a lift, an aquarium, a doorbell. You can draw the floor yourself too. On a computer without a graphics card for 3D, the processor draws these places and the 3D view of a circuit. Where the desk is drawn slowly, the drawing makes itself lighter.
- An oscilloscope with four channels shows the real edges of I2C, SPI, serial, one-wire, DHT, NeoPixel and I2S lines, and a logic analyzer reads and saves the bytes. Open the SPICE model of a maker and it is worked out with your circuit. The running circuit tells how many hours the battery lasts.
- Wires run in straight lines and find their way between the parts. There are menus, a search for commands with Ctrl+K, an undo of its own for the circuit and for the program, a file tree, two files side by side, and one board can be stopped alone. Clock, flash partitions and extra memory of a board can be chosen.
- The code window shows a mistake where it stands and offers to repair it. Behind a dot stands what that object can do, also when it comes out of a list. At the prompt of MicroPython, Tab completes a word. The serial monitor also shows the lines that go to a part or to nobody, and you can write to one that is free. @ lists the parts on the desk and # the pins; 135 ready blocks go into the program with one click.
- A program can have several files, and a library that is not built in is added as a `.zip` or a folder. A chip that is not in the catalogue can be written in C.
- Projects of Wokwi open with their files, libraries and tests, and yours can be saved as one. For git a project is saved as plain files.
- Work in a folder: what you change on the desk goes into its files, and what another editor writes there comes onto the desk. The installed program opens a `.coff` file with a double click.
- Record the running circuit, play it back and put it into the page that you hand on. The files of a memory card travel with the project.
- 908 examples and 17 kits: displays, robots, a turret, a conveyor belt, WiFi.
- Put a router on the desk and build a WiFi network of your own. Read every packet in the Network window and save them for Wireshark. If you open the way, your program reaches the real internet; the installed program also shows the page of a board in your own browser and reads devices with WLED, Tasmota and ESPHome at home. This has not been tried with real devices yet.
- An extension for VS Code: open the circuit beside your program and write the `.ino` in VS Code. Lines that do not fit the wires stand in the list of problems.
- Run and test circuits in a terminal or on GitHub. Claude Code or Codex can build and run circuits with Coff.dev too.
- An assistant beside the desk if you want one: it builds circuits, finds faults, gives exercises and suggests in grey how your program goes on. It works with your own key or with a model on your computer, and it is off until you switch it on. It has not been tried with the real services yet.
- Connect your own board with USB and read what it writes. This has not been tried with a real board yet.
- Load your program onto your real board: MicroPython files directly, an Arduino program with the file that the Arduino IDE builds. Uno, Nano, Mega, Leonardo, ESP32, ESP8266, Pico and micro:bit. What is on the board can be kept as a copy. This has not been tried with a real board yet.
- Uno, Nano, Mega, Leonardo and Digispark run compiled programs (`.hex`, `.elf`) and programs in assembly, instruction by instruction. Look into the registers, the memory and the stack, and stop at any instruction.
- The program finds new versions by itself and asks you before it installs them.
