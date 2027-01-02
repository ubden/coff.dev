// Diodes, transistors and MOSFETs as their makers describe them: the equations of SPICE for a current that flows steadily.
// The signs are those of SPICE too: a current counts from a leg into the part. Where the equations come from is told in
// docs/spice-models.md.

export const KELVIN = 273.15;
const [BOLTZMANN, CHARGE] = [1.380649e-23, 1.602176634e-19];
/** Farads in a metre of silicon oxide and of silicon. */
const [OXIDE, SILICON] = [3.9 * 8.854187817e-12, 11.7 * 8.854187817e-12];

/** What a .model line gives, in small letters. */
export type Params = Readonly<Record<string, number>>;

/** Volts that the heat itself gives to the charges. */
export const heatVolts = (celsius: number): number => (BOLTZMANN * (celsius + KELVIN)) / CHARGE;

/** Above this exponent a curve goes straight on, so that no number gets too large. It is about a thousand amperes for the usual parts. */
const STEEP = 1e3;
/** `amps · (e^(v / slope) − 1)`. */
function rise(amps: number, slope: number): (v: number) => number {
  if (!(amps > 0)) return () => 0;
  const knee = slope * Math.log(Math.max(STEEP, 2 * amps) / amps);
  const high = amps * Math.exp(knee / slope);
  return (v) => (v > knee ? high * (1 + (v - knee) / slope) : amps * Math.exp(v / slope)) - amps;
}

/** A current that grows e times with every `slope` volts. From `knee` on it is so steep that a straight line beside it is only good for small steps. */
export interface Steep {
  slope: number;
  knee: number;
}
const steepOf = (amps: number, slope: number): Steep => ({ slope, knee: amps > 0 ? slope * Math.log(slope / (Math.SQRT2 * amps)) : Infinity });
/** How far a step from `was` to `v` may go at once: no more than the current of its straight line would take. */
export const along = (v: number, was: number, { slope, knee }: Steep): number => (v <= knee || v <= was + 2 * slope ? v : was < knee ? knee : was + slope * Math.log(1 + (v - was) / slope));

/** How a saturation current grows with the heat: (T/Tn)^(xti/n) · e^((T/Tn − 1) · eg / (n · Vt)). */
function warmed(amps: number, n: number, celsius: number, nominal: number, xti: number, gap: number): number {
  if (celsius === nominal) return amps;
  const ratio = (celsius + KELVIN) / (nominal + KELVIN);
  return amps * ratio ** (xti / n) * Math.exp(((ratio - 1) * gap) / (n * heatVolts(celsius)));
}
const nominalOf = (p: Params): number => p['tnom'] ?? p['tref'] ?? p['t_measured'] ?? 27;
/** Zero stands for "there is none" where it would make no sense. */
const orNone = (v: number | undefined): number => (v ? v : Infinity);

export interface DiodeModel {
  /** Ohms in front of the junction. */
  ohms: number;
  /** Amperes from the anode to the cathode at this many volts across the junction. */
  amps(v: number): number;
  steep: Steep;
  /** The same for the other direction, from the breakdown on. */
  breaks: (Steep & { volts: number }) | undefined;
}

/**
 * Shockley: Id = IS · (e^(V/(N·Vt)) − 1), less at high currents (IKF), more at low ones (ISR, NR), and in the other
 * direction IBV · e^(−(V + BV)/(NBV·Vt)) from the breakdown voltage on.
 */
