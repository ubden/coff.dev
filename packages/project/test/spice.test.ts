import { describe, expect, it } from 'vitest';
import { bipolarModel, channelModel, channelTroubles, diodeModel, heatVolts, powerModel } from '../src/spice-devices.ts';
import { changedChip, chipFiles, chipItem, cutSpice, emptyProject, fromFolder, modelChip, openChips, readChip, toFolder, writeChip, zipChip, readSpice, spiceFile, spiceLetters, type Bench, type Mistake } from '../src/index.ts';
import { made, wire } from './desk.ts';

// The models in here were written for these tests, with round numbers near those of data sheets. Each expected value is
// worked out by hand from the formula that stands beside it.

const VT = heatVolts(27);
const exp = Math.exp;

/** Puts a model on the desk under the name own/<name>. */
function part(name: string, text: string, legs?: string[]): string {
  const offered = spiceFile(text).found.find((f) => f.name.toLowerCase() === name.toLowerCase())!;
  const { item, mistakes } = chipItem(name.toLowerCase(), modelChip(text, offered, legs));
  if (!item) throw new Error(mistakes[0]!.text.en);
  made.set(item.id, item);
  return item.id;
}
const said = (list: readonly Mistake[]) => list.map((m) => `${m.line}${m.note ? ' note' : ''}: ${m.text.en}`);
const ohms = (value: number): [string, { ohms: number }] => ['generic/resistor', { ohms: value }];
const supply = (volts: number): [string, { volts: number; milliamps: number }] => ['korad/ka3005d', { volts, milliamps: 5000 }];
const at = (b: Bench, uid: string, pin: string): number => b.rest().volts(uid, pin)!;

describe('the equations of a diode', () => {
  it('follow Shockley', () => {
    // Id = IS · (e^(V/(N·Vt)) − 1), Vt = k·T/q = 25.865 mV at 27 °C
    const d = diodeModel({ is: 2.5e-9, n: 1.75, rs: 0.57 });
    expect(VT).toBeCloseTo(0.025865, 5);
    expect(d.ohms).toBe(0.57);
    expect(d.amps(0.6) / (2.5e-9 * (exp(0.6 / (1.75 * VT)) - 1))).toBeCloseTo(1, 9);
    expect(d.amps(0)).toBe(0);
    expect(d.amps(-5) / -2.5e-9).toBeCloseTo(1, 6);
  });
  it('bend at high currents, leak at low ones and break down', () => {
    // I = If · √(IKF/(IKF + If)) + ISR · (e^(V/(NR·Vt)) − 1) · ((1 − V/VJ)² + 0.005)^(M/2)
    const p = { is: 1e-12, n: 1, ikf: 0.1, isr: 1e-9, nr: 2, vj: 0.75, m: 0.5 };
    const plain = (v: number) => 1e-12 * (exp(v / VT) - 1);
    const leak = (v: number) => 1e-9 * (exp(v / (2 * VT)) - 1) * ((1 - v / 0.75) ** 2 + 0.005) ** 0.25;
    for (const v of [0.3, 0.55, 0.65]) expect(diodeModel(p).amps(v) / (plain(v) * Math.sqrt(0.1 / (0.1 + plain(v))) + leak(v))).toBeCloseTo(1, 9);
    // In the other direction I = −IBV · e^(−(V + BV)/(NBV·Vt)): at −BV flows IBV, and ten times as much NBV·Vt·ln 10 further on.
    const z = diodeModel({ is: 1e-14, bv: 5.1, ibv: 5e-3, nbv: 1.2 });
    expect(z.amps(-5.1)).toBeCloseTo(-5e-3, 9);
    expect(z.amps(-5.1 - 1.2 * VT * Math.LN10)).toBeCloseTo(-50e-3, 8);
    expect(z.amps(-4)).toBeCloseTo(0, 9);
  });
  it('change with the temperature', () => {
    // IS(T) = IS · (T/Tn)^(XTI/N) · e^((T/Tn − 1) · EG/(N·Vt))
    const d = diodeModel({ is: 1e-14, rs: 1, trs1: 0.004, bv: 10, tbv1: 1e-3 }, 77);
    const [t, tn] = [350.15, 300.15];
    const is = 1e-14 * (t / tn) ** 3 * exp(((t / tn - 1) * 1.11) / heatVolts(77));
    expect(d.amps(0.6) / (is * (exp(0.6 / heatVolts(77)) - 1))).toBeCloseTo(1, 9);
    // 50 degrees more: 1 Ω · (1 + 0.004 · 50), and it breaks down at 10 V · (1 + 0.001 · 50).
    expect(d.ohms).toBeCloseTo(1.2, 9);
    expect(d.amps(-10.5)).toBeCloseTo(-1e-10 - is, 14);
    // At 1 mA a silicon diode loses about 2 mV with each degree.
    const volts = (celsius: number) => heatVolts(celsius) * Math.log(1e-3 / (1e-14 * ((celsius + 273.15) / tn) ** 3 * exp((((celsius + 273.15) / tn - 1) * 1.11) / heatVolts(celsius))));
    expect((volts(37) - volts(27)) / 10).toBeCloseTo(-0.0018, 3);
  });
});

