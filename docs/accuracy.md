# How exact the circuit is

Coff.dev works out every circuit from its parts: what flows through each wire, how a capacitor fills, when a transistor opens. This page shows how close it comes. Each row is a circuit whose answer somebody can work out with a pencil, with a formula that stands in every book about electronics or in the data sheet of the part.

The table is not written by hand. The test [accuracy.test.ts](../packages/project/test/accuracy.test.ts) builds each circuit from parts of the catalogue, measures it, compares it with the formula and with this table, and fails when a number moves further away than the last column allows.

<!-- table: written by packages/project/test/accuracy.test.ts -->
| Circuit | Formula | From | By hand | Coff.dev | Difference | Allowed |
|---|---|---|---|---|---|---|
| Divider, 10 k and 10 k at 5 V | E·R2/(R1+R2) | Ohm's law | 2.5 V | 2.5 V | 0.00 % | 0.10 % |
| The same divider with 10 k as load | E·(R2∥RL)/(R1+R2∥RL) | Ohm's law | 1.667 V | 1.667 V | 0.00 % | 0.10 % |
| 100 Ω beside 220 Ω at 12 V | E/(R1∥R2) | Ohm's law | 0.1745 A | 0.1744 A | 0.07 % | 0.20 % |
| Wheatstone bridge, 1 k : 2 k against 1 k : 1 k | E·(R2/(R1+R2) − R4/(R3+R4)) | Kirchhoff's laws | 1.667 V | 1.667 V | 0.00 % | 0.10 % |
| The same bridge with 500 Ω across it | U0/(R1∥R2 + R3∥R4 + RG) | Thévenin's theorem | 1 mA | 1 mA | 0.00 % | 0.10 % |
| Ladder of four 1 k and 2 k steps (R-2R), two highest bits on | E·12/16 | superposition (Millman) | 3.75 V | 3.75 V | 0.00 % | 0.10 % |
| 9 V over 1 k and 5 V over 2 k onto 1 k | (E1/R1+E2/R2)/(1/R1+1/R2+1/R3) | superposition (Millman) | 4.6 V | 4.6 V | 0.00 % | 0.10 % |
| The same onto 3 k, with the 5 V turned round | (E1/R1−E2/R2)/(1/R1+1/R2+1/R3) | superposition (Millman) | 3.545 V | 3.545 V | 0.00 % | 0.10 % |
| 12 V, 6 V and 3 V over 1 k, 2 k and 3 k onto 200 Ω | (E1/R1+E2/R2+E3/R3)/(1/R1+1/R2+1/R3+1/R4) | superposition (Millman) | 2.341 V | 2.341 V | 0.00 % | 0.10 % |
| A wave of 2 V on top of 6 V, both over 10 k | ½·û1 + ½·E | superposition (Millman) | 4 V | 4 V | 0.00 % | 0.50 % |
| Capacitor of 1 µF behind 1 k, after one RC | E·(1−1/e) | i = C·du/dt | 3.161 V | 3.162 V | 0.04 % | 0.40 % |
| The same after five RC | E·(1−e⁻⁵) | i = C·du/dt | 4.966 V | 4.967 V | 0.01 % | 0.20 % |
| Low pass, 1.6 k and 100 nF, at its corner of 995 Hz | û/√2 | 1/√(1+(ωRC)²) | 0.7071 V | 0.7067 V | 0.05 % | 0.50 % |
| The same one decade higher | û/√101 | 1/√(1+(ωRC)²) | 0.0995 V | 0.09951 V | 0.01 % | 1.0 % |
| High pass of the same parts, one octave above | û·2/√5 | ωRC/√(1+(ωRC)²) | 0.8944 V | 0.8944 V | 0.00 % | 0.50 % |
| Two capacitors, 100 nF and 300 nF, in a row for a wave | û·C1/(C1+C2) | equal charge in both | 0.25 V | 0.2502 V | 0.09 % | 0.60 % |
| Coil of 100 µH behind 100 Ω, after one L/R | (E/R)·(1−1/e) | u = L·di/dt | 31.61 mA | 31.59 mA | 0.05 % | 1.0 % |
| Coil of 100 µH and 1 µF behind 2 Ω, how fast they swing | 1/(2π·√(LC)) | Thomson's formula | 15.92 kHz | 15.88 kHz | 0.22 % | 1.5 % |
| How high the first of these swings is above 6 V | E·e^(−π·R/(2·√(L/C−R²/4))) | damped oscillation | 4.306 V | 4.278 V | 0.65 % | 2.0 % |
| Diode (IS = 10 fA) behind 1 k at 5 V | E = I·R + Vt·ln(I/IS+1) | Shockley's equation | 4.307 mA | 4.307 mA | 0.00 % | 0.10 % |
| The same diode with ten times the current | Vt·ln 10 more | Shockley's equation | 59.39 mV | 59.38 mV | 0.01 % | 0.20 % |
| Red LED behind 220 Ω at 5 V | (E−1.9 V)/R | data sheet of the LED | 14.09 mA | 13.84 mA | 1.8 % | 5.0 % |
| Rectifier with one diode, 10 µF and 1 M, ripple | (û−0.5 V)/(R·f·C) | dV/dt = I/C | 19 mV | 17.43 mV | 8.3 % | 12.0 % |
| Rectifier with four diodes, the same load, ripple | (û−1 V)/(R·2f·C) | dV/dt = I/C | 9 mV | 7.431 mV | 17.4 % | 20.0 % |
| Zener diode 1N4733A behind 100 Ω at 10 V | Vz ≈ 5.1 V at 49 mA | data sheet of the 1N4733A | 5.1 V | 5.1 V | 0.00 % | 1.0 % |
| Transistor as a switch, 1 k at 12 V | (E−0.1 V)/RC | Ohm's law | 11.9 mA | 11.94 mA | 0.35 % | 1.0 % |
| Current gain of 100, base behind 1 M at 10 V | 100·(E−VBE)/RB | IC = BF·IB (Gummel-Poon) | 0.9347 mA | 0.9347 mA | 0.00 % | 0.20 % |
| Current mirror of two equal transistors | I·1/(1+2/BF) | Kirchhoff's laws | 0.9164 mA | 0.9164 mA | 0.00 % | 0.20 % |
| Emitter follower, base at 5 V, 1 k below | VB−Vt·ln(IC/IS+1) | Shockley's equation | 4.307 V | 4.307 V | 0.00 % | 0.10 % |
| Amplifier with one transistor, 10 k above and 1 k below | −RC·α/(RE+re), re = Vt/IE | small signals | −9.65 × | −9.65 × | 0.00 % | 2.0 % |
| MOSFET (VTO = 2 V, KP = 0.5) with 3 V at its gate | ½·KP·(VGS−VTO)² | Shichman and Hodges, level 1 | 0.25 A | 0.25 A | 0.00 % | 0.10 % |
| IRLZ44N as a switch, 12 Ω at 12 V, 4 V at the gate | E/(R+Ron) | data sheet: 35 mΩ at most at 4 V | 0.9971 A | 0.9929 A | 0.42 % | 0.50 % |
| LM317 with 240 Ω and 720 Ω | 1.25 V·(1+R2/R1) + 50 µA·R2 | data sheet of the LM317 | 5.036 V | 4.998 V | 0.76 % | 1.0 % |
| LM317 as a current source with 12.5 Ω | 1.25 V/R | data sheet of the LM317 | 100 mA | 99.6 mA | 0.40 % | 1.0 % |
| Current source of an op-amp and a MOSFET, 1 V over 100 Ω | E/R | an op-amp keeps its two inputs equal | 10 mA | 10 mA | 0.00 % | 0.50 % |
| Op-amp, 10 k and 20 k, turns round | −E·R2/R1 | an op-amp keeps its two inputs equal | −1 V | −1 V | 0.00 % | 0.20 % |
| Op-amp, 10 k and 20 k, same way round | E·(1+R2/R1) | an op-amp keeps its two inputs equal | 1.5 V | 1.5 V | 0.00 % | 0.20 % |
| Op-amp that adds 0.5 V and 1 V | −(E1·RF/R1 + E2·RF/R2) | an op-amp keeps its two inputs equal | −1.5 V | −1.5 V | 0.00 % | 0.20 % |
| Op-amp that takes 0.5 V away from 1 V, twice | (E2−E1)·R2/R1 | an op-amp keeps its two inputs equal | 1 V | 1 V | 0.00 % | 0.30 % |
| Op-amp that adds up over time, 10 k and 100 nF | −E·t/(R·C) | dV/dt = I/C | −1 V | −1.002 V | 0.16 % | 1.0 % |
| Op-amp that swings by itself, 10 k and 100 nF | 1/(2RC·ln(1+2R1/R2)) | dV/dt = I/C | 455.1 Hz | 455.3 Hz | 0.04 % | 2.0 % |
| 555 that blinks, 10 k, 47 k and 100 nF | 1/(ln 2·(RA+2RB)·C) | data sheet of the 555 | 138.7 Hz | 138.4 Hz | 0.24 % | 2.0 % |
| The same one, share of the time at 1 | (RA+RB)/(RA+2RB) | data sheet of the 555 | 54.81 % | 54.68 % | 0.23 % | 2.0 % |
| 555 as a timer, 100 k and 100 nF | ln 3·R·C | data sheet of the 555 | 10.99 ms | 10.97 ms | 0.14 % | 2.0 % |
| PWM of 1 kHz and 30 % behind 10 k and 1 µF, mean | E·D | the mean current of a capacitor is zero | 1.5 V | 1.495 V | 0.36 % | 1.0 % |
| The same one, ripple | E·D·(1−D)/(f·R·C) | dV/dt = I/C | 105 mV | 104 mV | 1.0 % | 2.0 % |
| Sine of 4 V from top to bottom, RMS | û/√2 | the same heat as a steady voltage | 1.414 V | 1.412 V | 0.15 % | 0.20 % |
| Triangle of 4 V from top to bottom, RMS | û/√3 | the same heat as a steady voltage | 1.155 V | 1.155 V | 0.01 % | 0.20 % |
<!-- end of the table -->