export function diodeModel(p: Params, celsius = 27, area = 1): DiodeModel {
  const [vt, nominal] = [heatVolts(celsius), nominalOf(p)];
  const warm = celsius - nominal;
  const [n, nr, gap, xti] = [p['n'] ?? 1, p['nr'] ?? 2, p['eg'] ?? 1.11, p['xti'] ?? 3];
  const is = area * warmed(p['is'] ?? 1e-14, n, celsius, nominal, xti, gap);
  const forward = rise(is, n * vt);
  const ikf = orNone(p['ikf']) * area;
  const extra = p['isr'] ? rise(area * warmed(p['isr'], nr, celsius, nominal, xti, gap), nr * vt) : undefined;
  const [vj, m] = [p['vj'] ?? 1, p['m'] ?? 0.5];
  const bv = p['bv'] ? p['bv'] * (1 + (p['tbv1'] ?? 0) * warm + (p['tbv2'] ?? 0) * warm ** 2) : undefined;
  const backs = bv === undefined ? [] : ([[p['ibv'] ?? 1e-10, p['nbv'] ?? 1], [p['ibvl'] ?? 0, p['nbvl'] ?? 1]] as const).map(([amps, nb]) => rise(area * amps, nb * vt));
  const back = bv === undefined ? undefined : (v: number) => backs.reduce((sum, b) => sum + b(-v - bv), 0) + area * ((p['ibv'] ?? 1e-10) + (p['ibvl'] ?? 0));
  return {
    ohms: ((p['rs'] ?? 0) * (1 + (p['trs1'] ?? 0) * warm + (p['trs2'] ?? 0) * warm ** 2)) / area,
    steep: steepOf(is, n * vt),
    breaks: bv === undefined ? undefined : { ...steepOf(area * (p['ibv'] ?? 1e-10), (p['nbv'] ?? 1) * vt), volts: bv },
    amps: (v) => {
      const plain = forward(v);
      let i = ikf < Infinity && plain > 0 ? plain * Math.sqrt(ikf / (ikf + plain)) : plain;
      if (extra) i += extra(v) * ((1 - Math.min(v, vj) / vj) ** 2 + 0.005) ** (m / 2);
      return back ? i - back(v) : i;
    },
  };
}

export interface BipolarModel {
  /** 1 for an NPN, −1 for a PNP. */
  sign: 1 | -1;
  /** Ohms in front of the collector and the emitter. */
  collector: number;
  emitter: number;
  /** Has the base a resistance of its own? */
  based: boolean;
  /** Currents into the collector and the base, for the volts at the junctions as an NPN has them. `charge`: how crowded the base is. */
  amps(vbe: number, vbc: number): { c: number; b: number; charge: number };
  /** Ohms in front of the base at this crowd and this current. */
  base(charge: number, amps: number): number;
  /** The junctions of the base to the emitter and to the collector. */
  steep: readonly [Steep, Steep];
}

/**
 * Gummel and Poon: Ic = (If − Ir)/qb − Ir/BR − ISC·(…), Ib = If/BF + ISE·(…) + Ir/BR + ISC·(…), with
 * qb = q1/2 · (1 + (1 + 4·q2)^NK), q1 = 1/(1 − Vbc/VAF − Vbe/VAR), q2 = If/IKF + Ir/IKR.
 */