describe('the equations of a transistor', () => {
  const p = { is: 1e-14, bf: 200, vaf: 80, ikf: 0.2, ise: 1e-13, ne: 1.6, br: 4, var: 12, ikr: 0.05, isc: 1e-12, nc: 1.8, rb: 50, rbm: 5 };
  it('follow Gummel and Poon', () => {
    const q = bipolarModel(p, false);
    for (const [vbe, vbc] of [[0.65, -5], [0.75, 0.2], [0.8, 0.7], [-1, 0.6]] as const) {
      const f = 1e-14 * (exp(vbe / VT) - 1);
      const r = 1e-14 * (exp(vbc / VT) - 1);
      const le = 1e-13 * (exp(vbe / (1.6 * VT)) - 1);
      const lc = 1e-12 * (exp(vbc / (1.8 * VT)) - 1);
      const q1 = 1 / (1 - vbc / 80 - vbe / 12);
      const q2 = f / 0.2 + r / 0.05;
      const qb = (q1 * (1 + Math.sqrt(1 + 4 * q2))) / 2;
      const i = q.amps(vbe, vbc);
      expect(i.charge / qb).toBeCloseTo(1, 9);
      expect(i.c / ((f - r) / qb - r / 4 - lc)).toBeCloseTo(1, 9);
      expect(i.b / (f / 200 + le + r / 4 + lc)).toBeCloseTo(1, 9);
      // The crowd in the base makes its resistance smaller: RBM + (RB − RBM)/qb
      expect(q.base(i.charge, i.b)).toBeCloseTo(5 + 45 / qb, 9);
    }
  });
  it('know the resistance of the base with IRB', () => {
    // z = (√(1 + 144·I/(π²·IRB)) − 1)/(24/π² · √(I/IRB)), Rb = RBM + 3·(RB − RBM)·(tan z − z)/(z·tan² z). At I = IRB it is half way.
    const q = bipolarModel({ ...p, irb: 1e-3 }, false);
    expect(q.base(1, 1e-9)).toBeCloseTo(50, 1);
    expect(q.base(1, 1e-3)).toBeCloseTo(5 + 45 / 2, 0);
    expect(q.base(1, 1)).toBeLessThan(8);
  });
  it('get more gain with the heat', () => {
    // BF(T) = BF · (T/Tn)^XTB
    const hot = bipolarModel({ is: 1e-14, bf: 100, xtb: 1.5 }, false, 127).amps(0.5, 0);
    expect(hot.c / hot.b).toBeCloseTo(100 * (400.15 / 300.15) ** 1.5, 6);
  });
});

