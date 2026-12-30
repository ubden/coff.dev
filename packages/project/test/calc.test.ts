import { resistorBands } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { bandChoices, bandsToOhms, batteryHours, capacitorCode, divider, dividerFor, ledResistor, ohmsToBands, SHOP_OHMS, shopOhms } from '../src/index.ts';

describe('sums for the bench', () => {
  it('finds a resistor that can be bought and protects the LED', () => {
    const sum = ledResistor(5, 1.9, 15)!;
    expect(sum.exact).toBeCloseTo(206.67, 1);
    expect(sum.ohms).toBe(220);
    expect(sum.milliamps).toBeCloseTo(14.09, 2);
    expect(sum.milliwatts).toBeCloseTo(43.7, 1);
    expect(ledResistor(5, 2, 10, 2)!.exact).toBeCloseTo(100);
    // The supply cannot push anything through a blue LED.
    expect(ledResistor(3.3, 3.3, 10)).toBeUndefined();
    expect(ledResistor(5, 2, 0)).toBeUndefined();
  });

  it('never picks a smaller resistor than was asked for', () => {
    expect(shopOhms(220)).toBe(220);
    expect(shopOhms(220.1)).toBe(270);
    expect(shopOhms(2e7)).toBeUndefined();
    expect(SHOP_OHMS).toContain(4700);
    expect(SHOP_OHMS).toEqual([...SHOP_OHMS].sort((a, b) => a - b));
  });

  it('divides a voltage and suggests resistors for it', () => {
    expect(divider(5, 1000, 2000)!.volts).toBeCloseTo(3.333, 3);
    expect(divider(5, 0, 0)).toBeUndefined();
    const [upper, lower] = dividerFor(5, 3.3)!;
    const { volts, milliamps } = divider(5, upper, lower)!;
    expect(volts).toBeLessThanOrEqual(3.3);
    expect(volts).toBeGreaterThan(3.2);
    expect(milliamps).toBeLessThan(2);
    expect(dividerFor(3.3, 5)).toBeUndefined();
  });

  it('is careful with batteries', () => {
    expect(batteryHours(2000, 100)).toBeCloseTo(16);
    expect(batteryHours(2000, 0)).toBeUndefined();
  });

  it('reads the number on a capacitor', () => {
    expect(capacitorCode('104')).toBe(100_000);
    expect(capacitorCode('104K')).toBe(100_000);
    expect(capacitorCode('22')).toBe(22);
    expect(capacitorCode('220')).toBe(22);
    expect(capacitorCode('479')).toBe(4.7);
    expect(capacitorCode('abc')).toBeUndefined();
    expect(capacitorCode('')).toBeUndefined();
  });
});

describe('colour bands', () => {
  it('stand for a value', () => {
    expect(bandsToOhms(['red', 'red', 'brown', 'gold'])).toBe(220);
    expect(bandsToOhms(['yellow', 'purple', 'red', 'gold'])).toBe(4700);
    expect(bandsToOhms(['red', 'red', 'black', 'black', 'brown'])).toBe(220);
    expect(bandsToOhms(['yellow', 'purple', 'gold', 'gold'])).toBe(4.7);
  });

  it('come back the same for every value in the shop', () => {
    for (const bands of [4, 5] as const)
      for (const ohms of SHOP_OHMS) {
        const colors = ohmsToBands(ohms, bands)!;
        expect(colors, `${ohms}`).toHaveLength(bands);
        expect(bandsToOhms(colors)).toBeCloseTo(ohms, 6);
        colors.forEach((c, i) => expect(bandChoices(i, bands)).toContain(c));
      }
  });

  it('say so when a value has too many digits', () => {
    expect(ohmsToBands(1234, 4)).toBeUndefined();
    expect(ohmsToBands(1234, 5)).toBeUndefined();
    expect(ohmsToBands(1230, 5)).toEqual(['brown', 'red', 'orange', 'brown', 'brown']);
    expect(ohmsToBands(0, 4)).toBeUndefined();
  });

  it('match the drawing of a resistor', () => {
    for (const ohms of [10, 220, 4700, 10_000, 1e6]) expect(resistorBands(ohms)).toHaveLength(ohmsToBands(ohms, 4)!.length);
  });
});
