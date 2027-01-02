# Models that makers publish

Makers of diodes, transistors, MOSFETs and small circuits publish models of them in the SPICE language. Such a model can become a part on the desk. It is worked out together with the rest of the circuit, by the same solver.

In the app: **Add a part**, then **Open a maker's model**. Paste the text or open the file (`.lib`, `.mod`, `.cir`, `.txt`, `.sub`). If there are several models in it, choose one. Give its legs the names that you know, and put it on the desk. The example [own-transistor-model](../content/lessons/own-transistor-model.json) shows a finished one.

A model that is only half understood is never worked out. Each line that we cannot use is named, and the part then lies on the desk without doing anything. The app says so beside the circuit, and `coff check`, `coff run` and `coff test` say it on the command line.

## What is read

| Line | What for |
|---|---|
| `.model NAME D(...)` | Diode, Zener diode, LED |
| `.model NAME NPN(...)`, `PNP(...)` | Bipolar transistor |
| `.model NAME NMOS(...)`, `PMOS(...)` | MOSFET, `LEVEL` 1, 2 and 3 |
| `.model NAME VDMOS(...)`, with `pchan` for a P channel | Power MOSFET |
| `.model NAME ako:OTHER ...` | The same as another one, with some values changed |
| `.subckt NAME legs ...` to `.ends` | A circuit in one part, with others inside |
| `.param`, `.func` | Names for values and formulas |

Inside of a subcircuit:

| Letter | Part |
|---|---|
| `R` `L` `C` | Resistor, coil, capacitor |
| `D` `Q` `M` | Diode, transistor, MOSFET |
| `V` `I` | Steady source |
| `E` `G` | Source that looks at a voltage: with a factor, `VALUE={...}`, `TABLE`, `POLY` up to the second power |
| `F` `H` | Source that looks at the current of a `V` source |
| `B` | Source with a formula, `V=...` or `I=...` |
| `X` | Another subcircuit, with its `PARAMS:` |

A formula may use `+ - * / ** ^`, comparisons, `? :`, `V(a)`, `V(a,b)`, `I(Vname)`, and the functions `abs sqrt exp ln log log10 sin cos tan asin acos atan atan2 sinh cosh tanh min max limit pow pwr pwrs sgn u uramp int floor ceil buf inv if table`. `LOG` is the natural logarithm, as in the programs the models are written for.

Numbers end as in SPICE: `f p n u m k meg g t mil`. `1M` is a thousandth, a million is `1MEG`.

## What is not read

Every one of these gives a message that names the line:

- Levels of MOSFETs above 3 (BSIM and others), JFETs, IGBTs, switches (`S`, `W`), transmission lines, digital parts.
- Sources that change by themselves (`PULSE`, `SIN`, `PWL`) and formulas with the time in them (`ddt`, `idt`, `delay`, `LAPLACE`).
- Encrypted files. Nobody can read them but the program they were made for.
- `.lib` and `.include` lines: paste the other file into the same text.
- `LEVEL` other than 1 of a diode or a bipolar transistor, and `M=` on an `X` line: write as many `X` lines instead.
- Parameters that change a steady current and that we do not know.
- Values that no part can have, as a negative `BF` or `IS`.
- Anything too large: a file above 5 MB, a model with more than 400 parts or 600 nodes, or subcircuits more than 10 deep in each other.

These are read and then left out, and a hint says so: the capacitances inside of a diode or transistor (`CJO`, `TT`, `CJE`, `TF`, `CGS` ...) and what they hiss. A part answers at once here, so a model does not tell how fast a real part switches. Put capacitors into the circuit where that matters.

Breakdown of a transistor between collector and emitter is not part of these equations, in no program. The limits of a part stand in its data sheet, and no model knows them: a part from a model does not tell you that it gets too hot.

## The equations

Vt = k·T/q is 25.865 mV at 27 °C. Each part has a setting for its temperature.

**Diode.** Across the junction, behind RS:

- forward: If = IS·(e^(V/(N·Vt)) − 1), with IKF: If·√(IKF/(IKF + If))
- at low currents, with ISR: + ISR·(e^(V/(NR·Vt)) − 1)·((1 − V/VJ)² + 0.005)^(M/2)
- breakdown: − IBV·e^(−(V + BV)/(NBV·Vt)) − IBVL·e^(−(V + BV)/(NBVL·Vt))
- IS(T) = IS·(T/Tn)^(XTI/N)·e^((T/Tn − 1)·EG/(N·Vt))

Without IBV it is 1e-10 A here. Some programs take 1 mA, so a Zener diode without IBV comes with a hint.

**Bipolar transistor**, after Gummel and Poon:

- If = IS·(e^(Vbe/(NF·Vt)) − 1), Ir = IS·(e^(Vbc/(NR·Vt)) − 1)
- q1 = 1/(1 − Vbc/VAF − Vbe/VAR), q2 = If/IKF + Ir/IKR, qb = q1/2·(1 + (1 + 4·q2)^NK)
- Ic = (If − Ir)/qb − Ir/BR − ISC·(e^(Vbc/(NC·Vt)) − 1)
- Ib = If/BF + ISE·(e^(Vbe/(NE·Vt)) − 1) + Ir/BR + ISC·(e^(Vbc/(NC·Vt)) − 1)
- base resistance: RBM + (RB − RBM)/qb, or with IRB the formula with z and tan z

**MOSFET**, for volts against the source and Vds ≥ 0:

- threshold: Vth = VTO + GAMMA·(√(PHI − Vbs) − √PHI)
- LEVEL=1: β·((Vgs − Vth) − Vds/2)·Vds·(1 + LAMBDA·Vds), from Vds = Vgs − Vth on β/2·(Vgs − Vth)²·(1 + LAMBDA·Vds), with β = KP·W/(L − 2·LD)
- LEVEL=2: the same with what the bulk takes away along the channel, without VMAX, XJ, NFS
- LEVEL=3: with THETA, VMAX, ETA, KAPPA, DELTA, NFS
- VDMOS: V = KSUBTHRES·ln(1 + e^((Vgs − VTO)/KSUBTHRES)), then β·V² /2·(1 + LAMBDA·Vds) or, before the current is full, with MTRIODE. RD, RS, RDS and the diode with RB lie around it.

Each of these stands next to its test in [spice.test.ts](../packages/project/test/spice.test.ts), worked out a second time from the formula.

Where the equations are published: [Qucs technical papers, bipolar transistor](https://qucs.sourceforge.net/tech/node70.html), [SPICE diode](https://www.mathworks.com/help/sps/ref/spicediode.html) and [SPICE NMOS](https://www.mathworks.com/help/sps/ref/spicenmos.html) in the documentation of Simscape Electrical, [VDMOS](https://docs.plexim.com/plecs/5.0/spice/netlist_syntax/syntax/elements/mosfet/) in the manual of PLECS.

## How it is kept

A part from a model is kept like [a chip of your own](custom-chips.md). Its description names the model and its legs, in the order of the model, and the text of the model takes the place of the program:

```json
{
  "name": "My transistor",
  "model": "QX",
  "pins": ["C", "B", "E"]
}
```

In the folder of a project it is `chips/qx/chip.json` with `chips/qx/model.lib`. Only the lines that the model needs are kept. Look at the licence of a model before you pass it on: many makers allow you to use it, and not to publish it again.