describe('the equations of a MOSFET', () => {
  it('level 1: the square law of Shichman and Hodges', () => {
    // Id = KP·W/L · ((Vgs − Vth) − Vds/2) · Vds · (1 + λ·Vds), and KP·W/(2L) · (Vgs − Vth)² · (1 + λ·Vds) from Vds = Vgs − Vth on
    const m = channelModel({ vto: 1, kp: 50e-6, lambda: 0.02 }, false, { w: 20e-6, l: 2e-6 });
    expect(m.amps(3, 1, 0)).toBeCloseTo(500e-6 * (2 - 0.5) * 1.02, 12);
    expect(m.amps(3, 5, 0)).toBeCloseTo(250e-6 * 4 * 1.1, 12);
    expect(m.amps(0.9, 5, 0)).toBe(0);
    // Vth = VTO + γ · (√(φ − Vbs) − √φ)
    const bulk = channelModel({ vto: 1, kp: 50e-6, gamma: 0.5, phi: 0.7 }, false, { w: 20e-6, l: 2e-6 });
    const vth = 1 + 0.5 * (Math.sqrt(2.7) - Math.sqrt(0.7));
    expect(bulk.amps(3, 5, -2)).toBeCloseTo(250e-6 * (3 - vth) ** 2, 12);
    // Without KP it is µ0 · εox/tox
    const thin = channelModel({ vto: 1, uo: 500, tox: 20e-9 }, false, { w: 1e-6, l: 1e-6 });
    expect(thin.amps(2, 5, 0)).toBeCloseTo((500e-4 * 3.9 * 8.854187817e-12) / 20e-9 / 2, 12);
    expect(channelModel({ vto: -1, kp: 1e-3 }, true).opens).toBeCloseTo(1, 12);
  });
  it('level 2: what the bulk takes away from the channel', () => {
    // Id = β/(1 − λ·Vds) · ((Vgs − VTO + γ√φ − Vds/2)·Vds − 2/3·γ·((φ + Vds)^1.5 − φ^1.5))
    const m = channelModel({ level: 2, vto: 1, kp: 1e-4, gamma: 0.6, phi: 0.65, lambda: 0.01 }, false, { w: 1e-5, l: 1e-5 });
    const way = (vds: number) => 1e-4 * ((3 - 1 + 0.6 * Math.sqrt(0.65) - vds / 2) * vds - 0.4 * ((0.65 + vds) ** 1.5 - 0.65 ** 1.5));
    expect(m.amps(3, 0.5, 0)).toBeCloseTo(way(0.5) / (1 - 0.005), 12);
    // It no longer grows from the top of this curve on, where its slope is zero.
    const most = Math.max(...Array.from({ length: 3000 }, (_, i) => way(i / 1000)));
    expect(m.amps(3, 5, 0)).toBeCloseTo(most / 0.95, 9);
  });
  it('level 3: slower charges at a strong gate and at their highest speed', () => {
    // FB = γ/(4√φ), µs = µ0/(1 + θ·(Vgs − Vth)), a = (Vgs − Vth)/(1 + FB), b = L·VMAX/µs, Vsat = a + b − √(a² + b²)
    // Id = β/(1 + θ·(Vgs − Vth)) · (Vgs − Vth − (1 + FB)/2·V)·V / (1 + µs·V/(L·VMAX)), V = min(Vds, Vsat)
    const p = { level: 3, vto: 0.8, kp: 1e-4, uo: 500, gamma: 0.4, phi: 0.7, theta: 0.1, vmax: 1.5e5 };
    const m = channelModel(p, false, { w: 1e-5, l: 1e-6 });
    const fb = 0.4 / (4 * Math.sqrt(0.7));
    const gate = 1 / (1 + 0.1 * 2.2);
    const slow = (500e-4 * gate) / (1e-6 * 1.5e5);
    const way = (v: number) => (1e-3 * gate * (2.2 - ((1 + fb) / 2) * v) * v) / (1 + slow * v);
    expect(m.amps(3, 0.3, 0)).toBeCloseTo(way(0.3), 12);
    const [a, b] = [2.2 / (1 + fb), 1 / slow];
    expect(m.amps(3, 5, 0)).toBeCloseTo(way(a + b - Math.hypot(a, b)), 12);
    // ETA: the drain helps to open it, Vth = … − 8.15e-22·ETA/(Cox·L³)·Vds
    const cox = (3.9 * 8.854187817e-12) / 1e-7;
    const eta = channelModel({ level: 3, vto: 0.8, kp: 1e-4, eta: 0.1 }, false, { w: 1e-5, l: 2e-6 });
    const less = (8.15e-22 * 0.1 * 5) / (cox * 8e-18);
    expect(eta.amps(2, 5, 0)).toBeCloseTo((5e-4 / 2) * (1.2 + less) ** 2, 10);
    // KAPPA: the channel gets shorter by √(κ·2·εsi·(Vds − Vsat)/(q·NSUB))
    const short = channelModel({ level: 3, vto: 0.8, kp: 1e-4, gamma: 0, phi: 0.7, nsub: 1e16, kappa: 0.3 }, false, { w: 1e-5, l: 5e-6 });
    const off = Math.sqrt((0.3 * 2 * 11.7 * 8.854187817e-12 * (5 - 1.2)) / (1.602176634e-19 * 1e22));
    expect(short.amps(2, 5, 0)).toBeCloseTo(((2e-4 / 2) * 1.44) / (1 - off / 5e-6), 10);
  });
  it('of power parts begin softly and end as the square law', () => {
    // V = KSUBTHRES · ln(1 + e^((Vgs − VTO)/KSUBTHRES)), Id = KP/2 · V² · (1 + λ·Vds)
    const m = powerModel({ vto: 3, kp: 40, lambda: 0.01, ksubthres: 0.1, rds: 1e6, rd: 0.01, rs: 0.005 }, false);
    expect(m.amps(5, 20, 0)).toBeCloseTo(20 * 4 * 1.2, 6);
    expect(m.amps(5, 0.5, 0)).toBeCloseTo(40 * 1.005 * 0.5 * (2 - 0.25), 6);
    const soft = (v: number) => 0.1 * Math.log(1 + exp(v / 0.1));
    expect(m.amps(3, 10, 0)).toBeCloseTo(20 * soft(0) ** 2 * 1.1, 9);
    expect(m.amps(2.5, 10, 0)).toBeCloseTo(20 * soft(-0.5) ** 2 * 1.1, 9);
    expect([m.drain, m.source, m.beside]).toEqual([0.01, 0.005, 1e6]);
    // MTRIODE: the way is steeper before the current is full.
    expect(powerModel({ vto: 3, kp: 40, mtriode: 1.5, ksubthres: 0.1 }, false).amps(5, 0.4, 0)).toBeCloseTo(40 * 0.6 * (2 - 0.3), 6);
  });
  it('say what they cannot do', () => {
    expect(channelTroubles({ level: 8, vto: 1 }, {}).map((t) => t.name)).toEqual(['level']);
    expect(channelTroubles({ level: 2, vto: 1, vmax: 1e5, nsub: 1e15 }, {}).map((t) => t.name)).toEqual(['vmax', 'nsub']);
    expect(channelTroubles({ level: 3, vto: 1, vmax: 1e5, nsub: 1e15 }, {}).map((t) => t.name)).toEqual(['kappa']);
    expect(channelTroubles({ vto: 1, ld: 1e-4 }, {}).map((t) => t.name)).toEqual(['ld']);
  });
});

