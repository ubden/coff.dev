/** Numbers of the meter as people read them. */
export type Digits = (n: number) => string;

const three = (n: number): number => Number(n.toPrecision(3));

/** Three digits, and nothing below a millivolt. */
export const tidy = (v: number, number: Digits): string => number(Math.abs(v) < 5e-4 ? 0 : Math.abs(v) < 1 ? Math.round(v * 1000) / 1000 : three(v));

export function secondsText(s: number, number: Digits): string {
  const size = Math.abs(s);
  const [by, unit] = size >= 0.9995 ? [1, 's'] : size >= 0.9995e-3 ? [1e-3, 'ms'] : size >= 0.9995e-6 ? [1e-6, 'µs'] : [1e-9, 'ns'];
  return `${number(three(s / by))} ${unit}`;
}

export const hertzText = (hz: number, number: Digits): string => (hz >= 1e6 ? `${number(three(hz / 1e6))} MHz` : hz >= 1000 ? `${number(three(hz / 1000))} kHz` : `${number(three(hz))} Hz`);

/** 5 V, 20 mV or 3 µV. */
export function voltsText(v: number, number: Digits): string {
  const size = Math.abs(v);
  const [by, unit] = size >= 0.9995 || size < 1e-9 ? [1, 'V'] : size >= 0.9995e-3 ? [1e-3, 'mV'] : [1e-6, 'µV'];
  return `${number(three(v / by))} ${unit}`;
}
