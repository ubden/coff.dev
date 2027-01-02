# Writing a board or a part

One JSON file describes a board or part completely: pins, limits, drawing, 3D body and texts.

```
boards/<brand>/<model>/board.json
parts/<brand>/<model>/part.json      brand "generic" for things without a brand, such as a resistor
```

The types with all fields are in [types.ts](../packages/catalog/src/types.ts). Check a file and look at it:

```
node tools/check-items.ts --svg out <part of the folder name>     then open out/gallery.html
node tools/check-links.ts <part of the folder name>             asks whether its sources are still there
```

Lines that begin with `hint:` are no mistakes yet. They name a library that the simulator does not know, or GND pins of a chip that nothing joins: look into the sheet and settle it.

## Rules

1. **Every number has a source.** Read the maker's datasheet or manual and write its address, the day you read it, and the page, table or section. A number without a source stays out; a gap is better than a guess.
2. **Every text exists in Turkish and in English.** Write for somebody who sees the word for the first time: short sentences, what it does, what to watch out for.
3. **Draw it yourself.** Take sizes from datasheets and mechanical drawings. Do not copy artwork (Fritzing pictures, pinout posters, photos). Do not draw brand logos; the model name in plain letters is fine.
4. `name` is the maker's model name and is the same in every language. Things nobody calls by a model name also get a `title`, for example `{"tr": "Direnç", "en": "Resistor"}`.
5. New files start with `"review": { "state": "draft", ... }`. It becomes `checked` when a second person has compared pins and limits with the sources.

## Size and position

- Everything is in millimetres. The origin is the top left corner, y grows downwards.
- `size` covers the whole item including parts that stick out, for example a USB socket over the board edge or the antenna of a module. If the circuit board is smaller than that, give its `outline` as a path.
- Put boards upright when their two long sides carry the pins (DevKitC, Nano, Pico) and as they are usually shown otherwise (Uno, Mega).
- Header pins stand on a 2.54 mm grid relative to each other.

## Pins