describe('models in a circuit', () => {
  it('a diode with its resistance', () => {
    const id = part('DX', '.model DX D(IS=2.5n N=1.75 RS=0.57 BV=100 IBV=100u CJO=4p TT=12n)');
    const b = wire({ u: supply(5), r: ohms(1000), d: id }, ['u:+ r:1', 'r:2 d:A', 'd:K u:-']);
    const v = at(b, 'd', 'A');
    const i = (5 - v) / 1000;
    // Kirchhoff: V = I·RS + N·Vt·ln(I/IS + 1)
    expect(v).toBeCloseTo(i * 0.57 + 1.75 * VT * Math.log(i / 2.5e-9 + 1), 4);
    expect(b.rest().amps('d', 'A')).toBeCloseTo(i, 6);
  });
  it('an NPN and its PNP twin', () => {
    const text = '.model QN NPN(IS=10f BF=200 VAF=80 RB=10 RC=0.5 RE=0.2)\n.model QP PNP(IS=10f BF=200 VAF=80 RB=10 RC=0.5 RE=0.2)';
    const [n, p] = [part('QN', text), part('QP', text)];
    // 470 kΩ into the base: Ib ≈ (5 − 0.68)/470k = 9.2 µA, Ic ≈ BF · Ib · (1 + Vce/VAF)
    const b = wire({ u: supply(5), rb: ohms(470_000), rc: ohms(1000), q: n }, ['u:+ rb:1', 'rb:2 q:B', 'u:+ rc:1', 'rc:2 q:C', 'q:E u:-']).rest();
    const [ib, ic] = [b.amps('q', 'B'), b.amps('q', 'C')];
    const [vbe, vce] = [b.volts('q', 'B')! - ib * 10 - 0.2 * (ic + ib), b.volts('q', 'C')! - 0.5 * ic - 0.2 * (ic + ib)];
    expect(ib).toBeCloseTo((5 - b.volts('q', 'B')!) / 470_000, 9);
    expect(ib / ((1e-14 * exp(vbe / VT)) / 200)).toBeCloseTo(1, 2);
    expect(ic / (200 * ib * (1 - (vbe - vce) / 80))).toBeCloseTo(1, 2);
    const m = wire({ u: supply(5), rb: ohms(470_000), rc: ohms(1000), q: p }, ['u:- rb:1', 'rb:2 q:B', 'u:- rc:1', 'rc:2 q:C', 'q:E u:+']).rest();
    expect(m.amps('q', 'C')).toBeCloseTo(-ic, 6);
    expect(m.volts('q', 'B')).toBeCloseTo(5 - b.volts('q', 'B')!, 3);
  });
  it('a power MOSFET and the diode in it', () => {
    const id = part('MX', '.model MX VDMOS(Rg=3 Vto=2 Rd=10m Rs=5m Rb=8m Kp=50 Lambda=0.01 Is=1p Cgs=1n Cgdmax=2n Cjo=1n mfg=Nobody Vds=55 Ron=22m Qg=48n)');
    const b = wire({ u: supply(5), v: supply(12), r: ohms(12), m: id }, ['u:+ m:G', 'u:- v:-', 'v:+ r:1', 'r:2 m:D', 'm:S v:-']).rest();
    // Nearly open it is a resistance: RD + RS + 1/(KP · (Vgs − VTO))
    const i = b.amps('m', 'D');
    expect(b.volts('m', 'D')! / i).toBeCloseTo(0.015 + 1 / (50 * 3), 3);
    expect(b.amps('m', 'G')).toBeCloseTo(0, 9);
    // The other way round its diode conducts, whatever the gate says.
    const back = wire({ v: supply(5), r: ohms(100), m: id }, ['v:+ r:1', 'r:2 m:S', 'm:G m:S', 'm:D v:-']).rest();
    const j = back.amps('m', 'S');
    expect(back.volts('m', 'S')).toBeCloseTo(VT * Math.log(j / 1e-12) + j * 0.008, 3);
  });
  it('a P channel one', () => {
    const id = part('MP', '.model MP VDMOS(pchan Vto=-2.5 Kp=10 Rds=10Meg)');
    const b = wire({ v: supply(10), r: ohms(100), a: ohms(10_000), c: ohms(10_000), m: id }, ['v:+ m:S', 'v:+ a:1', 'a:2 m:G', 'm:G c:1', 'c:2 v:-', 'm:D r:1', 'r:2 v:-']).rest();
    expect(b.volts('m', 'D')).toBeGreaterThan(9.5);
    expect(spiceFile('.model MP VDMOS(pchan Vto=-2.5 Kp=10)').found[0]!.kind).toBe('pmos');
  });
  it('a subcircuit with sources that look at others', () => {
    // An amplifier of ten with 1 kΩ behind it, made in four ways, and each gives the same.
    const ways = ['E1 x 0 a 0 10', 'E1 x 0 VALUE={10*V(a)}', 'B1 x 0 V=10*V(a,0)', 'V1 a i 0\nRi i 0 1Meg\nH1 x 0 V1 10Meg', 'G1 0 x a 0 10\nR9 x 0 1', 'E1 x 0 POLY(1) (a,0) 0 10', 'E1 x 0 TABLE {V(a)} = (-1,-10) (1,10)', 'V1 a i 0\nRi i 0 1Meg\nF1 0 x V1 10Meg\nR9 x 0 1', '.param k=5\n.func twice(x) {2*x}\nB1 x 0 V={twice(k)*v(a)}', 'X1 a x 0 INNER PARAMS: g=10\n.subckt INNER in out com PARAMS: g=1\nE1 out com in com {g}\n.ends'];
    ways.forEach((way, n) => {
      const id = part(`AMP${n}`, `.subckt AMP${n} a b c\n${way}\nR1 x b 1k\nR2 a 0 100k\n.ends`, ['IN', 'OUT', 'GND']);
      const b = wire({ v: supply(0.3), r: ohms(1000), x: id }, ['v:+ x:IN', 'v:- x:GND', 'x:OUT r:1', 'r:2 v:-']).rest();
      expect(b.volts('x', 'OUT'), way).toBeCloseTo(1.5, 2);
    });
  });
  it('capacitors and coils in it take their time', () => {
    const id = part('SLOW', '* a filter\n.subckt SLOW in out com\nR1 in m 1k\nC1 m com 1uF\nL1 m out 1m Rser=1\n.ends SLOW');
    const b = wire({ v: supply(5), r: ohms(100_000), x: id }, ['v:+ x:in', 'v:- x:com', 'x:out r:1', 'r:2 v:-']);
    const trace = b.record([['x', 'out']]);
    b.run(0.001);
    // After R·C = 1 ms it has come to 1 − 1/e of the end.
    expect(trace.volts(0, trace.length - 1)).toBeCloseTo(5 * (100 / 101) * (1 - exp(-1)), 1);
    b.run(0.02);
    expect(trace.volts(0, trace.length - 1)).toBeCloseTo((5 * 100_000) / 101_001, 2);
  });
  it('a part that is not understood lies there without doing anything, and is named', () => {
    const text = '.subckt BAD a b\nR1 a b 1k\nS1 a b a b SW\n.ends';
    const b = wire({ v: supply(5), r: ohms(1000), x: part('BAD', text) }, ['v:+ r:1', 'r:2 x:a', 'x:b v:-']).rest();
    expect(b.skipped).toEqual(['x']);
    expect(b.volts('x', 'a')).toBeCloseTo(5, 3);
  });
});

