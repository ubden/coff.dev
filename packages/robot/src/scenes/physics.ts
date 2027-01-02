import type { Weather } from '@coff/project';

export const clamp = (v: number, low = 0, high = 1): number => Math.max(low, Math.min(high, v));
/** Joules that warm a litre of water by one degree, and a litre of air. */
export const WATER = 4186;
const AIR = 1.2;
/** Metres a second, for every second that something falls. */
export const FALL = 9.81;

/** Height of the sun at noon, in degrees: a day in summer at the latitude of Ankara is a little above this. */
const NOON = 60;
/** What clouds and rain leave of the light of the day. */
const THROUGH: Record<Weather, number> = { clear: 1, cloudy: 0.15, rain: 0.06 };
/** Lux for each watt that the sun brings to a square metre. */
const LUX_OF_WATT = 115;

/** The time of day and the weather over a place. */
export class Sky {
  hour = 12;
  weather: Weather = 'clear';
  /** Seconds in which a day goes by. Undefined: the time of day stands still. */
  day: number | undefined;
  /** Degrees outside in the middle of the day. */
  warm = 20;
  /** Days that have gone by. */
  days = 0;

  step(h: number): void {
    if (!this.day) return;
    this.hour += (24 * h) / this.day;
    if (this.hour < 24) return;
    this.hour -= 24;
    this.days++;
  }

  /** Hours that go by in a second. */
  get pace(): number {
    return this.day ? 24 / this.day : 0;
  }

  /** Degrees of the sun above the level, below zero at night. */
  get high(): number {
    return NOON * Math.sin((Math.PI * (this.hour - 6)) / 12);
  }

  /**
   * Light outside, in lux: about 100 000 in the sun at noon, 400 when the sun goes down, 3.4 when it is six degrees
   * below the level, and then the light of the moon.
   */
  get lux(): number {
    const { high } = this;
    const open = high > 0 ? 400 + 100_000 * (Math.sin((high * Math.PI) / 180) / Math.sin((NOON * Math.PI) / 180)) ** 1.2 : Math.max(0.25, 400 * (3.4 / 400) ** (-high / 6));
    return open * THROUGH[this.weather];
  }

  /**
   * Brings the light outside to this many lux by turning the clock of the morning, or of the evening when it is later than
   * noon. The weather only clears up for what is brighter than it ever gets under these clouds.
   */
  lighten(lux: number): void {
    if (lux > 100_400 * THROUGH[this.weather]) this.weather = 'clear';
    const late = this.hour > 12;
    let [low, high] = [4, 12];
    for (let i = 0; i < 24; i++) {
      this.hour = (low + high) / 2;
      if (this.lux < lux) low = this.hour;
      else high = this.hour;
    }
    if (late) this.hour = 24 - this.hour;
  }

  /** Watts that the sun brings to a square metre. */
  get watts(): number {
    return this.lux / LUX_OF_WATT;
  }

  /** Degrees outside. While the days go by, the nights are colder than the afternoons. */
  get celsius(): number {
    return this.warm + (this.day ? 5 * Math.cos((Math.PI * (this.hour - 15)) / 12) - 5 : 0) - (this.weather === 'rain' ? 3 : 0);
  }

  get humidity(): number {
    return this.weather === 'rain' ? 92 : this.weather === 'cloudy' ? 65 : 45;
  }

  get night(): boolean {
    return this.high < 0;
  }
}

/** Watts that go through a square metre for each degree: a wall of this many millimetres, with the still air on both sides of it (ISO 6946). */
export const through = (thick: number, conducts: number): number => 1 / (0.13 + thick / 1000 / conducts + 0.04);
/** Watts per metre and degree: plywood, and the foam boards that models are built from. */
export const CONDUCTS = { wood: 0.13, foam: 0.035 } as const;

/** Grams of water that a cubic metre of air can hold at most at this temperature (formula of Magnus). */
export const holdsWater = (celsius: number): number => (216.7 * 6.112 * Math.exp((17.62 * celsius) / (243.12 + celsius))) / (273.15 + celsius);