- `id` is the name in the maker's documents (`GPIO33`, `D13`, `SDA`). If a name exists more than once, number it (`GND1`, `GND2`) and put the printed name in `label`.
- `kind`: `io`, `input`, `output`, `control` (reset, enable), `supply` (power goes in), `rail` (power comes out), `ground`, `passive` (no direction: resistor leg, switch contact), `nc`.
- A signal pin of a sensor is seen from the sensor: the echo pin of an ultrasonic sensor is an `output`.
- `style`: `header` (default, hole with a pin), `hole` (bare hole), `castellated`, `socket` (female header; draw the strip with the `header` symbol), `lead` (leg of a loose part; draw it with `leg`), `contact` (breadboard), `flat` (contact that lies on the board: ring for a crocodile clip, strip of an edge connector, small plug such as Qwiic; draw the gold with `mounting-hole` and `ring`, `silk-path` or `plug`).
- `side`: where the label stands outside the item.
- `functions`: the rules understand `I2C SDA`, `I2C SCL`, `SPI MOSI`, `SPI MISO`, `SPI SCK`, `SPI CS`, `UART TX`, `UART RX`, `PWM`, `ANALOG OUT` (sensor output that must be measured), and every name that starts with `ADC` (board pin that can measure). They must be written exactly like this and stand on the pins the board uses for them by default. Other names, such as `I2C1 SDA`, are only shown.
- Words for the legs of transistors and drivers: `BASE` (needs a current, so a resistor), `GATE` (needs a voltage, see the limit `turnOnVolts`), `SINK` (connects the load to ground when it is on: collector of an NPN, drain of an N-channel MOSFET, open output of a driver). An open output never pushes a wire up, so it needs a pull-up resistor; the rules say so when a board pin reads it without one. The legs themselves are `passive`; the outputs of a driver chip are `output` and `optional`.
- The legs of an item of the category `led` are called `A` (plus) and `K` (minus); the rules find the direction of the light by these names. Diodes (category `semiconductor`) use the same two names. The first leg of a capacitor with a plus side is `+`, the second `-`; capacitors without one use `1` and `2`. The category of all capacitors is `passive`.
- `limits`: a limit that holds for this pin only, for example 50 mA for the 3.3 V pin while the 5 V pin gives 500 mA. It wins over the limit of the whole item. Allowed are `railMilliampsMax`, `logicVolts`, `outputVoltsMax`, `ioVoltsMax`, `inputHighVoltsMin`, `ioMilliampsSafe`, `ioMilliampsUp`, `ioMilliampsMax`, `pwmHertz`, `forwardVolts`, `forwardMilliampsMax` and `pulseMilliampsMax`. Give a sensor with `ANALOG OUT` its `outputVoltsMax` when it stays below the supply voltage; without it the rules expect the full supply voltage on the wire.
- `adjustable`: a `rail` whose voltage the user sets. `{"prop": "volts"}` names a setting with a number, for a module with a screw, or a choice of volts such as `"5"` and `"3.3"` for a jumper that sits in one of a few places; `"0"` gives nothing. With `"most": "milliamps"` a second setting holds the milliamperes that it never gives more of, as a bench supply does: it lowers its voltage at the limit instead of being shorted. `{"pin": "ADJ", "volts": 1.25}` is a regulator with two resistors: the rules find them in the circuit and work out the voltage.
- `converts`: a `rail` behind a coil that is switched on and off. `"down"` gives less than comes in and takes less current than it gives; `"up"` gives more and takes more. A regulator without it (7805, LM317) turns what is too much into heat, so the same current goes in and out.
- `enable`: on a `rail`, the name of the `control` pin that switches it off while it is at 0. With nothing on that pin the `rail` works.
- `switched`: on a `rail` of a board that the program switches, for example `{"by": "GPIO39", "at": 1}`: there is power only while that pin of the chip is at 1. The pin stands in `pins` or in `internal`. Until the program sets it the `rail` is off; `"starts": true` says that it is on.
- `ownSupply`: a `supply` pin that must not be fed from the board, for example the motor supply of a driver.
- `optional`: a pin that usually stays free, for example the second bus of a sensor or a board pin that is wired to the board's own memory. Every other input of a CMOS chip (`inputHighVoltsMin` with `ofSupply`) needs a wire, or the rules warn. The app does not suggest a wire for it and does not count it as a free pin.
- `notes`: things a beginner would trip over. `danger` can damage something, `caution` causes wrong behaviour, `info` is good to know.
- `joined`: pins that are the same wire inside the item, for example all GND pins. Look for it in the sheet: some chips have several GND pins that have to be joined outside.
- `bridges`: pins that a jumper cap, a solder bridge or a switch on the item joins while a setting has a certain value, `[{"prop": "jumper", "at": "on", "pins": ["VCC", "JD-VCC"]}]`. Draw the cap with the symbol `jumper`; its `set` names the setting, and `places` says for each value by how many pins it is pushed along the row.
- `cut`: on a `supply` pin, a switch on the item itself: `{"prop": "button", "at": "off"}` lets nothing in while the setting has this value.
- `contacts`: pairs of pins that a button, switch or knob connects. A button has one pair, `[["1", "3"]]`; a switch with three legs has two, the common leg first: `[["2", "1"], ["2", "3"]]`. A potentiometer gives its wiper and both ends in the same way. Every part of the category `switch` needs it; the wiring check looks through these pairs. If none of the pins in the pairs is a supply or ground, as in a relay or an optocoupler, the check treats them as a circuit of their own. A relay names the contact that is closed at rest first.
- `closedAtRest`: the places in `contacts` that are closed while nobody touches the button and open while it is held, `[0]` for an emergency stop or a door contact. A switch with two ways does not need it.
- `varies`: a part with two legs whose resistance follows light, heat or something else: what changes it, and the resistance at two or more steps from one end to the other. With power on, the user moves between them. For light a step can name its `lux`, so that a robot sees a lamp.
- `leds`: lights inside the item, plus leg first, for example `[["R", "K"], ["G", "K"], ["B", "K"]]`. The check looks for a resistor in the way of each one. If the colours differ, give the pins their own `forwardVolts` and `forwardMilliampsMax`. A plain LED with the legs `A` and `K` needs no entry.
  Lights that share both legs with others, as in a display with several digits or a matrix, need a name as third entry: `["a", "DIG2", "1a"]`. It is the name that the drawing uses after `light:`: digits count from 0 at the left, so `0a` to `3g`, `0dp` and `colon`, or `colon1` and `colon2` where its dots take turns; the dots of a matrix are `row,column` from the top left, `0,0` to `7,7`. Lights of two colours in one place end with `:R`, `:G` or `:B`, and the two of an LED with two legs are `R` and `G`, one in each direction: `[["2", "1", "R"], ["1", "2", "G"]]`. The circuit works out each light between its two legs, and what a person sees is the mean over time. Limits stand at the plus leg of a light.
- `diodes`: diodes inside the item, anode first, for example the four of a bridge, `[["AC1", "+"], ["AC2", "+"], ["-", "AC1"], ["-", "AC2"]]`, or the two of a `BAV99`. They share `forwardVolts` and `forwardMilliampsMax`, which holds for each leg that has only one of them, and in a bridge for the whole. A plain diode with the legs `A` and `K` needs no entry.
- `resistors`: resistors on the item, each between two of its pins or places inside, `[["G", ".g", 220]]`. A place inside has a name that begins with a point, and `leds`, `diodes` and `contacts` can use it too: `"leds": [[".g", "GND"]]` is the lamp behind that resistor. In the drawing and in the limits such a lamp goes by the pin in front of its resistor, `"light": "light:G"`.
- `i2c`: the addresses a part can have, the one it is delivered with first. If legs choose the address by being on plus or on ground, list them in `legs`, the one that counts 1 first, and give all addresses in counting order. If one pin tells more things apart, or its own resistor holds it at 1, use `leg` with an address for each thing it can be joined to: `{"pin": "ADDR", "ground": "0x48", "plus": "0x49", "sda": "0x4a", "scl": "0x4b"}`. `"bare": true` marks a part without resistors from SDA and SCL to plus; the check then asks for them. `"ohms": 4700` says how large the resistors are that a part brings along; they decide how fast the lines climb on the oscilloscope. Where nothing is said, 10 kΩ is taken.

## Limits