export function bipolarModel(p: Params, pnp: boolean, celsius = 27, area = 1): BipolarModel {
  const [vt, nominal] = [heatVolts(celsius), nominalOf(p)];
  const ratio = (celsius + KELVIN) / (nominal + KELVIN);
  const [gap, xti, xtb] = [p['eg'] ?? 1.11, p['xti'] ?? p['pt'] ?? 3, p['xtb'] ?? 0];
  const is = p['is'] ?? 1e-16;
  const warm = warmed(is, 1, celsius, nominal, xti, gap);
  const gain = ratio ** xtb;
  /** The leaks get warm with the same crystal, and more slowly the higher their own factor is. */
  const leak = (amps: number | undefined, n: number) => rise((area * (amps ?? 0) * (warm / is) ** (1 / n)) / gain, n * vt);
  const [ne, nc, nf, nr] = [p['ne'] ?? 1.5, p['nc'] ?? 2, p['nf'] ?? 1, p['nr'] ?? 1];
  const [into, back] = [rise(area * warm, nf * vt), rise(area * warm, nr * vt)];
  const [leakE, leakC] = [leak(p['ise'], ne), leak(p['isc'], nc)];
  const [bf, br] = [(p['bf'] ?? 100) * gain, (p['br'] ?? 1) * gain];
  const [vaf, vAr] = [orNone(p['vaf'] ?? p['va']), orNone(p['var'] ?? p['vb'])];
  const [ikf, ikr] = [orNone(p['ikf'] ?? p['ik']) * area, orNone(p['ikr']) * area];
  const nk = p['nk'] ?? p['nkf'] ?? 0.5;
  const rb = (p['rb'] ?? 0) / area;
  const [rbm, irb] = [p['rbm'] === undefined ? rb : p['rbm'] / area, orNone(p['irb']) * area];
  return {
    sign: pnp ? -1 : 1,
    collector: (p['rc'] ?? 0) / area,
    emitter: (p['re'] ?? 0) / area,
    based: rb > 0,
    steep: [steepOf(area * warm, nf * vt), steepOf(area * warm, nr * vt)],
    amps: (vbe, vbc) => {
      const [f, r, le, lc] = [into(vbe), back(vbc), leakE(vbe), leakC(vbc)];
      const q1 = 1 / Math.max(1e-3, 1 - vbc / vaf - vbe / vAr);
      const q2 = f / ikf + r / ikr;
      const charge = (q1 / 2) * (1 + Math.max(0, 1 + 4 * q2) ** nk);
      return { c: (f - r) / charge - r / br - lc, b: f / bf + le + r / br + lc, charge };
    },
    base: (charge, amps) => {
      if (irb === Infinity) return rbm + (rb - rbm) / charge;
      const share = Math.max(1e-9, Math.abs(amps) / irb);
      const z = (Math.sqrt(1 + (144 / Math.PI ** 2) * share) - 1) / ((24 / Math.PI ** 2) * Math.sqrt(share));
      const tan = Math.tan(z);
      return z < 1e-3 ? rb : rbm + (3 * (rb - rbm) * (tan - z)) / (z * tan * tan);
    },
  };
}

/** The size of a channel and of what belongs to it, from the line that uses the model. */
export interface ChannelSize {
  l?: number;
  w?: number;
  ad?: number;
  as?: number;
  nrd?: number;
  nrs?: number;
}

export interface FieldModel {
  /** 1 for an N channel, −1 for a P channel. */
  sign: 1 | -1;
  /** Ohms in front of the drain and the source, and beside the channel. */
  drain: number;
  source: number;
  beside: number;
  /** Volts at the gate from which on it conducts. */
  opens: number;
  /** Current from the drain to the source for volts against the source as an N channel has them, and `vds` not below zero. */
  amps(vgs: number, vds: number, vbs: number): number;
  /** The diodes between the bulk and the drain, and the bulk and the source. */
  body: { drain: DiodeModel; source: DiodeModel | undefined };
}

/** How the inner voltage of a junction changes with the heat. */
function coolerVolts(volts: number, celsius: number, nominal: number): number {
  if (celsius === nominal) return volts;
  const gap = (t: number) => 1.16 - (7.02e-4 * t * t) / (t + 1108);
  const [t, tn] = [celsius + KELVIN, nominal + KELVIN];
  return volts * (t / tn) - 3 * heatVolts(celsius) * Math.log(t / tn) - gap(tn) * (t / tn) + gap(t);
}

