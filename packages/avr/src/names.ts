import type { ChipPlan, Register } from './chips.ts';

/** The names that programs in assembly get from `m328Pdef.inc` or `<avr/io.h>`: registers, bits, interrupts and sizes. */

/** What AVRASM2 calls the place of an interrupt in the table. */
function placeName(vector: string): string {
  const [, what, n = ''] = /^([A-Z]+?)(\d?)(?:_|$)/.exec(vector) ?? [];
  const end = vector.slice(vector.indexOf('_') + 1);
  if (what === 'TIMER') return end === 'OVF' ? `OVF${n}addr` : end === 'CAPT' ? `ICP${n}addr` : end === 'FPF' ? `FPF${n}addr` : `OC${n}${end.slice(-1)}addr`;
  if (what === 'USART') return `${end === 'RX' ? 'URXC' : end === 'TX' ? 'UTXC' : 'UDRE'}${n}addr`;
  if (vector.startsWith('PCINT')) return `PCI${vector.slice(5)}addr`;
  return { SPI_STC: 'SPIaddr', ADC: 'ADCCaddr', EE_READY: 'ERDYaddr', EE_RDY: 'ERDYaddr', ANALOG_COMP: 'ACIaddr', ANA_COMP: 'ACIaddr', SPM_READY: 'SPMRaddr' }[vector] ?? `${vector}addr`;
}

export interface Names {
  values: Map<string, number>;
  /** Names of registers, to tell somebody who mixes up their two addresses. */
  registers: Map<string, Register>;
}

/** All names of the chip. `offset`: what the first 64 registers have on top of their I/O address, 32 with avr-libc. */
export function names(plan: ChipPlan, gnu: boolean, offset: number): Names {
  const values = new Map<string, number>();
  const registers = new Map<string, Register>();
  const put = (r: Register, name = r.name) => {
    values.set(name, r.at < 0x60 ? r.at - 0x20 + offset : r.at);
    registers.set(name, r);
  };
  for (const r of plan.registers) {
    put(r);
    const pair = r.name.endsWith('L') && plan.registers.some((x) => x.name === `${r.name.slice(0, -1)}H`);
    // avr-libc also has one name for both halves.
    if (pair && gnu) put(r, r.name.slice(0, -1));
    for (const [i, b] of r.bits.entries()) {
      if (b === '-' || r.name === 'SREG') continue;
      values.set(b, 7 - i);
      if (b.startsWith('PORT')) values.set(`P${b.slice(4)}`, 7 - i);
    }
  }
  if (gnu) values.set('ADCW', values.get('ADCL')!);
  for (const [i, b] of ['C', 'Z', 'N', 'V', 'S', 'H', 'T', 'I'].entries()) values.set(`SREG_${b}`, i);
  for (const [i, name] of plan.names.entries()) if (i && name) gnu || values.set(placeName(name), i * plan.vector);
  const [first, last] = plan.ram;
  const bytes = plan.words * 2;
  const more: Record<string, number> = gnu
    ? { RAMSTART: first, RAMEND: last, FLASHEND: bytes - 1, E2END: plan.eeprom - 1, SPM_PAGESIZE: plan.page, _VECTORS_SIZE: plan.vectors * plan.vector * 2, __SFR_OFFSET: offset }
    : { SRAM_START: first, SRAM_SIZE: last + 1 - first, RAMEND: last, FLASHEND: plan.words - 1, EEPROMEND: plan.eeprom - 1, E2END: plan.eeprom - 1, EEPROM_SIZE: plan.eeprom, PAGESIZE: plan.page / 2, INT_VECTORS_SIZE: plan.vectors * plan.vector, SIGNATURE_000: plan.signature[0], SIGNATURE_001: plan.signature[1], SIGNATURE_002: plan.signature[2] };
  for (const [k, v] of Object.entries(more)) values.set(k, v);
  return { values, registers };
}

/** The interrupt that `TIMER1_COMPA_vect` names. Undefined: none of this chip. */
export function vectorOf(plan: ChipPlan, label: string): number | undefined {
  const number = /^__vector_(\d+)$/.exec(label);
  if (number) return Number(number[1]) < plan.vectors ? Number(number[1]) : undefined;
  const name = label.replace(/_vect$/, '');
  // The small chip has two names for those of its timers.
  const n = [name, name.replace(/^TIM(\d)_/, 'TIMER$1_')].map((x) => plan.names.indexOf(x)).find((x) => x > 0);
  return label.endsWith('_vect') ? n : undefined;
}

/** Whether a file that is included is one of those with the names of a chip, and of which. */
export function headerOf(file: string): { gnu: boolean; chip?: string } | undefined {
  if (/^avr\/(io|interrupt|sfr_defs|common|iom?\w+)\.h$/.test(file)) return { gnu: true };
  const chip = /(?:^|[\\/])(m|tn|usb|xm)(\w+?)def\.inc$/i.exec(file);
  return chip ? { gnu: false, chip: `${chip[1]!.toLowerCase() === 'tn' ? 'attiny' : 'atmega'}${chip[2]!.toLowerCase()}` } : undefined;
}
