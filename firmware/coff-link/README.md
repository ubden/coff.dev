# CoffLink

Plug your board in, and its pins come alive in the drawing of [Coff.dev](https://coff.dev): which one is on, which one is an output, how many volts the analog pins see.

> **Not tried with a real board yet.** We have compiled and run it on a computer that plays the board. If you try it, please tell us what happened.

[Türkçe](#türkçe)

## Two lines are enough

1. In Coff.dev press **Connect your board** and save the library as a ZIP file. In the Arduino IDE choose **Sketch > Include Library > Add .ZIP Library...** and pick that file.
2. Add two lines to your program and upload it:

   ```cpp
   #include <CoffLink.h>

   void setup() {
     Serial.begin(115200);
     CoffLink.begin();      // 1
   }

   void loop() {
     CoffLink.update();     // 2
     // your program
   }
   ```

3. Close the serial monitor of the Arduino IDE, because only one program can use the USB line. Press **Connect** in Coff.dev and choose your board.

`Serial.print` goes on working. Coff.dev shows your text in its own monitor. The monitor of the Arduino IDE shows the lines of CoffLink too, and they look like nonsense there.

## When your program waits

`delay(1000)` stops everything, also this library. Write `CoffLink.delay(1000)` in its place: it waits just as long and keeps the drawing live. On Uno, Nano, Mega, Leonardo and Micro the usual `delay()` works as well.

## Without a cable

An ESP32, an ESP8266 and a Raspberry Pi Pico W (core of Earle Philhower) can talk over WiFi. Write `CoffLinkWiFi` in place of `CoffLink`, after your board has joined your network:

```cpp
#include <CoffLinkWiFi.h>

void setup() {
  Serial.begin(115200);
  WiFi.begin("name of your network", "its password");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  CoffLinkWiFi.begin("");   // a password that you choose: 8 to 64 signs
}

void loop() {
  CoffLinkWiFi.update();    // CoffLinkWiFi.delay(1000) in place of delay(1000)
}
```

The board writes its address to the serial monitor. In the installed Coff.dev open **Network**, then **My device**, choose **My board**, and type the address and the password. A browser cannot do this: pages may not open such a line.

- One computer at a time. After a wrong password the board waits for a second.
- The password is never sent, but the states of the pins are not encrypted. Use it in your own network, and do not open port 2633 to the internet.
- What your program writes with `Serial.print` stays on the USB cable.
- For a Raspberry Pi there is [one Python file](https://github.com/ubden/coff.dev/tree/main/firmware/coff-link-pi) that does the same.
- A board with MicroPython needs neither this library nor a line in its program: [read here](https://github.com/ubden/coff.dev/tree/main/firmware/coff-link-micropython).

## What your board can tell

| Board | On or off | Output or input | `analogWrite` | Voltage |
|---|---|---|---|---|
| Uno, Nano, Mega, Leonardo, Micro | yes | yes | yes | yes |
| Nano Every, Uno WiFi Rev2 | yes | yes | helper | yes |
| ESP32, core 3 or newer | yes | yes | yes | yes |
| ESP32, core 2 | yes | yes | helper | helper |
| ESP8266 | yes | yes | helper | yes |
| Raspberry Pi Pico, core of Earle Philhower | yes | yes | yes | yes |
| STM32, Nano 33 IoT, XIAO SAMD21 | yes | yes | helper | helper |
| Uno R4 | yes | no | helper | helper |
| Nano 33 BLE, Pico with the core of Arduino | pins in use | no | helper | helper |
| other boards | yes | no | helper | helper |

"Helper" means: write `CoffLink.analogWrite(9, 100)` in place of `analogWrite(9, 100)`, or `CoffLink.analogRead(A0)` in place of `analogRead(A0)`. They do the same and tell Coff.dev about it. If your program calls `analogReadResolution(12)`, write `CoffLink.analogRead(A0, 12)`. After a pin was used with `CoffLink.analogWrite`, use only that one for it.

An ATtiny85 board such as the Digispark has no `Serial`, so it cannot be used.

## Servos

No chip tells how long the pulses for a servo are. Name the servo once, after `attach`, and its arm moves in the drawing and in 3D too:

```cpp
arm.attach(9);
CoffLink.servo(9, arm);
```

This works with `Servo.h` and `ESP32Servo.h`, for 6 servos on an Uno and 16 on larger boards.

## It only looks

- It never changes a pin. On chips where reading would change one, it leaves that pin alone.
- The pins of the serial line, of USB and of the flash memory are skipped.
- One call of `update()` is planned to take less than a millisecond on an Uno. This is counted from the instructions, not measured.
- It needs about 75 bytes of memory on an Uno and about 175 on a Mega, and about 70 more for a moment while it sends. This is counted from the source, not measured.
- Please use 115200 baud. A usual program fills about 2 in 100 parts of the line then. When all pins of a Mega change without a pause, it is about 40 in 100. A slower line would be full, and your program would have to wait.

## Good to know

- Some boards have a colour light in place of a simple one, for example many with an ESP32-S3 or ESP32-C3. That light gets a coded signal, so the drawing cannot show it.
- A pin with nothing on it shows anything. That is how open pins are, and not a fault.
- The voltage of an analog pin is worked out from the supply of the board. At 4.7 V from USB in place of 5 V the numbers are a little too high.
- After `analogReference(EXTERNAL)` no voltage is shown, because the library cannot know what is on AREF.
- Connecting starts an Uno, Nano or Mega again from the beginning.
- If your circuit is a robot or has a [world of its own](https://github.com/ubden/coff.dev/blob/main/docs/worlds.md), the pins move that in 3D too. Motors turn there as the pins say. Servos do that once you have named them with `CoffLink.servo`. What a sensor would see there is only shown: nothing is sent into the board.

What goes over the line is written in [PROTOCOL.md](PROTOCOL.md).

## Türkçe

Kartını tak, pinleri Coff.dev'deki çizimde canlansın: hangisi açık, hangisi çıkış, analog pinlerde kaç volt var.

> **Henüz gerçek kartta denenmedi.** Kart gibi davranan bir bilgisayarda derledik ve çalıştırdık. Denersen ne olduğunu bize yaz.

1. Coff.dev'de **Kartını bağla** düğmesine bas ve kütüphaneyi ZIP olarak kaydet. Arduino IDE'de **Eskiz > Kütüphane Ekle > .ZIP Kütüphanesi Ekle...** de ve bu dosyayı seç. (İngilizcesi: Sketch > Include Library > Add .ZIP Library...)
2. Programına iki satır ekle ve karta yükle: `setup()` içinde `Serial.begin(115200);` satırından sonra `CoffLink.begin();`, `loop()` içinde `CoffLink.update();`
3. Arduino IDE'nin Seri Port Ekranı'nı kapat, çünkü USB hattını aynı anda tek program kullanabilir. Coff.dev'de **Bağlan** de ve kartını seç.

Programında `delay(1000)` varsa yerine `CoffLink.delay(1000)` yaz: aynı süre bekler, çizim de canlı kalır.

### Kablosuz

ESP32, ESP8266 ve Raspberry Pi Pico W kablo olmadan, WiFi ile de konuşur. `CoffLink.h` yerine `CoffLinkWiFi.h` ekle. Kart ağına katıldıktan sonra `CoffLinkWiFi.begin("");` yaz ve tırnakların arasına en az 8 harflik bir parola seç. `loop()` içine `CoffLinkWiFi.update();` yaz. Kart adresini seri monitöre yazar. Bilgisayarına kurduğun Coff.dev'de **Ağ** penceresini aç, **Ağdaki cihazım** bölümüne bu adresi ve parolayı yaz. Tarayıcıda açılan Coff.dev bunu yapamaz.

Aynı anda tek bilgisayar bağlanır. Parola havadan hiç gönderilmez ama pinlerin durumu şifrelenmez: bunu yalnız kendi ağında kullan. Raspberry Pi için aynı işi yapan [tek bir Python dosyası](https://github.com/ubden/coff.dev/tree/main/firmware/coff-link-pi) var.

Devren bir robotsa ya da kendi dünyası varsa pinler 3D'de onu da oynatır. Motorlar pinlerin dediği gibi döner. Servonun da oynaması için `attach` satırından sonra bir kez `CoffLink.servo(9, kol);` yaz. Sensörlerin orada göreceği değerler yalnız ekranda yazar, karta hiçbir şey gönderilmez.

## License

MIT or Apache-2.0, whichever you like better.