/** Power MOSFETs: the square law with its bulk at the source, softer where it begins, and a real diode beside it. */
export function powerModel(p: Params, pChannel: boolean, celsius = 27, count = 1): FieldModel {
  const nominal = nominalOf(p);
  const sign = pChannel ? -1 : 1;
  const kp = (p['kp'] ?? 1) * count * ((celsius + KELVIN) / (nominal + KELVIN)) ** (p['mu'] ?? p['bex'] ?? -1.5);
  const vto = sign * (p['vto'] ?? p['vt0'] ?? 0) - (p['tcvth'] ?? p['vtotc'] ?? 0) * (celsius - nominal);
  const [lambda, triode, soft, shift] = [p['lambda'] ?? 0, p['mtriode'] ?? 1, p['ksubthres'] ?? 0.1, p['subshift'] ?? 0];
  const { rb, ...others } = p;
  const body = diodeModel({ ...others, rs: rb ?? 0 }, celsius, count);
  return {
    sign,
    drain: (p['rd'] ?? 0) / count,
    source: (p['rs'] ?? 0) / count,
    beside: orNone(p['rds']) / count,
    opens: vto,
    amps: (vgs, vds) => {
      const over = vgs - vto - shift;
      const v = over / soft > 40 ? over : soft * Math.log1p(Math.exp(over / soft));
      const wide = kp * (1 + lambda * vds);
      const x = vds * triode;
      return x >= v ? (wide * v * v) / 2 : wide * x * (v - x / 2);
    },
    body: { drain: body, source: undefined },
  };
}

/** What of the levels 1 to 3 cannot be worked out with these numbers. */
export function channelTroubles(p: Params, size: ChannelSize): { name: string; tr: string; en: string }[] {
  const level = p['level'] ?? 1;
  const out: { name: string; tr: string; en: string }[] = [];
  const lacks = (name: string, tr: string, en: string) => void out.push({ name, tr, en });
  if (![1, 2, 3].includes(level)) lacks('level', `LEVEL=${level} desteklenmiyor. Burada 1, 2 ve 3 hesaplanır. Üreticinin başka bir modeli ya da bir VDMOS modeli dene.`, `LEVEL=${level} is not supported. The levels 1, 2 and 3 are worked out here. Try another model of the maker, or a VDMOS one.`);
  if (p['vto'] === undefined && p['vt0'] === undefined && p['nsub']) lacks('nsub', 'VTO verilmemiş. Eşik geriliminin yalnız NSUB ile bulunması desteklenmiyor. Satıra VTO ekle.', 'VTO is missing. Finding the threshold from NSUB alone is not supported. Add VTO to the line.');
  if (level === 2) for (const name of ['vmax', 'xj', 'nfs', 'neff']) if (p[name] && !(name === 'neff' && p[name] === 1)) lacks(name, `LEVEL=2 içinde ${name.toUpperCase()} desteklenmiyor.`, `${name.toUpperCase()} is not supported with LEVEL=2.`);
  if (level === 2 && p['nsub'] && p['lambda'] === undefined) lacks('nsub', 'LEVEL=2 içinde LAMBDA verilmemiş. NSUB ile bulunması desteklenmiyor. Satıra LAMBDA ekle.', 'LAMBDA is missing with LEVEL=2. Finding it from NSUB is not supported. Add LAMBDA to the line.');
  if (level === 3 && p['vmax'] && p['nsub'] && (p['kappa'] ?? 0.2) > 0) lacks('kappa', 'LEVEL=3 içinde VMAX, NSUB ve KAPPA birlikte desteklenmiyor. KAPPA=0 yazarsan hesaplanır, ama kanalın kısalması sayılmaz.', 'VMAX, NSUB and KAPPA together are not supported with LEVEL=3. With KAPPA=0 it can be worked out, but the channel then does not get shorter.');
  if (level === 3 && p['xj'] && p['nsub']) lacks('xj', 'LEVEL=3 içinde XJ ile NSUB birlikte desteklenmiyor.', 'XJ and NSUB together are not supported with LEVEL=3.');
  if (!((size.l ?? p['l'] ?? 1e-4) - 2 * (p['ld'] ?? 0) > 0)) lacks('ld', 'Kanalın boyu (L) sıfırdan büyük olmalı. LD iki kez çıkarılır.', 'The length of the channel (L) has to be more than zero. LD is taken off twice.');
  return out;
}

