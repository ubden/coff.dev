# Machine code

An Arduino program becomes a row of numbers before it reaches the chip. Each number is one small instruction: add two registers, switch a pin, jump back. Coff.dev can work in this language too. It opens programs that somebody has compiled, and it runs programs that you write in assembly, the same instructions with names.

Such a program is not read by our interpreter. The chip itself is built here, instruction by instruction, and its time is exact to one cycle of the clock: 62.5 billionths of a second on an Uno. The circuit around it is the same as always, with its lights, displays, motors, meters and the real current of each pin.

## Which boards

| Chip | Boards, for example | Clock |
|---|---|---|
| ATmega328P | Uno, Nano, Pro Mini | 16 MHz, 8 MHz on boards with 3.3 V |
| ATmega2560 | Mega 2560 | 16 MHz |
| ATmega32U4 | Leonardo, Micro | 16 MHz, 8 MHz on boards with 3.3 V |
| ATtiny85 | Digispark | 16.5 MHz |

`coff boards` writes "assembly" behind each of them. Programs for an ESP32, a Pico or an ARM chip do not open, and the message says so.

## Open a compiled program

Put the board on the desk, open "Program" and choose "Open a compiled program", or drop the file on the program. The file is one of these:

- `.hex`, Intel HEX. The Arduino IDE writes it with Sketch > Export Compiled Binary. Each line has a sum that is checked.
- `.elf`, which also holds the names of the functions and variables, and often the line of the source for each instruction. The Arduino IDE writes one next to the `.hex`.
- `.bin`, the bare bytes. They say nothing about themselves, so look twice whether the file is for your chip.

The `.eep` file that lies next to a `.hex` holds only the bytes for the EEPROM and no program, so it does not open on its own.

A file that is broken, cut off, too large or made for another chip gives a message, and your program stays as it was. What runs is the program without its boot loader. If the file holds nothing but a boot loader, the chip begins with that.

The code window then shows what is in the file: its size and how much room is left, its chip, the texts that can be read in it, and a listing of all instructions. Every line has the address, the bytes, the instruction and, when you choose it, what it does in simple words. You can

- search for an instruction, a name or an address,
- follow a jump with Enter and come back,
- stop the program at an address with a click or F9, and go on one instruction at a time,
- save the program as a `.hex` file again.

The program stays in the project, in `program.hex`. Nothing of it is ever run on your computer itself, only on the chip that is built here.

## Write assembly

Choose "Assembly" above the program of a board. This one blinks the light on an Uno:

```asm
#include <avr/io.h>

.equ LED, PB5                  ; the light on the Uno is at D13, that is PB5

.global main
main:
    sbi _SFR_IO_ADDR(DDRB), LED     ; the pin is an output
again:
    sbi _SFR_IO_ADDR(PINB), LED     ; a 1 in PINB turns the pin around
    ldi r18, lo8(1600000)           ; 1,600,000 rounds of 5 cycles are half a second
    ldi r19, hi8(1600000)
    ldi r20, hh8(1600000)
wait:
    subi r18, 1
    sbci r19, 0
    sbci r20, 0
    brne wait
    rjmp again
```

Put the cursor on an instruction, and a line below the program says what it does, which flags it changes and how many cycles it takes. While you write, names of instructions and registers are offered. A mistake is marked at its line with a reason, for example that `ldi` only works with `r16` to `r31`. Click a line number to stop there.

The program is the file `program.S`. Further files go in with `.include "settings.inc"`.

### The two ways to write it

There are two assemblers for these chips, and programs in books use one or the other. Both can be read:

| | avr-as, which the Arduino IDE has | AVRASM2 of Microchip |
|---|---|---|
| Names of the registers | `#include <avr/io.h>` | `.include "m328Pdef.inc"` |
| A name for a number | `.equ LED, 5` | `.equ LED = 5` |
| A name for a register | `#define count r16` | `.def count = r16` |
| Bytes in the program | `.byte 1, 2` | `.db 1, 2` |
| Numbers of two bytes | `.word 1000` | `.dw 1000` |
| Room in the RAM | `.section .bss`, then `.space 2` | `.dseg`, then `.byte 2` |
| Halves of a number | `lo8(1000)`, `hi8(1000)` | `LOW(1000)`, `HIGH(1000)` |
| `.org` and labels count | bytes | words of 2 bytes |
| Address of a table for `lpm` | `lo8(table)` | `LOW(table * 2)` |
| An interrupt | a label such as `TIMER1_COMPA_vect` | `.org OC1Aaddr` and a jump |
| Macro | `.macro` … `.endm`, `\name` | `.macro` … `.endmacro`, `@0` |

Words such as `.byte` and `.org` mean different things in the two. What else stands in the file decides: `.cseg`, `.def`, `.equ` with `=` or a file that ends in `.asm` make it AVRASM2, everything else is avr-as.

A program for avr-as with a label `main` or an interrupt gets the same beginning that the compiler puts in front: the table of interrupts, a zero in `r1`, the stack at the end of the RAM and the start values of your variables. Leave both away and your first instruction stands at address 0.

To try such a program on your own board, put it as a file `program.S` next to an empty program in the Arduino IDE and leave `setup` and `loop` out. Or save it as `.hex` and [load it](real-board.md) from here.