/** The air in a room whose walls lose heat. */
export class Room {
  celsius: number;
  humidity: number;
  /** Parts in a million that are something to worry about: smoke or gas. */
  smoke = 0;
  readonly litres: number;
  /** Watts that the walls lose for each degree between inside and outside. */
  loses: number;
  /** Joules that warm the room by one degree: the air and the inner side of the walls. */
  readonly holds: number;
  /** Cubic metres of air an hour that go through an open window. */
  readonly airs: number;

  constructor(o: { litres: number; loses: number; holds: number; airs: number; celsius: number; humidity?: number }) {
    [this.litres, this.loses, this.holds, this.airs, this.celsius, this.humidity] = [o.litres, o.loses, o.holds, o.airs, o.celsius, o.humidity ?? 45];
  }

  /** `watts`: what warms it. `open`: how far its window is open, 0 to 1. `blows`: cubic metres an hour that a fan moves out. */
  step(h: number, watts: number, out: { celsius: number; humidity: number }, open = 0, blows = 0): void {
    // Even a shut room is never quite tight: its air changes about once in two hours.
    const air = this.litres / 2000 + this.airs * clamp(open) + blows;
    const wet = (this.humidity / 100) * holdsWater(this.celsius);
    // 0.33 Wh warm a cubic metre of air by one degree, whether it comes in through a window or through a crack.
    const lost = (this.loses + 0.33 * air) * (this.celsius - out.celsius);
    this.celsius += ((watts - lost) * h) / (this.holds + AIR * this.litres);
    const share = 1 - Math.exp((-air * 1000 * h) / 3600 / this.litres);
    const water = wet + ((out.humidity / 100) * holdsWater(out.celsius) - wet) * share;
    this.humidity = clamp((100 * water) / holdsWater(this.celsius), 1, 100);
    this.smoke *= 1 - share;
  }
}

/** Water in something with straight sides. Lengths in millimetres, water in millilitres. */
export class Tank {
  /** Millimetres of water. */
  level: number;
  /** Millilitres that ran over its edge. */
  spilled = 0;
  /** Square millimetres. */
  readonly area: number;
  readonly tall: number;

  constructor(o: { area: number; tall: number; level: number }) {
    [this.area, this.tall, this.level] = [o.area, o.tall, o.level];
  }

  get litres(): number {
    return (this.area * this.level) / 1e6;
  }

  /** Adds or takes millilitres. Gives back how much it really was: nothing comes out of an empty tank, and what does not fit runs over. */
  pour(ml: number): number {
    const was = this.level;
    const next = was + (ml * 1000) / this.area;
    this.level = clamp(next, 0, this.tall);
    if (next > this.tall) this.spilled += ((next - this.tall) * this.area) / 1000;
    return ((this.level - was) * this.area) / 1000 + (next > this.tall ? ((next - this.tall) * this.area) / 1000 : 0);
  }

  /** What runs out through a hole of so many square millimetres at its foot in that time: the higher the water, the quicker (Torricelli). */
  drain(h: number, hole: number): number {
    return -this.pour(-0.6 * hole * Math.sqrt(2 * FALL * 1000 * this.level) * h / 1000);
  }
}

/** Earth in a pot. A sensor feels what has reached it, a little after the water came. */
export class Soil {
  /** Percent of the water that it can hold. */
  moisture: number;
  /** What the sensor in it feels. */
  felt: number;
  /** Millilitres that it can hold. */
  readonly holds: number;
  /** Millilitres that ran out below, because it could not hold them. */
  ran = 0;

  constructor(holds: number, moisture: number) {
    [this.holds, this.moisture, this.felt] = [holds, moisture, moisture];
  }

  /** `dries`: percent that go in this step. */
  step(h: number, ml: number, dries: number): void {
    const next = this.moisture + (100 * ml) / this.holds;
    if (next > 100) this.ran += ((next - 100) * this.holds) / 100;
    this.moisture = clamp(Math.min(100, next) - dries, 0, 100);
    this.felt += (this.moisture - this.felt) * (1 - Math.exp(-h / 0.8));
  }

  set(moisture: number): void {
    this.moisture = this.felt = clamp(moisture, 0, 100);
  }
}