describe('a MOSFET of level 1 in a circuit', () => {
  // ID = KP/2 · W/L · (VGS − VTO)² · (1 + LAMBDA · VDS) while VDS > VGS − VTO, and KP · W/L · ((VGS − VTO) · VDS − VDS²/2) below.
  const text = '.model MYMOS NMOS(LEVEL=1 VTO=2 KP=0.1 LAMBDA=0.02)';
  const row = (drain: number, gate: number) => wire({ s: supply(12), g: supply(gate), d: ohms(drain), m: part('MYMOS', text) }, ['s:+ d:1', 'd:2 m:D', 'g:+ m:G', 'm:S s:-', 'g:- s:-']);
  it('saturated', () => {
    // 12 − V = 100 · 0.05 · (1 + 0.02 · V): V = 7 / 1.1.
    expect(at(row(100, 3), 'm', 'D')).toBeCloseTo(7 / 1.1, 2);
  });
  it('switched on', () => {
    // 12 − V = 1000 · 0.1 · (3V − V²/2) · (1 + 0.02V), which is V = 0.0403.
    const v = at(row(1000, 5), 'm', 'D');
    expect((12 - v) / 1000 / (0.1 * (3 * v - v ** 2 / 2) * (1 + 0.02 * v))).toBeCloseTo(1, 2);
    expect(v).toBeCloseTo(0.04, 3);
  });
  it('off below its threshold', () => {
    expect(at(row(1000, 1.9), 'm', 'D')).toBeCloseTo(12, 2);
  });
});

describe('an amplifier of a maker', () => {
  // Built the way in which most makers write them: two transistors in front, sources with a factor behind them, diodes that
  // hold the output between the supplies. Its output gets as near to them as VC and VE say, less the 0.6 V of a diode.
  const amplifier = part('OPAMP', `.subckt OPAMP 1 2 3 4 5
C1 11 12 8.6p
C2 6 7 30p
DC 5 53 DX
DE 54 5 DX
DLP 90 91 DX
DLN 92 90 DX
DP 4 3 DX
EGND 99 0 POLY(2) (3,0) (4,0) 0 .5 .5
FB 7 99 POLY(5) VB VC VE VLP VLN 0 10MEG -10MEG 10MEG 10MEG -10MEG
GA 6 0 11 12 190u
GCM 0 6 10 99 6n
IEE 10 4 DC 15u
HLIM 90 0 VLIM 1K
Q1 11 2 13 QX
Q2 12 1 14 QX
R2 6 9 100k
RC1 3 11 5.3k
RC2 3 12 5.3k
RE1 13 10 1.8k
RE2 14 10 1.8k
REE 10 99 13MEG
RO1 8 5 50
RO2 7 99 25
RP 3 4 18k
VB 9 0 DC 0
VC 3 53 DC 1
VE 54 4 DC 1
VLIM 7 8 DC 0
VLP 91 0 DC 40
VLN 0 92 DC 40
.model DX D(IS=8e-16 RS=1)
.model QX NPN(IS=8e-16 BF=95)
.ends`, ['IN+', 'IN-', 'V+', 'V-', 'OUT']);
  const nine = 'generic/battery-9v';
  const fed = ['p:+ x:V+', 'p:- x:V-', 'x:OUT r:1', 'r:2 p:-'];
  const out = (b: Bench) => {
    const solved = b.rest();
    return solved.volts('x', 'OUT')! - solved.volts('p', '-')!;
  };

  it('follows its input, whatever feeds it', () => {
    const half = out(wire({ p: nine, a: ohms(10_000), b: ohms(10_000), r: ohms(10_000), x: amplifier }, [...fed, 'p:+ a:1', 'a:2 x:IN+', 'x:IN+ b:1', 'b:2 p:-', 'x:OUT x:IN-']));
    expect(half).toBeCloseTo(4.5, 2);
    for (const volts of [5, 12, 30]) expect(out(wire({ p: supply(volts), u: supply(3), r: ohms(10_000), x: amplifier }, [...fed, 'u:- p:-', 'u:+ x:IN+', 'x:OUT x:IN-'])), `${volts} V`).toBeCloseTo(3, 2);
  });
  it('compares two voltages', () => {
    const wires = [...fed, 'p:+ a:1', 'a:2 x:IN+', 'x:IN+ b:1', 'b:2 p:-', 'p:+ c:1', 'c:2 x:IN-', 'x:IN- d:1', 'd:2 p:-'];
    const between = (a: number, c: number) => out(wire({ p: nine, a: ohms(a), b: ohms(15_000), c: ohms(c), d: ohms(15_000), r: ohms(10_000), x: amplifier }, wires));
    // 9 V − 1 V + 0.6 V, and 0 V + 1 V − 0.6 V
    expect(between(7500, 30_000)).toBeCloseTo(8.6, 1);
    expect(between(30_000, 7500)).toBeCloseTo(0.4, 1);
  });
  it('makes a wave with a resistor and a capacitor', () => {
    const b = wire({ p: nine, a: ohms(10_000), b: ohms(10_000), c: ohms(10_000), r: ohms(10_000), k: ['generic/capacitor-ceramic', { nanofarads: 100 }], x: amplifier }, ['p:+ x:V+', 'p:- x:V-', 'p:+ a:1', 'a:2 x:IN+', 'x:IN+ b:1', 'b:2 p:-', 'x:OUT c:1', 'c:2 x:IN+', 'x:OUT r:1', 'r:2 x:IN-', 'x:IN- k:1', 'k:2 p:-']);
    const trace = b.record([['x', 'OUT'], ['p', '-']]);
    b.run(0.012);
    const ups: number[] = [];
    for (let i = 1; i < trace.length; i++) if (trace.volts(0, i - 1) - trace.volts(1, i - 1) < 4.5 && trace.volts(0, i) - trace.volts(1, i) >= 4.5) ups.push(trace.time(i));
    // The thresholds lie at (9 V + out)/3, so each half takes R·C·ln((8.6 − 3.13)/(8.6 − 5.87)) = 0.695 ms.
    expect(ups.length).toBeGreaterThan(5);
    const wave = (ups.at(-1)! - ups[1]!) / (ups.length - 2);
    expect(wave).toBeGreaterThan(1.39e-3 * 0.95);
    expect(wave).toBeLessThan(1.39e-3 * 1.08);
  }, 20_000);
});