Only the names in [limits.ts](../packages/catalog/src/limits.ts) are allowed; the unit belongs to the name. `where` says where in the source the number stands, `when` under which condition it holds.

If a number depends on a setting, `by` names the setting and gives a value for each choice; `value` is used for all others:

```
"forwardVolts": {"value": 1.9, "by": {"prop": "color", "values": {"blue": 3.3, "white": 3.3}}, "source": "datasheet"}
```

Inputs of many chips follow their own supply: they read "1" from 0.7 x VCC on and take no more than VCC. `ofSupply` gives that share; `value` is the number for the usual supply and is what the page shows:

```
"inputHighVoltsMin": {"value": 3.5, "ofSupply": 0.7, "source": "datasheet", "when": {"tr": "VCC 5 V iken. ...", "en": "With VCC at 5 V. ..."}},
"ioVoltsMax": {"value": 5, "ofSupply": 1, "source": "datasheet"}
```

Some chips are strong towards GND and weak towards plus. `ioMilliampsSafe` then holds towards GND and `ioMilliampsUp` for a pin that is 1. A speaker or a buzzer with a coil gets `coilOhms` and is heard as fast as its voltage changes; one that beeps by itself gets `toneHertz`.

`pwmHertz` is the speed of PWM on a board when a program sets nothing else. Pins with another speed get their own.

A `rail` behind a coil (`converts`) gives the limit `efficiencyPercent` of what it takes, and the current it takes follows from that and from both voltages. Read the number from the curve that is closest to the usual voltages of the module, and say in `when` which curve it was. Without it nothing is lost.

A setting with a number takes the nearest value it knows when a file asks for less or more than `min` and `max`.

Boards also name the speed and memory of their main chip: `clockMegahertz`, `flashKilobytes` (memory for the program), `ramKilobytes` and, where there is a chip for it, `psramKilobytes`. Use the memory that belongs to the board as it is sold: a separate memory chip counts when programs are stored in it. 1 MB is 1024 KB. When a board is sold with different sizes, write the smallest one and name the others in `when`.

`ioMilliampsTotal` is what all outputs may give together. With power on, the app adds up the pins of a board; at a chip it looks at the current through the supply and ground legs.

### Values of semiconductors

With these limits the circuit calculation follows the real part. All of them are optional: without one it uses the usual value in the last column.

| Limit | Meaning | Without it |
| --- | --- | --- |
| `forwardMilliamps` | the current at which `forwardVolts` was measured, for LEDs, diodes and the light of an optocoupler | LED: `forwardVolts` belongs to a small current. Diode: `forwardMilliampsMax` |
| `pulseMilliampsMax` | what an LED survives while it is on for a tenth of the time at most, as in a display whose digits take turns; needs `forwardMilliampsMax` beside it | the app only looks at the mean |
| `zenerMilliamps` | the test current of `zenerVolts` | 5 mA |
| `zenerOhms` | the dynamic resistance at that current; it says how far the voltage falls with less current | 6 Ω |
| `currentGain` | how many times the base current can flow from C to E | 100 |
| `baseVolts` | voltage between B and E while 2 % of `switchMilliampsMax` flow. Above 1 V the app takes it for two transistors in one (Darlington), which also keeps about 0.7 V between C and E | 0.7 V |
| `transferPercent` | share of the light current that an optocoupler passes on | 50 % |
| `thresholdVolts` | voltage at G at which a MOSFET starts to open | half of `turnOnVolts` |
| `onOhms` | resistance between D and S with `turnOnVolts` at G | 0.1 Ω |
| `closeVolts`, `openMilliamps` | for a transistor that is open by itself (JFET): how far G has to go to the other side of S until it is shut, as a positive number, and the current between D and S while G and S are at the same voltage | none, both are needed |
| `gateVolts`, `gateMilliamps`, `holdMilliamps` | for a `thyristor`: what its gate takes to open it, and the current that keeps it open | none, all are needed |

Take the typical value. If the sheet has none, take the smallest one for a gain and the middle of the smallest and the largest one for a threshold, and say in `when` which one it is. If a value was read from a curve, say so in `where`. Leave out what the sheet does not say.

A MOSFET between shut and open follows a square law: nothing flows below `thresholdVolts`, above it the current grows with the square of the rest. The curve is drawn through the one point that the sheet gives, `onOhms` at `turnOnVolts`. So an IRF520N with only 5 V at its gate carries part of the current, and some more voltage than `turnOnVolts` lowers the resistance a little further. This is good enough to see whether a motor turns or an LED lights up. The curves in the sheet are better close to the threshold.

## Settings

`props` lists what a person chooses for a placed part, such as the value of a resistor. There are three kinds:

```json
"props": {
  "ohms": {"type": "number", "label": {"tr": "Direnç", "en": "Resistance"}, "unit": "Ω", "default": 220, "min": 0, "max": 10000000},
  "color": {"type": "choice", "label": {"tr": "Renk", "en": "Colour"}, "default": "red", "options": [{"value": "red", "label": {"tr": "Kırmızı", "en": "Red"}}]},
  "name": {"type": "text", "label": {"tr": "Ağın adı", "en": "Name of the network"}, "default": "Coff-WiFi", "least": 1, "most": 32}
}
```