## Where the differences come from

- **Rules of thumb.** Some formulas are themselves only close. "An LED takes 1.9 V" and "the ripple of a rectifier is I/(f·C)" leave something out that the simulator does work out: the bend of the diode, and the time in which the capacitor fills. These rows may be off by several percent.
- **Supplies and meters are real ones.** A laboratory supply has 0.05 Ω inside, a pin of a board about 25 Ω, the generator 50 Ω. The formulas that need it have it in their resistor. And a laboratory supply gives current but takes none back: when another source is stronger, its output goes up, as on a real one.
- **Capacitors are not all equal.** Each one on the desk differs from its number by up to a quarter of a percent, always in the same way. Real ones differ by 5 to 20 percent. Without this, two halves of a flip-flop that are exactly equal would never decide which one goes first.
- **Steps of time.** Between two moments the simulator draws a straight line. It takes smaller steps where something changes quickly, so that a picture on the oscilloscope is right to about one percent.

## What is not worked out

- A coil loses more at high frequencies than a good real one. Together with a capacitor it swings as often as it should, but above about a tenth of its own resonance the swings die down too soon.
- Resistors do not change with their warmth, and coils do not fill up with magnetism.
- Transistors and diodes from the catalogue follow the numbers of their data sheets. Two real ones of the same kind differ much more from each other, above all in their gain. Whoever needs the curves of a certain type can open the [model of its maker](spice-models.md).
- Transistors have no capacitance of their own, so circuits for radio waves are out of reach. Op-amps do get weaker at high frequencies, as their data sheets say.

Fast lines such as I2C are drawn from their rules and from the resistor and the wires of the circuit: see [what can be read off the edges](lesson-format.md#check-what-the-lesson-promises).
