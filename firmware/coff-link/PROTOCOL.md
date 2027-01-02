# The language of CoffLink

A board and Coff.dev talk over the same serial line that the program uses for its own `Serial.print`. The board mixes short lines of its own into that text. This page says what they look like, so that you can write another board side or another program that reads them.

This part has not been tried with a real board yet. It was compiled and run on a computer that plays the board.

- Version of the language: `1`
- Speed: 115200 baud, 8 data bits, no parity, 1 stop bit

## A frame

```
STX 1 kind count payload * check LF
```

| Piece | Length | Meaning |
|---|---|---|
| `STX` | 1 | The byte 0x02. No text that people write has it. |
| `1` | 1 | Version of the language. |
| kind | 1 | `h` hello, `s` state of the pins, `v` values that were measured |
| count | 2 | Number of the frame, `00` to `FF` in hexadecimal, then `00` again. A jump means that frames were lost. |
| payload | 0 to 51 | Only signs from 0x20 to 0x7E, no `*`. |
| `*` | 1 | End of the payload. |
| check | 4 | Checksum in hexadecimal, large letters. |
| `LF` | 1 | The byte 0x0A. |

A frame is never longer than 62 bytes. That is what fits into the output buffer of an Uno, so that the program does not have to wait.

The checksum is CRC-16/CCITT-FALSE (polynomial 0x1021, start 0xFFFF, nothing mirrored, nothing added at the end) over everything from the version to the last sign of the payload. The text `123456789` gives `29B1`.

Example, an Uno with a light on pin 13: `STX 1s0A13O*94E0 LF`

## How to tell frames and text apart

- Everything outside of a frame is text of the program. A frame may stand in the middle of a line, because a program can print half a line first. Take the frame out, and the two halves belong together.
- After `STX` comes a digit from 1 to 9. Anything else is text that happens to have the byte 0x02 in it.
- Collect signs up to the star and the four digits of the checksum. When the checksum fits, it is a frame, and an `LF` after it belongs to it.
- When another `STX` comes, a sign that is not allowed, or more than 62 bytes, the frame is broken. Throw it away. Do not show it as text.
- A frame of a later version starts with another digit. Read it over and tell the person to get a newer program.
- Broken and lost frames are not sent again. The full picture repairs what is missing.

## `h`: hello

Sent when the program starts, about every 10 seconds, and when the computer asks. A hello has several frames right after each other. The payload has pairs like `key=value` with `;` between them.

| Key | Meaning |
|---|---|
| `l` | Version of the library. It is in the first frame of a hello. |
| `n` | How pins are numbered in all frames, see below. |
| `v` | Volts of a 1 in thousandths, for example `5000`. Left out when the library does not know. |
| `b` | Name of the board in its Arduino core, for example `AVR_UNO`, or as MicroPython calls it, for example `Raspberry Pi Pico`. |
| `c` | Name of the chip. |
| `p` | Pins that are looked at: numbers and ranges such as `2-13,18`. May come in several frames. |
| `e` | Without a value. This was the last frame of the hello. |

Read over keys that you do not know.

Numbers of the pins, key `n`:

| Value | Meaning |
|---|---|
| `d` | As the program writes them in `digitalWrite`. `A0` of an Uno is 14. |
| `g` | Numbers of the chip: GPIO 5 is 5. ESP32, ESP8266, RP2040. |
| `p` | Port and pin in one number: 16 for each port. PA5 is 5, PC13 is 45. STM32. |

## `s`: state of the pins

The payload is a list without any signs in between. Each item is the number of the pin and one letter, for example `2u13O`.

| Letter | Meaning |
|---|---|
| `O` `o` | Output, 1 or 0 |
| `I` `i` | Input, 1 or 0 |
| `U` `u` | Input with the resistor to plus inside the chip, 1 or 0 |
| `X` `x` | 1 or 0, nobody knows whether it is an output |
| `P` | Output that switches quickly (PWM). Two hexadecimal digits follow: `00` never on, `FF` always on. |
| `S` | Output to a servo. Four hexadecimal digits follow: how long its pulses are, in microseconds, for example `05DC` for 1500. `0000`: it gets none. |
| `N` | The program does not use this pin any more. |