/** The levels 1 (Shichman and Hodges), 2 (Grove and Frohman) and 3 (half measured). */
export function channelModel(p: Params, pChannel: boolean, size: ChannelSize = {}, celsius = 27, count = 1): FieldModel {
  const [vt, nominal] = [heatVolts(celsius), nominalOf(p)];
  const sign = pChannel ? -1 : 1;
  const level = p['level'] ?? 1;
  const ratio = (celsius + KELVIN) / (nominal + KELVIN);
  const length = (size.l ?? p['l'] ?? 1e-4) - 2 * (p['ld'] ?? 0);
  const width = (size.w ?? p['w'] ?? 1e-4) * count;
  const cox = OXIDE / (p['tox'] ?? 1e-7);
  // The mobility is given in cm²/Vs, the doping in 1/cm³.
  const mobility = (p['uo'] ?? p['u0'] ?? 600) * 1e-4 * ratio ** -1.5;
  const beta = ((p['kp'] === undefined ? (p['tox'] === undefined && level === 1 ? 2e-5 * ratio ** -1.5 : mobility * cox) : p['kp'] * ratio ** -1.5) * width) / length;
  const doping = (p['nsub'] ?? 0) * 1e6;
  const phi0 = p['phi'] ?? (doping ? Math.max(0.1, 2 * heatVolts(nominal) * Math.log(doping / 1.45e16)) : 0.6);
  const gamma = p['gamma'] ?? (doping ? Math.sqrt(2 * SILICON * CHARGE * doping) / cox : 0);
  const phi = coolerVolts(phi0, celsius, nominal);
  const gap = (t: number) => 1.16 - (7.02e-4 * t * t) / (t + 1108);
  const vto = sign * (p['vto'] ?? p['vt0'] ?? 0);
  /** The threshold without what the bulk adds to it. */
  const flat = vto - gamma * Math.sqrt(phi0) + (gap(nominal + KELVIN) - gap(celsius + KELVIN)) / 2 + (phi - phi0) / 2;
  const lambda = p['lambda'] ?? 0;
  /** √(φ − Vbs), and straight on where the bulk would open its diode. */
  const root = (vbs: number): number => (vbs <= 0 ? Math.sqrt(phi - vbs) : Math.max(0, Math.sqrt(phi) * (1 - vbs / (2 * phi))));
  const narrow = ((p['delta'] ?? 0) * Math.PI * SILICON) / (cox * width);

  const first = (vgs: number, vds: number, vbs: number): number => {
    const over = vgs - flat - gamma * root(vbs);
    if (over <= 0) return 0;
    const wide = beta * (1 + lambda * vds);
    return vds >= over ? (wide * over * over) / 2 : wide * vds * (over - vds / 2);
  };
  const second = (vgs: number, vds: number, vbs: number): number => {
    const [eta, s] = [1 + narrow / 4, root(vbs)];
    const bare = flat + (narrow / 4) * s * s;
    const over = vgs - bare - gamma * s;
    if (over <= 0) return 0;
    const field = ((p['ucrit'] ?? 1e4) * 100 * SILICON) / (cox * over);
    const moves = p['uexp'] && field < 1 ? field ** p['uexp'] : 1;
    const g = gamma / eta;
    const x = (vgs - bare) / eta + s * s;
    const most = Math.max(0, gamma ? (vgs - bare) / eta + (g * g * (1 - Math.sqrt(1 + (4 * x) / (g * g)))) / 2 : (vgs - bare) / eta);
    const v = Math.min(vds, most);
    const amps = beta * moves * ((vgs - bare - (eta * v) / 2) * v - ((2 * gamma) / 3) * ((s * s + v) ** 1.5 - s ** 3));
    return Math.max(0, amps) / Math.max(0.05, 1 - lambda * vds);
  };
  const third = (vgs: number, vds: number, vbs: number): number => {
    const s = root(vbs);
    const side = narrow / 2;
    const feedback = gamma / (4 * Math.max(s, 1e-3)) + side;
    const sigma = ((p['eta'] ?? 0) * 8.15e-22) / (cox * length ** 3);
    const threshold = flat - sigma * vds + gamma * s + side * s * s;
    const fast = (p['nfs'] ?? 0) * 1e4;
    // With NFS a little current flows before it opens: it grows with e^(V/(n·Vt)) up to the point `on`.
    const xn = fast ? 1 + (CHARGE * fast) / cox + (gamma * s + side * s * s) / (2 * s * s) : 0;
    const on = threshold + (fast ? vt * xn : 0);
    if (!fast && vgs <= threshold) return 0;
    const over = Math.max(vgs, on) - threshold;
    const gate = 1 / (1 + (p['theta'] ?? 0) * over);
    const [u, vmax] = [mobility * gate, p['vmax'] ?? 0];
    const a = over / (1 + feedback);
    const limit = vmax ? (length * vmax) / u : Infinity;
    const most = vmax ? a + limit - Math.hypot(a, limit) : a;
    const v = Math.min(vds, most);
    let amps = beta * gate * (over - ((1 + feedback) * v) / 2) * v;
    if (vmax) amps /= 1 + (u * v) / (length * vmax);
    if (vds > most && !vmax && doping) {
      let less = Math.sqrt(((p['kappa'] ?? 0.2) * (vds - most) * 2 * SILICON) / (CHARGE * doping));
      // Before it is pinched off as a whole, the rest gets shorter ever more slowly.
      if (less > length / 2) less = length - (length * length) / (4 * less);
      amps /= 1 - less / length;
    }
    return vgs < on ? amps * Math.exp((vgs - on) / (xn * vt)) : amps;
  };

  const junction = (area: number | undefined): DiodeModel => {
    const js = p['js'] ?? 0;
    return diodeModel({ is: js && area ? js * area : (p['is'] ?? 1e-14), n: p['n'] ?? 1, tnom: nominal }, celsius, count);
  };
  const ohms = (own: number | undefined, squares: number | undefined): number => (own ?? (p['rsh'] ?? 0) * (squares ?? 1)) / count;
  return {
    sign,
    drain: ohms(p['rd'], size.nrd),
    source: ohms(p['rs'], size.nrs),
    beside: orNone(p['rds']) / count,
    opens: flat + gamma * Math.sqrt(phi),
    amps: level === 3 ? third : level === 2 ? second : first,
    body: { drain: junction(size.ad), source: junction(size.as) },
  };
}