## Look inside of the chip

The tab "Chip" next to the serial monitor shows, while the program runs or stands still:

- **Registers:** `r0` to `r31`, the flags with their meaning, the address of the next instruction, the stack pointer, the cycles so far.
- **In and out:** all registers of the chip by name, with their bits.
- **Memory:** RAM, EEPROM and program memory, each byte by its address.
- **Stack:** what lies on it, which of it may be an address to come back to, and how deep it has been.

After a step, the bytes that changed are marked.

## What the chip does

All instructions of these chips with their flags and cycles, interrupts in their order with the 4 cycles that the answer takes (5 on the ATmega2560), the sleep modes, the watchdog, the prescaler of the clock, and the reason of the last reset.

| Part | What works |
|---|---|
| Pins | Direction, pull-up, turning a pin around by `PINx`, `INT0` and the others, pin change interrupts |
| Timers 0 to 5 | All modes, PWM pins, capture of an input, clock from a pin. On the ATtiny85 and ATmega32U4 the fast timer with its dead time too |
| Serial line (USART) | 5 to 8 bits, parity, 1 or 2 stop bits, double speed, interrupts, and each byte takes the time it takes |
| Analog inputs | References, all channels with the temperature and the amplified differences, free running, start by a timer |
| Comparator | Interrupt and capture |
| SPI | Controller and device, all speeds and modes. Shift registers such as the 74HC595 see every single bit |
| I2C (TWI) | Controller and device, with the status codes of the data sheet |
| USI of the ATtiny85 | Both modes, also as I2C and SPI |
| EEPROM | Keeps its bytes when the program starts again, writing takes its 3.4 ms |
| Writing the program memory | `SPM` in the boot section, page by page, so a boot loader runs |

Programs compiled from Arduino C++ use these parts through their libraries, so an LCD over I2C, NeoPixels, a servo or an ultrasonic sensor work as they do with our interpreter.

## What does not work

Most of these give a message that names the register, once.

- **USB of the ATmega32U4.** `Serial` of a compiled Leonardo program goes over USB and does not arrive. `Serial1` at the pins TX1 and RX1 works, and so does everything else on the chip.
- **The serial line with a clock** (`UMSEL`), and the ninth bit of a byte.
- **A 32 kHz crystal at timer 2.** The pins for it have the 16 MHz crystal on Arduino boards, so the timer stands still, as it does on the real board.
- **Fault protection, PWM6 and the enhanced mode** of timer 4 in the ATmega32U4.
- **`OSCCAL`**, which trims the clock inside of the chip. The clock here is exact anyway.
- **I2C by hand between two boards.** A program that makes I2C itself by switching pins reaches the parts on the desk, but not another board. Two boards with their TWI understand each other.
- **Together with Arduino C++.** A file ending in `.S` next to a sketch, and `asm` within a sketch, give a message. An assembly program runs on its own.
- **Other AVR chips,** such as the ATmega4809 of the Nano Every.

The boot loader of a board is not there, and neither is the second that it waits at the start: your program begins at once.

## How fast it is

Each instruction is decoded once, when the program starts, into a few numbers, and one loop works through them. The parts around it only act when something is due: a timer that counts costs nothing until it runs over or until the program reads it. While the chip sleeps, or jumps to itself and waits for an interrupt, the time leaps to the next event. A loop that only counts down to wait, such as `dec` with `brne`, is worked out in one go as far as the next event, to the same cycle and with the same flags. No program is ever turned into JavaScript.

Seconds on the board for each second of the processor, with Node.js on a laptop from 2020 with four cores that was fully busy with other work at the same time. Measured many times, this is the range. A free computer is faster, and 1 would be as fast as the real board.

| Program | Times the speed of the board |
|---|---|
| Uno that calculates and uses the memory without a pause | 5 to 10 |
| Uno that waits in a counting loop and blinks an LED | 35 to 60 |
| Uno with an interrupt at every overflow of a timer without divider | 6 to 10 |
| Uno that asks for the flag of a timer again and again | 2 to 3.5 |
| Mega 2560 that calculates without a pause | 4 to 7 |
| Two Unos, each with a counting loop and an LED | 3.5 to 6 |
| The example `light-while-asleep` | 35 to 85 |
| The example `number-of-a-letter`, which asks the serial line again and again | 3 to 5 |

If a program is too much for your computer, the head of the desk says how fast it really runs, and the circuit stays right, only slower. To measure it yourself: `node tools/speed.ts --seconds 4 --only light-while-asleep`.

## For those who read the code

The chip is in [packages/avr](../packages/avr), which needs nothing else of Coff.dev: `decode.ts` and `cpu.ts` for the instructions, one file for each part around them, `chips.ts` with the registers of the four chips, `assembler.ts`, and `image.ts` for `.hex`, `.elf` and `.bin`. How it is tied to the circuit is in [packages/sketch/src/chip](../packages/sketch/src/chip).

Everything is written after the documents of Microchip: the AVR Instruction Set Manual (DS40002198) and the data sheets of the ATmega328P, ATmega640/1280/1281/2560/2561, ATmega16U4/32U4 and ATtiny25/45/85. Each instruction is tested against the tables of the manual.