A button whose maker says how long its contact bounces has that time in `limits` as `bounceMillisMax`. In a running circuit its contact then opens and closes a few times after each press and release, as a real one does. A choice `bounce` with the values `yes` and `no` lets a person switch that off.

A `text` has at most `most` bytes, and `least` bytes or none at all; with `least` 1 it cannot be left empty. `hint` says under the field which words are right. A value that does not fit counts as the default.

## Behaviour

`works` tells the circuit calculation what a chip does with its pins. A chip with it works in a circuit with power on: a 555 blinks, a counter counts, a driver turns its motor. Its `supplyVoltsMin` says when it switches off: `h-bridges` and `step-driver` watch their supply like the real ones and stop below 94 % of it, other chips stop below 82 %, and `amplifiers` get weaker below one half.

```
"works": {
  "as": "gates",
  "gates": {"1Y": ["nand", "1A", "1B"], "2Y": ["nand", "2A", "2B"]},
  "drive": [{"supply": 4.5, "high": [[0.2, 4]], "low": [[0.17, 4]]}],
  "source": "datasheet",
  "where": "Electrical characteristics, typical values"
}
```

- `as`: one of the behaviours in [works.ts](../packages/catalog/src/works.ts), with a sentence about each: `gates`, `timer`, `ring-counter`, `counter`, `shift-out`, `shift-in`, `decoder`, `data-selector`, `digit-driver`, `digit-counter`, `flip-flops`, `jk-flip-flops`, `latches`, `one-shots`, `comparators`, `amplifiers`, `shunt`, `current-sensor`, `load-cell`, `pull-downs`, `pull-ups`, `half-bridges`, `h-bridges`, `thyristor`, `selector`, `changeovers`, `relays`, `switches`, `switched`, `sensor`, `ranger`, `servo`, `motor`, `laser`, `stepper`, `step-driver`, `photodiode`, `phototransistor`, `solar`, `encoder`, `level-shifter`, `flasher`, `felt-contact`, `gas-cell`, `heat-diode`, `ir-receiver`, `crystal` and `signal`.
- `pins`: which pin does which job, one name or a list. The jobs of each behaviour are in the same file. Lists that belong together stand in the same order: the first input belongs to the first output.
- `drive`: how strong the outputs are. Each pair is the voltage that the output loses and the current in mA that flows then, both rising. `high` counts from the supply down, `low` from ground up. In the example a pin that is 1 loses 0.2 V at 4 mA, so 4.3 V are left of 4.5 V. Take the typical values of the datasheet, not the guaranteed ones: the app shows what usually happens. Give several supplies when the datasheet has them; the app works out the ones in between. A first pair with 0 mA says that nothing flows below that voltage. An entry with `pins` holds only for the outputs it names, for example `{"supply": 4.5, "pins": ["SER OUT"], "high": [[0.3, 4]], "low": [[0.3, 4]]}`: use it when some outputs are stronger or weaker than the others. For `switches`, `selector`, `changeovers` and `relays` the first pair with a current gives the resistance of the closed contact; it is worked out for the supply the chip gets.
- `levels`: when an input changes to 1 (`up`) and back to 0 (`down`), as a share of the supply or, with `"of": "volts"`, in volts. Needed for Schmitt triggers and for inputs that do not follow the supply. Without it an input changes at half the supply.
- `open`: inputs that something on the module holds at 1 while no wire is connected, for example a jumper. The inputs of old TTL chips such as the 74LS00 belong here too.
- `lights`: inputs that are the small light of an optocoupler, each with the pin at which its current comes out again and the ohms in front of the light, for example `{"PUL+": ["PUL-", 330]}`. Such an input is measured against that pin and needs no common ground. With 0 ohms the light is one of the `leds` of the item, and the resistor is a part of its own. An input that is also in `inverts` lights up at 0, and the pin beside it is its plus, as on most relay boards.
- `relays` can name the pin that feeds the coils in `power`, such as `JD-VCC`. Without it the coils hang on the supply of the item.
- `inverts`: pins that work the other way round. The behaviour says for each job whether it works at 1 or at 0; list an input here when the chip does the opposite, for example a counter that counts when its clock falls, or a `load` that works at 0. An output in the list shows the opposite.
- `frees`: outputs that let go while an input is 1, for example `{"1OE": ["1Y1", "1Y2"]}`. An enable pin that works at 0, as most do, needs nothing more: at 1 the outputs let go. One that lets go at 0 also belongs in `inverts`.
- `gates` also goes with the other chips that switch. A name with a dot in front is a wire inside the chip, and `pins` can use it: `"gates": {".reset": ["and", "R1", "R2"]}` with `"pins": {"clear": ".reset"}`. Each wire comes before the line that uses it.
- `waits`, `counts` and `places`: for a `counter`. Inputs that only work at the next clock, how many numbers it counts through, and the bit that each output shows where some have no pin.
- `reach`: for `amplifiers` and `comparators`, how many volts their inputs have to stay above ground and below the supply to be understood, `[0, 1.5]` for the LM358. A number below zero lets them go beyond. The app says so when an input is outside; a comparator only when both of a pair are. Leave it out for inputs that go from rail to rail.
- `both`: a `thyristor` that passes current in either direction, a triac. Its `anode` is MT2 and its `cathode` MT1. One that a light opens names the light in `leds` and has no `gate`; `gateMilliamps` is then the current through the light. Every thyristor needs the limits `forwardVolts`, `gateMilliamps`, `holdMilliamps` and, with a gate, `gateVolts`.
- `tails`, `until`, `gain` and `volts`: for digits with tails at 6 and 9, for the share of the supply at which the pulse of `one-shots` ends, for `amplifiers` with a fixed amplification and for the voltage that a `shunt` holds.