describe('letters of a file', () => {
  const letters = (s: string, wide: boolean) => Uint8Array.from([...s].flatMap((c) => (wide ? [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8] : [c.charCodeAt(0)])));
  it('in UTF-8, in UTF-16 with and without its mark, and as older programs write them', () => {
    const line = '.model D1 D(IS=1n) * 5 µA';
    expect(spiceLetters(new TextEncoder().encode(`\uFEFF${line}`))).toBe(line);
    expect(spiceLetters(letters(`\uFEFF${line}`, true))).toBe(line);
    expect(spiceLetters(letters(line, true))).toBe(line);
    expect(spiceLetters(letters(line, false))).toBe(line);
    expect(spiceLetters(new Uint8Array())).toBe('');
  });
  it('are none in a picture or a program', () => {
    expect(spiceLetters(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0x49, 0x48]))).toBeUndefined();
  });
});

describe('reading the files', () => {
  it('lists what is in them', () => {
    const text = `* Parts of a maker
.model DA D(IS=1n
+ RS=0.1)
.MODEL qb ako:QA NPN (BF=300)
.model QA NPN(IS=1f BF=100)
.model SW1 SW(Ron=1)
.subckt REG in out gnd PARAMS: v=5
.model DI D
B1 out gnd V={min(v, V(in,gnd)-1)}
.ends REG
R1 1 2 3
.end`;
    expect(spiceFile(text).found).toEqual([
      { name: 'DA', kind: 'diode', legs: ['A', 'K'], line: 2 },
      { name: 'qb', kind: 'npn', legs: ['C', 'B', 'E'], line: 4 },
      { name: 'QA', kind: 'npn', legs: ['C', 'B', 'E'], line: 5 },
      { name: 'REG', kind: 'circuit', legs: ['in', 'out', 'gnd'], line: 7 },
    ]);
    // Only the lines that a model needs go along with it.
    expect(cutSpice(text, 'qb')).toBe('.MODEL qb ako:QA NPN (BF=300)\n.model QA NPN(IS=1f BF=100)\n');
    expect(readSpice(text, 'DA').mistakes).toEqual([]);
    const hot = readSpice(text, 'qb').spice!.parts[0]!;
    expect(hot.as === 'bipolar' && hot.model.amps(0.6, -1).c / hot.model.amps(0.6, -1).b).toBeCloseTo(300, 0);
  });
  it('reads numbers as the language does', () => {
    const ohm = (word: string) => {
      const p = readSpice(`.subckt A 1 2\nR1 1 2 ${word}\n.ends`, 'A').spice?.parts[0];
      return p?.as === 'resistor' ? p.ohms : undefined;
    };
    expect([ohm('1k'), ohm('2.2Kohm'), ohm('1M'), ohm('1MEG'), ohm('{2k*3}'), ohm('1e3'), ohm('10mil'), ohm('{2**3+-1}'), ohm('{5>3 ? 7 : 8}'), ohm('{limit(9,1,4)}')]).toEqual([1000, 2200, 1e-3, 1e6, 6000, 1000, 254e-6, 7, 7, 4]);
  });
  it('names every line that it does not understand, and then works nothing out', () => {
    const text = `.subckt BAD a b c
R1 a b 4k7
S1 a b c 0 SWX
D1 a b DNONE
Q1 a b c QX
M1 a b c c MX L=1u W=2u
V1 a x PULSE(0 5 0 1n 1n 1u 2u)
B1 b 0 V={ddt(V(a))}
B2 b 0 V={V(a)+oops}
E1 a 0 LAPLACE {V(b)} = {1/(1+s)}
C1 a b 1n Rser=1
B3 b c I={I(R1)}
.model QX NPN(BF=100 RCO=10 FANCY=3)
.model MX NMOS(LEVEL=8 VTO=1)
.lib other.lib
.ends`;
    const { spice, mistakes } = readSpice(text, 'BAD');
    expect(spice).toBeUndefined();
    expect(said(mistakes)).toMatchInlineSnapshot(`
      [
        "2: The number "4k7" cannot be understood.",
        "3: A switch that a voltage closes (S) is not supported. Supported are R, C, L, D, Q, M, V, I, E, F, G, H, B and X.",
        "4: DNONE is not in this text. It comes from another file: .lib other.lib. Add that file here too.",
        "7: PULSE is not supported: a model cannot have sources inside that change by themselves.",
        "8: ddt depends on the time. Formulas here can only look at the voltages and currents of the moment.",
        "9: There is no value with the name oops.",
        "10: LAPLACE is not supported.",
        "11: Rser is not supported here.",
        "12: I(R1) is not known. Only the current of a source that begins with V can be measured here. Put a source of 0 V into the way of the current.",
        "13: RCO is not supported. Without it the model would say something else, so it is not worked out.",
        "13: FANCY is not known here. The model is not worked out without knowing what it does. Take it out of the line if it does not matter.",
        "14: LEVEL=8 is not supported. The levels 1, 2 and 3 are worked out here. Try another model of the maker, or a VDMOS one.",
      ]
    `);
    for (const m of mistakes) expect(m.text.tr).not.toBe(m.text.en);
  });
  it('tells what does not count, and works the rest out', () => {
    const { spice, mistakes } = readSpice('.model D1 D(IS=1n\n+ CJO=4p TT=12n BV=100 Vpk=75 mfg=Nobody)', 'D1');
    expect(spice).toBeDefined();
    expect(said(mistakes)).toEqual(['2 note: Not counted: CJO, TT. They tell how fast the part is, or how much it hisses. Here the part answers at once.', '2 note: IBV is missing. The current at the breakdown counts as 1e-10 A; some programs take 1 mA.']);
  });
  it('names what a line asks for and the subcircuit does not know', () => {
    const text = (line: string, own = '') => `.subckt TOP a b\n${line}\n.ends\n.subckt IN a b${own}\nR1 a b 1k\n.ends`;
    // M= means so many of them side by side. Half of the current without a word would be a wrong answer.
    expect(said(readSpice(text('X1 a b IN m=2'), 'TOP').mistakes)).toEqual(['2: m is not supported here. Write an X line of its own for each circuit that stands beside the others.']);
    expect(readSpice(text('X1 a b IN m=2'), 'TOP').spice).toBeUndefined();
    expect(said(readSpice(text('X1 a b IN m=1'), 'TOP').mistakes)).toEqual([]);
    expect(said(readSpice(text('X1 a b IN m=2', ' PARAMS: m=1'), 'TOP').mistakes)).toEqual([]);
    const loose = readSpice(text('X1 a b IN PARAMS: fast=2'), 'TOP');
    expect(loose.spice).toBeDefined();
    expect(said(loose.mistakes)).toEqual(['2 note: IN has no value with the name fast. So it changes nothing.']);
  });
  it('refuses numbers that make no sense', () => {
    const first = (text: string) => readSpice(text, 'A').mistakes.find((m) => !m.note)?.text.en;
    for (const [values, words] of [['N=0', 'N has to be more than zero.'], ['IS=-1n', 'IS cannot be below zero.'], ['RS=-1', 'RS cannot be below zero.'], ['BV=-5', 'BV cannot be below zero.'], ['LEVEL=4', 'LEVEL=4 is not supported. Only 1 is worked out for models of this kind.'], ['TNOM=-300', 'Nothing is as cold as TNOM=-300.']] as const) expect(first(`.model A D(${values})`), values).toBe(words);
    for (const [values, words] of [['BF=0', 'BF has to be more than zero.'], ['ISE=1p NE=0', 'NE has to be more than zero.'], ['LEVEL=4', 'LEVEL=4 is not supported. Only 1 is worked out for models of this kind.']] as const) expect(first(`.model A NPN(${values})`), values).toBe(words);
    expect(first('.model A NMOS(VTO=1 KP=-1)')).toBe('KP cannot be below zero.');
    // Zero stands for "there is none" in many of them, and the threshold of a MOSFET may well be negative.
    expect(first('.model A NPN(LEVEL=1 IS=1f VAF=0 IKF=0 ISE=0 RB=0)')).toBeUndefined();
    expect(first('.model A NMOS(VTO=-2 LAMBDA=0)')).toBeUndefined();
  });
  it('reads files of every kind of computer', () => {
    const lines = ['* a file', '.subckt A a b', 'R1 a b', '+ 1k', 'R2 a b oops', '.ends', '.model D1 D(IS=1n)'];
    for (const end of ['\n', '\r\n', '\r']) {
      const text = lines.join(end);
      expect(spiceFile(text).found.map((f) => f.name), JSON.stringify(end)).toEqual(['A', 'D1']);
      expect(said(readSpice(text, 'A').mistakes)[0], JSON.stringify(end)).toMatch(/^5: /);
      expect(cutSpice(text, 'D1')).toBe('.model D1 D(IS=1n)\n');
    }
  });
  it('stays quick with a large file', () => {
    const before = performance.now();
    const many = `.subckt A a b\n${'S1 a b 1 2 SW\n'.repeat(100_000)}.ends`;
    expect(readSpice(many, 'A').mistakes.length).toBeLessThan(70);
    expect(spiceFile(' \n'.repeat(1_000_000)).found).toEqual([]);
    expect(performance.now() - before).toBeLessThan(10_000);
  }, 20_000);
  it('withstands files that mean no good', () => {
    const bad = (text: string, name = 'A') => readSpice(text, name).mistakes.filter((m) => !m.note)[0]?.text.en;
    expect(bad('.subckt A 1 2\nX1 1 2 A\n.ends')).toBe('A has itself inside.');
    expect(bad('.subckt A 1 2\nR1 1 2 {a}\n.param a={b} b={a}\n.ends')).toMatch(/depends on itself/);
    expect(bad('.subckt A 1 2\n.func f(x) {f(x)}\nR1 1 2 {f(1)}\n.ends')).toMatch(/calls itself/);
    expect(bad(`.subckt A 1 2\nR1 1 2 ${'{'.repeat(5000)}1${'}'.repeat(5000)}\n.ends`)).toBeDefined();
    const chain = (open: string, close: string, count: number) => `.subckt A 1 2\n${Array.from({ length: count }, (_, i) => `.param p${i}={${open}p${i + 1}+1${close}}`).join('\n')}\n.param p${count}=1\nR1 1 2 {p0}\n.ends`;
    expect(bad(chain('', '', 10))).toBeUndefined();
    expect(bad(chain('', '', 3000))).toMatch(/Too many brackets or values/);
    expect(bad(chain('('.repeat(40), ')'.repeat(40), 50))).toMatch(/Too many brackets or values/);
    expect(bad(`.subckt A 1 2\nR1 1 2 {${'-'.repeat(90_000)}1}\n.ends`)).toMatch(/Too many brackets/);
    expect(bad(`.subckt A 1 2\n.func a(x) {x+x}\n.func b(x) {a(a(a(a(x))))}\n.func c(x) {b(b(b(b(x))))}\nR1 1 2 {c(c(c(V(1))))}\n.ends`)).toBe('This formula is too long.');
    expect(bad(`.subckt A 1 2\n${Array.from({ length: 900 }, (_, i) => `R${i} 1 2 1`).join('\n')}\n.ends`)).toMatch(/too large/);
    expect(bad('.subckt A 1 2\nR1 1 2 1')).toMatch(/\.ends/);
    expect(bad('hello')).toMatch(/no model with the name A/);
    expect(spiceFile('hello world').mistake?.text.en).toMatch(/no \.model/);
    expect(spiceFile('.model J1 NJF(VTO=-2)').mistake?.text.en).toMatch(/NJF are not supported/);
    expect(spiceFile('.subckt X 1 2\n$CDNENCSTART\nabc\n$CDNENCFINISH\n.ends').mistake?.text.en).toMatch(/encrypted/);
    expect(readSpice('.subckt __proto__ 1 2\nR1 1 2 {constructor}\n.ends', '__proto__').mistakes[0]?.text.en).toMatch(/no value with the name constructor/);
    expect(readSpice('.subckt A 1 2\nR1 1 2 {toString(1)}\n.ends', 'A').mistakes[0]?.text.en).toMatch(/no function toString/);
  });
});

