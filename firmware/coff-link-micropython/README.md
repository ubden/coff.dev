# CoffLink for MicroPython

Shows the pins of a board with MicroPython live in the drawing of [Coff.dev](https://coff.dev), without a single line more in your program. There is nothing to install: Coff.dev sends `coff_link.py` over the USB cable when you connect, and the board forgets it when you disconnect.

> **Not tried with a real board yet.** The tests run it with registers that are only played. If you try it, please tell us what happened.

1. Have your program on the board as `main.py`. The window **Load** of Coff.dev writes it, and so does Thonny.
2. Close Thonny and every other program that uses the board.
3. In Coff.dev press **Connect your board**, choose **MicroPython**, press **Connect** and choose your board.

Your program starts again when you connect and when you disconnect. Be ready for that if it drives a motor or a relay. What it prints stands in the terminal below the drawing, and you can answer it there.

## What your board can tell

| Chip | On or off | Output or input | PWM and servos | Voltage |
|---|---|---|---|---|
| RP2040, RP2350 | yes | yes | yes | yes |
| ESP32, S2, S3 | yes | yes | yes | yes |
| ESP32-C3, C6 | yes | yes | yes | pins that stand as a number in the program: `ADC(Pin(2))` |
| ESP8266 | yes | yes | no | A0 |

- It looks 16 times a second, an ESP8266 7 times. That takes a small part of the time of your program.
- Pins for the flash memory, for USB and for the WiFi chip of a Pico W are left out.
- It uses one timer: any on an RP2040 or RP2350, the last one on an ESP32. A program that wants the same one takes it, and the drawing stands still.
- A program with `TouchPad` shows no voltages on an ESP32, S2 or S3, because measuring would disturb the pin that feels a finger.
- After `machine.reset()` or a deep sleep the board starts without it. Connect again.
- Other chips, such as STM32 or the one of the micro:bit, and CircuitPython are not supported.

What goes over the line is written in [PROTOCOL.md](../coff-link/PROTOCOL.md).

## Türkçe

MicroPython'lu kartının pinlerini [Coff.dev](https://coff.dev)'deki çizimde canlı gösterir. Programına hiçbir satır eklemezsin, bir şey de kurmazsın: bağlanınca Coff.dev `coff_link.py` dosyasını USB'den gönderir, bağlantıyı kesince kart onu unutur.

> **Henüz gerçek bir kartta denenmedi.** Denersen ne olduğunu bize yaz.

1. Programın kartta `main.py` olarak dursun. Coff.dev'in **Karta yükle** penceresi de Thonny de onu yazar.
2. Thonny'yi ve kartı kullanan öteki programları kapat.
3. Coff.dev'de **Kartını bağla**'ya bas, **MicroPython**'ı seç, **Bağlan**'a bas ve kartını seç.

Programın bağlanınca ve bağlantıyı kesince baştan başlar. Bir motor ya da röle sürüyorsa buna hazır ol.

## License

MIT or Apache-2.0, whichever you like better.