- `gives`: for a `sensor`, what each output does for each value of the surroundings, for example 10 mV for each degree. Points in between are worked out.
- Next to the values an output in `gives` can have `sinks` (resistance while it pulls to ground), `holds` and `rests` (seconds that it stays at its largest value, then seconds in which it notices nothing) `swings` (times a second that it goes up to its value and down by the same amount on the other side of its first one, as the signal of a microphone) and `snaps` (it jumps between two values and keeps the one it has in between; with `both` a value below zero does the same as one above, as in a magnet switch that answers to either pole). `below` is the voltage that always stays between the output and the supply.
- `warms`: for a `sensor`, what it does in the first `seconds` after its power came on. With `feels` it starts at that value and sinks to the real one, as a gas sensor does; with `stirs` it reports something at those seconds although nothing is there, as a motion sensor does. The app says how long that goes on and has a button to skip it; a check of a lesson skips it with `"warm": true`.
- `hears`: for a `ranger`, the microseconds that the `pulse` at its trigger has to last, the milliseconds that `echo` stays 1 when nothing comes back (`lost`), the centimetres that something too `near` gives, and the ones from which on it is too `far`.
- `closes`: for a `felt-contact`, a switch that something around it moves and that needs no supply: `{"of": "shaking", "from": 1, "to": 1, "swings": 20, "lasts": 0.002}` touches twenty times a second for 2 ms while it is shaken, and a tilt switch is closed `from` one angle `to` another. `rests` is for a contact that is closed at rest.
- `cell`: for a `gas-cell`, a gas sensor without a board: its resistance in `kiloohms` at some values of `of`, the `volts` of its heater for which that holds, the `seconds` it takes to get warm, and with `cleans` the higher voltage that cleans it. `ohms` is the heater.
- `perKelvin`: for a `heat-diode` such as the LM335, volts for each kelvin. A resistor has to feed it.
- `light` and `sees`: for a `phototransistor` or a `photodiode`, microamperes at some values of lux, and microamperes for each mW/cm² of the infrared LEDs on the same desk. One with a black case only has `sees`.
- `hertz`: the carrier of an `ir-receiver`, 38,000 without it, or the beat of a `crystal`. `steady` belongs to a receiver that also answers to light without pauses.
- `wipes`: for a `shift-out` whose `clear` empties the outputs at once too.
- `lamp`: for a `sensor` that looks at a light of its own, plus and minus of that light. Without power it sees nothing, as if it felt its largest value.
- A `load-cell` also has `gives`, for its pin `up`: how far that comes above `down`, as a share of the supply. `ohms` is the resistance from `plus` to `minus`. An `hx711` names the pins for the cell in `excite` and `cell`.
- `turns`: for motors, how far and how fast they turn, and which pulse means which angle. A `servo-endless` takes `pulse` as full speed one way and the other, `still` as the microseconds around the middle that leave it standing, and `speed` at the voltage `at` of its `draws`.
- `trips`: for a `fuse` that recovers, the amperes that it always `holds`, those `at` which it always trips, `fast` as amperes and the seconds after which it has tripped with them, and the `watts` that keep it hot then. It needs the setting `ohms` for its resistance when cold.
- `melts`: for a `fuse` with a wire, from how many times its rated current on the wire melts. Nothing flows then until somebody puts in a new one. Its limits `fuseMilliamps`, `meltEnergy` (the I²t of the sheet) and `coldOhms` say when that happens; they usually follow the setting with the rated current.
- `stores`: for an `eeprom`, its `bytes`, the bytes of a `page`, the `milliseconds` that storing a page takes, and `addresses` for small ones that answer at several addresses in a row, one for each 256 bytes. An `fram` and an `fram-spi` only need the `bytes`, because they store without a pause.
- `pulls`: for a `solenoid`, the volts `at` which its rod starts to move and the ones that still `holds` it. Its wire has the limit `coilOhms`. Shapes with `moves` go with the rod.
- `spins`: for a `motor`, turns a minute without a load at some voltages. The first pair has 0 turns and is the voltage at which the motor just stands still. A motor on a module whose signal pin switches it through a transistor names that pin in `pins` as `in`.
- `draws`: for a `motor` without anything else inside, its current in milliamperes at the voltage `at`: `free` when it turns without a load, `held` when its shaft cannot turn. From these two the motor takes much current when it starts and little when it runs, slows down under a load, and brakes when its two wires touch each other. Such a motor needs the sense `load` in `senses`. `torque` is what holds its shaft at that voltage, in newton-millimetres (1 kg·cm is 98); a robot uses it to work out how much its weight, a slope or a wall slows its wheels down.
- `steps`: for a `motor` with an encoder on its back, how often its two outputs change together while the shaft turns once. The outputs are the pins `a` and `b` in `pins`; `a` changes first when the motor turns the way it does with plus at `plus`. For a fan with a wire for its speed, the pin `tacho`: how often that wire changes in one turn, 4 for two pulses. It only pulls to ground, so it needs a pull-up.
- `blinks`: for a `flasher`, an LED that blinks by itself: how often in a second (`hertz`) and how many `milliamps` while it shines, each at two voltages or more. Its plus leg is a `supply` and the other one a `ground`, because the chip in it is fed by them.
- `light`: for a `photodiode` or a `solar` panel, microamperes at some values of lux. A panel also has `volts`: what it reaches in its brightest light when nothing is connected.
- `sizes` and `amps`: for a `step-driver`, the parts of a step for each setting of its pins, and the current that the knob on the board is set to.