describe('a model as a part of a project', () => {
  const text = '.model BC NPN(IS=10f BF=300)\n.model OTHER D(IS=1n)';
  const [offered] = spiceFile(text).found;
  it('keeps only its own lines and gets legs', () => {
    const chip = modelChip(text, offered!);
    expect(chip.program).toBe('.model BC NPN(IS=10f BF=300)\n');
    const { item } = chipItem('bc', chip);
    expect(item!.pins.map((p) => [p.id, p.functions?.[0]])).toEqual([['C', 'SINK'], ['B', 'BASE'], ['E', undefined]]);
    expect(readChip('bc', chip)).toEqual(chip);
  });
  it('takes other names for the legs of a subcircuit, and refuses wrong ones', () => {
    const reg = '.subckt REG 1 2 3\nR1 1 2 1k\nR2 2 3 1k\n.ends';
    const [r] = spiceFile(reg).found;
    expect(chipItem('reg', modelChip(reg, r!, ['IN', 'OUT', 'GND'])).item!.own!.model).toEqual({ name: 'REG', legs: ['IN', 'OUT', 'GND'] });
    for (const legs of [['IN', 'IN', 'GND'], ['IN', 'GND'], ['IN', 'O UT', 'GND'], ['<b>', 'x', 'y']]) expect(chipItem('reg', modelChip(reg, r!, legs)).item, legs.join()).toBeUndefined();
    expect(chipItem('reg', { description: '{"model":"NONE"}', program: reg }).mistakes[0]!.text.en).toMatch(/NONE/);
  });
  it('says of itself that it does nothing when its model is not understood, and a hint is no mistake', () => {
    const says = (values: string) => chipItem('q', { description: '{"name":"Q","model":"Q"}', program: `.model Q NPN(${values})` }).item!.summary;
    expect(says('IS=10f BF=300 CJE=5p').en).toMatch(/says how it behaves: Q/);
    expect(says('IS=10f BF=300 FANCY=5').en).toMatch(/does nothing in the circuit/);
    expect(says('IS=10f BF=300 FANCY=5').tr).toMatch(/hiçbir şey yapmaz/);
  });
  it('takes its wires along to the leg that does the same, wherever it stands in the drawing', () => {
    const to = (leg: string) => ({ id: leg, from: ['q', leg] as [string, string], to: ['r', '1'] as [string, string], color: 'red' as const });
    const project = { ...emptyProject('x'), items: ['own/bc', 'generic/resistor'].map((item, i) => ({ uid: 'qr'[i]!, item, at: [0, 0] as [number, number], rot: 0 as const })), wires: ['C', 'B', 'E'].map(to), chips: { bc: modelChip(text, offered!) } };
    const into = (words: string) => changedChip(project, 'bc', modelChip(words, spiceFile(words).found[0]!));
    const mosfet = into('.model MX NMOS(VTO=2 KP=0.1)');
    expect([mosfet.project.wires.map((w) => `${w.id} ${w.from[1]}`), mosfet.off]).toEqual([['C D', 'B G', 'E S'], []]);
    // A diode has one leg less, so nobody knows which wire belongs where.
    expect(into('.model DX D(IS=1n)').off).toHaveLength(3);
  });
  it('comes back out of a folder, a .zip and one file', async () => {
    const chip = modelChip(text, offered!);
    const project = { ...emptyProject('x'), items: [{ uid: 'q', item: 'own/bc', at: [0, 0] as [number, number], rot: 0 as const }], chips: { bc: chip } };
    const folder = toFolder(project);
    expect(folder.get('chips/bc/model.lib')).toBe(chip.program);
    const loose = [...folder].map(([name, words]) => ({ name, data: new TextEncoder().encode(words) }));
    expect(fromFolder(loose).chips).toEqual({ bc: chip });
    expect([...chipFiles({ name: 'bc', chip }).keys()]).toEqual(['bc.chip.json', 'bc.chip.lib']);
    expect(await openChips(zipChip({ name: 'bc', chip }))).toEqual([{ name: 'bc', chip }]);
    expect(await openChips(new TextEncoder().encode(writeChip({ name: 'bc', chip })))).toEqual([{ name: 'bc', chip }]);
  });
});