Large letters mean 1, small ones 0.

## `v`: values that were measured

The same kind of list with letters for voltages. Each one is followed by hexadecimal digits.

| Letter | Digits | Meaning |
|---|---|---|
| `A` | 3 | Share of the supply of the measuring pins, `000` to `FFF`. On an Uno `FFF` is about 5 V. |
| `E` | 3 | Share of a voltage that only the person knows, on the pin AREF. |
| `V` | 4 | Thousandths of a volt. |

## When frames are sent

- A picture of the pins at most 20 times a second and values at most 20 times a second, and only pins that changed. When a picture does not fit into one frame, the next one follows as soon as there is room. Small changes of a voltage do not count: noise would fill the line.
- About every 2 seconds each pin is sent again, changed or not. A pin that was not heard of for 6 seconds is not in use.
- The library sends only when the output buffer has room for a whole frame. A program that prints without a pause gets a frame in between after a quarter of a second.

## Asking the board

The computer sends the three bytes `STX ? LF`. The board answers with a hello and with all pins.

The library only looks at the first byte that waits. When it is not `STX`, it belongs to the program and stays there. A question can therefore get stuck behind a text that the program never reads. For this reason the hello also comes without asking.

A program that reads everything itself can catch the question before the library does. Send it only when no hello came on its own.

## With MicroPython

[`coff_link.py`](../coff-link-micropython) sends the same frames over the USB cable, from a timer beside the program of the person. The computer puts it onto the board through the raw mode of MicroPython, so it does not ask who is there. Pins always have the numbers of the chip. Where the text output of a board turns `LF` into `CR LF`, the end of a frame has both.

## Over WiFi

`CoffLinkWiFi.h` and the file for a [Raspberry Pi](../coff-link-pi) send the same frames over the network. The board opens a door, TCP port `2633` unless the program chooses another one, and the computer calls it. Nobody searches for boards: the person types the address.

First both sides show that they know the password. All of this is text, each line ends with `LF`, and a number is 16 random bytes as 32 small hexadecimal digits, new for every call.

```
board     CoffLink 1 <number of the board>
computer  <number of the computer> <proof>
board     ok <proof>
```

- The proof of the computer is HMAC-SHA256 with the password as the key over the text `computer <number of the board> <number of the computer>`, as 64 small hexadecimal digits. The proof of the board is the same over `board <number of the board> <number of the computer>`.
- When the proof does not fit, the board says `no`, closes, and takes no other call for a second.
- When another computer is connected already, the board says `CoffLink busy` in place of the first line and closes.
- The computer checks the proof of the board as well. When it does not fit, it closes: somebody else may be waiting for passwords there.
- A greeting that takes longer than 5 seconds is over.
- A password has 8 to 64 bytes in UTF-8.

Example with the password `coffcoff`, the numbers `00112233445566778899aabbccddeeff` of the board and `ffeeddccbbaa99887766554433221100` of the computer: the computer sends the proof `41addea01adc9e665a8419f7af036d9953775c8c08966809ecb4c66a26738651`, the board answers with `6c17988d07973a3abe119e2adeed8261d4c1afb07725321eeb59ab6d6dc54c04`.

After that come the frames of this page and nothing else. What the program writes with `Serial.print` stays on the cable. The computer sends a single `LF` each second. When the board has heard nothing for 5 seconds, it hangs up, so that it does not wait for a computer that is gone.

The password is never sent, but nothing is encrypted: whoever can read along in your network sees what the pins do. Nobody can switch anything over this line.

## Boards that Coff.dev plays

A program with this library also runs on the simulated boards of Coff.dev. There it says nothing until somebody asks, because the drawing knows the pins already. As the name of the board it sends the one of the catalogue, for example `b=arduino/uno-r3`.