A new behaviour is a function in [chips.ts](../packages/project/src/chips.ts) or, for things that move or feel, in [movers.ts](../packages/project/src/movers.ts). It needs a test with a real part from the catalogue.

### Parts that understand messages

Displays, digital sensors and other parts with I2C, SPI or a protocol of their own have the name of their chip as behaviour: `"as": "ssd1306"`. The names are in the list `DEVICES` in the same file. Their pins need the right `functions`, such as `I2C SDA` or `SPI SCK`, because the app follows the wires from there to the board. An `ssd1306` or `sh1106` listens to I2C; with `"pins": {"command": "DC", "select": "CS", "reset": "RES"}` and the functions of SPI it listens to SPI instead.

- `glass`: `"ips"` for an `st7735` whose glass is of the IPS kind: its memory is counted from another place, it needs the command for inverting, and red and blue change places.
- `taps`: for the resistors with a sliding contact that a program moves (`mcp4131`), 128 or 256 steps. Two of them in one chip stand as lists in `high`, `slide` and `low`.
- A loose clock chip (`ds1307`, `pcf8563`) names the two legs of its `crystal` and, if it has one, the leg of its `battery`. Without a `crystal` between them it stands still, without a battery it forgets the time with the power. A module that has both on board names neither.
- `st7789-eight` is an `st7789` that gets eight bits at once. Its `pins` name `write` and `data`, the lowest bit first; `read` may stay out.
- A `max7219` or a `tm1637` without lights of its own names the legs that lead to them: `segments`, the one of bit 0 first, and `digits`. Then it lights what hangs there one digit after the other, in the circuit and at the speed of the real chip. `current` is the leg whose resistor sets how much flows.

A part with more than one chip tells of the first one in `works` and of the others in `also`. Each has its own name, behaviour and, over I2C, its own address:

```json
"works": {"as": "ds3231", "source": "datasheet"},
"i2c": {"addresses": ["0x68"], "source": "datasheet"},
"also": [{
  "title": {"tr": "Saat modülünün belleği", "en": "Memory of the clock module"},
  "works": {"as": "eeprom", "stores": {"bytes": 4096, "page": 32, "milliseconds": 10}, "source": "memory"},
  "i2c": {"addresses": ["0x57", "0x56"], "setting": "memory", "source": "schematic"}
}]
```

All of them use the pins of the part. `setting` names the setting that holds the address where it is not called `address`; `i2c` of the part itself can use it too. Without a setting the first address counts.

A chip that is soldered on a board stands in `aboard`, for example the display of a board:

```json
"aboard": [{
  "title": {"tr": "Karttaki OLED ekran", "en": "The OLED display on the board"},
  "legs": {"SDA": "GPIO17", "SCL": "GPIO18", "RST": "GPIO21"},
  "works": {"as": "ssd1306", "pins": {"reset": "RST"}, "source": "schematic", "where": "Page 1, OLED"},
  "i2c": {"addresses": ["0x3c"], "source": "schematic"},
  "screen": "screen",
  "switched": {"by": "GPIO36", "at": 0}
}]
```

- `legs` names the legs of the chip and the pin of the board behind each. That pin stands in `pins` or in `internal`. `SDA`, `SCL`, `SCK`, `MOSI`, `MISO` and `CS` also tell what the leg is for; with `T_` in front they belong to the touch chip of a display.
- Some need neither I2C nor SPI, only pins: `light-grid` for bare LEDs in rows and columns, `pin-speaker` for a speaker or a buzzer (`legs` has `IN`), `pin-microphone`, `bit-microphone` with its two wires `CLK` and `DATA`, and `pin-sensor` for a light or temperature sensor that only makes a voltage (`OUT`, with its curve in `gives` as on a module; its measure must be in the `senses` of the board). [Circuit Playground Express](../boards/adafruit/circuit-playground-express/board.json) has the last two. `"lights"` is the `id` of the `light-field` that a `light-grid` lights. [BBC micro:bit V2](../boards/bbc/microbit-v2/board.json) has the first three.
- `screen` is the `id` of the display in `drawing`. `turned` is 90, 180 or 270 when the glass lies turned on the board: so far clockwise from the place in which the chip shows an upright picture.
- `board-matrix` stands for lights in rows and columns on the board itself, as on the Arduino UNO R4 WiFi. `lines` are the pins of the chip between which they lie, and `screen` is the `id` of a `light-field` in `drawing`.
- `switched`: the chip has power only while this pin of the board is at `at`. Until the program sets the pin there is none; `"starts": true` belongs to boards where a resistor or the start-up code of the core sees to it.