/** Numbers with which the equations make no sense otherwise. */
export const MORE_THAN_0: ReadonlySet<string> = new Set(['n', 'nf', 'nr', 'ne', 'nc', 'nbv', 'nbvl', 'bf', 'br', 'vj', 'eg', 'phi', 'tox', 'uo', 'u0', 'l', 'w', 'mtriode', 'ksubthres']);
export const NOT_BELOW_0: ReadonlySet<string> = new Set(['is', 'rs', 'bv', 'ibv', 'ibvl', 'ikf', 'ik', 'isr', 'm', 'vaf', 'va', 'var', 'vb', 'ise', 'isc', 'ikr', 'irb', 'rb', 'rbm', 're', 'rc', 'rd', 'rsh', 'rds', 'js', 'kp', 'gamma', 'lambda', 'theta', 'eta', 'kappa', 'vmax', 'nsub', 'nfs', 'ucrit', 'uexp', 'nk', 'nkf', 'xj']);

/** The parameters of each kind of model. */
export interface Lists {
  /** Taken into account. */
  used: readonly string[];
  /** Only tell how fast it is, or how much it hisses. */
  later: readonly string[];
  /** Limits and names, which no equation uses. */
  says: readonly string[];
  /** Harmless with this value, and not supported with another one. */
  only?: Readonly<Record<string, number>>;
}
const SAYS = ['mfg', 'vendor', 'type', 'iave', 'vpk', 'ipk', 'irms', 'vrev', 'vceo', 'icrating', 'vds', 'ron', 'qg', 'vrrm', 'diss', 'lot', 'dev', 'temp_max'];
const BULK = ['cbd', 'cbs', 'cj', 'cjsw', 'mj', 'mjsw', 'pb', 'pbsw', 'fc', 'tt', 'cgso', 'cgdo', 'cgbo', 'cox', 'kf', 'af', 'rg', 'rb', 'jssw', 'nlev', 'gdsnoi', 'xqc'];
const NOMINAL = ['tnom', 'tref', 't_measured'];
export const LISTS: Readonly<Record<'diode' | 'bipolar' | 'channel' | 'power', Lists>> = {
  diode: {
    used: ['is', 'rs', 'n', 'bv', 'ibv', 'nbv', 'ibvl', 'nbvl', 'ikf', 'isr', 'nr', 'eg', 'xti', 'vj', 'm', 'trs1', 'trs2', 'tbv1', 'tbv2', 'level', ...NOMINAL],
    later: ['cjo', 'cj0', 'cj', 'cjsw', 'cjp', 'mjsw', 'php', 'vjsw', 'fc', 'fcs', 'tt', 'kf', 'af', 'tikf', 'vp'],
    says: SAYS,
  },
  bipolar: {
    used: ['is', 'bf', 'nf', 'vaf', 'va', 'ikf', 'ik', 'ise', 'ne', 'br', 'nr', 'var', 'vb', 'ikr', 'isc', 'nc', 'rb', 'irb', 'rbm', 're', 'rc', 'xtb', 'eg', 'xti', 'pt', 'nk', 'nkf', 'level', ...NOMINAL],
    later: ['cje', 'vje', 'mje', 'tf', 'xtf', 'vtf', 'itf', 'ptf', 'cjc', 'vjc', 'mjc', 'xcjc', 'xcjc2', 'tr', 'cjs', 'ccs', 'vjs', 'mjs', 'fc', 'kf', 'af', 'pc', 'pe', 'ps', 'me', 'mc', 'ms', 'qco', 'cco', 'iss', 'ns', 'trb1', 'trb2', 'trc1', 'trc2', 'tre1', 'tre2', 'trm1', 'trm2'],
    says: SAYS,
    only: { rco: 0, c2: 0, c4: 0, quasimod: 0, vo: Number.NaN, gamma: Number.NaN },
  },
  channel: {
    used: ['level', 'vto', 'vt0', 'kp', 'gamma', 'phi', 'lambda', 'rd', 'rs', 'rsh', 'rds', 'is', 'js', 'n', 'nsub', 'nfs', 'tox', 'uo', 'u0', 'ucrit', 'uexp', 'vmax', 'neff', 'delta', 'theta', 'eta', 'kappa', 'xj', 'ld', 'l', 'w', ...NOMINAL],
    later: [...BULK, 'utra', 'nss', 'tpg'],
    says: SAYS,
    only: { wd: 0 },
  },
  power: {
    used: ['vto', 'vt0', 'kp', 'lambda', 'mtriode', 'ksubthres', 'subshift', 'rd', 'rs', 'rb', 'rds', 'is', 'n', 'bv', 'ibv', 'nbv', 'eg', 'xti', 'mu', 'bex', 'tcvth', 'vtotc', ...NOMINAL],
    later: ['rg', 'cgdmax', 'cgdmin', 'cgs', 'a', 'cjo', 'cj0', 'm', 'vj', 'fc', 'tt', 'kf', 'af', 'phi'],
    says: SAYS,
    only: { rq: 0, vq: 0, theta: 0, rthjc: Number.NaN, rthca: Number.NaN, cthj: Number.NaN },
  },
};