The slot for a memory card on a board is such a chip too:

```json
"senses": [{"id": "cardOut"}],
"aboard": [{
  "title": {"tr": "Karttaki hafıza kartı yuvası", "en": "The memory card slot on the board"},
  "legs": {"SCK": "IO14", "MOSI": "IO15", "MISO": "IO2", "CS": "IO13", "D1": "IO4", "D2": "IO12"},
  "works": {"as": "sd-card", "pins": {"select": "CS"}, "source": "spec", "where": "Page 1, Support TF card"}
}]
```

- The legs have the names of SPI also where programs use `SD_MMC.h`: `SCK` is CLK, `MOSI` is CMD, `MISO` is D0 and `CS` is D3. Leave out `D1`, `D2` and `CS` where the board does not join them.
- The sense `cardOut` lets a person take the card out. Its files show up in the app and stay with the board.
- A board whose core knows other pins for the slot than the usual ones needs a line in `SLOTS` (for `SD_MMC.h`) or `CARD_LINES` (for `SD.h`) in [board.ts](../packages/sketch/src/board.ts).

A chip that drives motors or relays on a board is one as well. It belongs to the circuit, and what it switches comes out at the screws of the board:

```json
"aboard": [{
  "title": {"tr": "Karttaki motor sürücü", "en": "The motor driver on the board"},
  "legs": {"GP8": "GP8", "GP9": "GP9", "M1A": "M1A", "M1B": "M1B"},
  "works": {
    "as": "h-bridges",
    "gates": {".a1": ["not", "GP9"], ".b1": ["not", "GP8"]},
    "pins": {"in": [".a1", ".b1"], "out": ["M1A", "M1B"], "power": "VCC"},
    "levels": {"up": 2, "down": 0.8, "of": "volts"},
    "source": "datasheet", "where": "Table 3: both inputs low brakes, both high lets the motor run free"
  },
  "supply": {"pins": ["VIN"], "own": 4.6, "source": "datasheet", "where": "Table 2: with USB only the motors get the voltage of the USB less 0.4 V"}
}]
```

- `works` is the same as for a [part that switches](#behaviour), such as `h-bridges`, `half-bridges` and `relays`. `legs` also names the screws, and `VCC` and `GND` are always there.
- `supply` says where `VCC` gets its current from: the first of `pins` that has a wire, else the board itself with the volts in `own`. Without `own` the motors stand still until a battery is connected.

So is a digital microphone. It has a clock and a data line, and the slider of the board says how loud it is:

```json
"senses": [{"id": "loudness"}],
"aboard": [{
  "title": {"tr": "Karttaki mikrofon", "en": "The microphone on the board"},
  "legs": {"CLK": "GPIO42", "DATA": "GPIO41"},
  "works": {"as": "i2s-mic", "pins": {"clock": "CLK", "data": "DATA"}, "source": "wiki", "where": "Usage of the microphone"}
}]
```

A board with a camera, or with a socket for one, names it in `camera`:

```json
"senses": [{"id": "view"}],
"camera": {"sensor": "OV2640", "pins": {"PWDN": 32, "RESET": -1, "XCLK": 0, "SDA": 26, "SCL": 27, "D0": 5, "D1": 18, "D2": 19, "D3": 21, "D4": 36, "D5": 39, "D6": 34, "D7": 35, "VSYNC": 25, "HREF": 23, "PCLK": 22}, "lamp": "IO4", "source": "camera-pins"}
```

- `pins` has the numbers of the chip as programs write them, -1 for a line that is not joined. The lists of Espressif count the data lines from Y2 to Y9; here they are D0 to D7.
- `lamp` is the pin of a bright lamp beside the camera. `"socket": true` belongs to boards that are sold without the camera.
- The sense `view` lets a person choose what the camera sees. The pictures are drawn in [packages/sketch/src/view.ts](../packages/sketch/src/view.ts). In the app a person can also hold up a picture, or let the board see what the camera of the computer sees.

`ohms` belongs to chips that measure a current through a small resistor on the module (`ina226`, `ina260`, `ina3221`; the `ina219` has 0.1 Ω without it) and to resistors with a sliding contact that a program moves (`mcp4131`, `x9c103`: the resistance between the two ends).

What the bytes mean is written once for each chip, in [packages/sketch/src/devices](../packages/sketch/src/devices). The libraries that programs use to talk to them are in [packages/sketch/src/libraries](../packages/sketch/src/libraries). A new chip needs a class in the first folder and usually a library in the second, both written by us from the datasheet and the public functions of the library. Do not copy code from libraries under the GPL or LGPL. The test runs a real program against a real part, as in `oled.test.ts`.

## What a sensor feels

`senses` lists what a person can change around a part while the power is on. Each entry becomes a slider or a button in the app.

```
"senses": [{"id": "celsius", "min": -40, "max": 80, "source": "datasheet"}, {"id": "humidity"}]
```

`covered` and `away` are for parts that wait for infrared light: something stands in front of them, and the sending LED is so many metres away. `pads`, `fields` and `keys` can be held with several fingers.

An infrared LED says in `infrared` how strong its light is: `{"milliwatts": 72, "at": 100, "source": "datasheet"}` are 72 mW/sr at 100 mA. Receivers and phototransistors on the same desk see it, also when another board sends.

A board can have `senses` too, for the chips in its `aboard`: with `roll`, `pitch` and the others of a motion chip a person holds and turns the board.

The names, units and usual ranges are in [senses.ts](../packages/catalog/src/senses.ts). Give `min` and `max` only where the part has another range than usual, with the source for it.

## Features

`features` lists what the item brings along, each with its source. The names are in [features.ts](../packages/catalog/src/features.ts): radios, the USB socket and things on the board such as a camera or a microphone.

```
"features": [
  {"what": "wifi", "source": "module", "where": "Section 1.1"},
  {"what": "usb-c", "source": "guide", "where": "Board description"}
]
```

A radio counts only when the board as it is sold can use it.

## Breadboards

A breadboard has the category `breadboard` and a pin for each hole. Every group in `joined` is one piece of metal, so a power line that ends in the middle is two groups; the warnings then say which two holes to join. The symbol `breadboard` draws its printed lines with a gap of `cut` millimetres there. Parts stand in holes of the style `contact`, and in `hole` on boards for soldering.

## Drawing

`drawing` is a list of symbols, first is lowest. `use` names the symbol, `at` is the middle of it, `rot` turns it clockwise in degrees. The symbols and their parameters are in [board.ts](../packages/catalog/src/symbols/board.ts) (things soldered on a board), [loose.ts](../packages/catalog/src/symbols/loose.ts) (loose parts and bigger bodies), [through.ts](../packages/catalog/src/symbols/through.ts) (chips with two rows of legs, transistors, diodes, wires, number displays, keypads), [sockets.ts](../packages/catalog/src/symbols/sockets.ts) (USB-A, HDMI, network, audio and card sockets, flat cable clamps, cameras, antennas, light fields) and [fuses.ts](../packages/catalog/src/symbols/fuses.ts) (fuses that show their rated current); the JSON name of each is in [index.ts](../packages/catalog/src/symbols/index.ts).

- A `screen` with `"round": true` is a circle with the width `w`, as on the small displays for watches. `colors` on one of the kind `oled` gives its dots another colour than white, from the top with the number of rows: `[["#ffd84a", 16], ["#5cb8ff", 48]]` is the one with a yellow line over a blue field.
- `pcb.color` is the lacquer of the board; `tan` is a bare one without any.
- Pads and printed pin names are drawn automatically from `pins`. `pcb.pinText` sets letter size and distance; `max` is the room for a name.
- Give a symbol an `id`, `title` and `info` when it is worth clicking: main chip, regulator, connector, button, light. The info text says what it does in one to three sentences.
- `"$name"` takes the value from `props`, for example the colour of an LED.
- A `light-field` with `lit`, the colour of its LEDs, shows what a `light-grid` in `aboard` does. Without it the lights stay dark.
- `light` connects a light to a signal: `power`, `pin:D13` (on while high), `pin-low:D13` (on while low; on a module both stay dark without power, unless the light hangs on the signal itself) or `lit` (current flows through the part; loose LEDs have this on their own).
- `data` on an `rgb-led` of a board is the pin that sends it the colour, and `feeds` the pin that has to be high first because it gives the light its power. `"order": "RGB"` belongs to the few lights that want red first. Programs then light it with `rgbLedWrite` or with the NeoPixel libraries.
- `internal` lists pins of the main chip that do not reach the edge of the board but drive a light on it or hang on a button, for example `["GP25"]` on the Pico. Only `light`, `data`, `feeds`, `hand` and the chips in `aboard` can use them.
- `hand` says what a person can do at this place while the power is on, in the drawing and in 3D: `press:0` holds the first of the `contacts` closed, `press:GPIO0` holds the button of a pin on a board down (the pin is then at ground), `flip:0` changes a contact over with each click, `flip:D7` does the same with a switch on a board that joins this pin with ground, `keys` makes one button of each key of a keypad, `turn` turns a knob and `turn:notches` a sensor that counts turns, `stick` pushes a joystick, `feel:touch` holds a finger on a sensor, `touch:P0` lays one on a gold pad of a board whose program feels for it, `finger` touches a display, `reset` starts the program again. A part with a single button or switch needs none: the whole part is the place.
- `pulled` next to `press:` on a board says that a resistor on the board holds the pin at 1 while nobody presses. Leave it out when no source shows the resistor. With `"high": true` the button joins its pin with the supply, and `pulled` is a resistor to ground, as on many boards of ST.
- `moves` next to `flip` is how far the lever slides when the contact changes, in millimetres to the right and down. A `slide-switch` brings its own lever; `"bare": true` leaves it out, for a board where a `block` of its own is the lever. A `solenoid` moves its shapes without a `hand`. Everything that moves is drawn above the rest; `"moves": [0, 0]` keeps a shape above the moving ones before it, such as the frame into which a rod goes.
- The 3D body comes from the same symbols, nothing else has to be drawn.

[ESP32-DevKitC V4](../boards/espressif/esp32-devkitc-v4/board.json) is a complete example.
