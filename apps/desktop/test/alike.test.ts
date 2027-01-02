import { expect, it } from 'vitest';
import { alike } from '../src/alike.ts';

const part = (id: string, title: string, category: string, job?: string) => ({ id, kind: 'part' as const, brand: '', name: id, title: { tr: title, en: title }, category: category as 'sensor', ...(job && { job }) });
const list = [
  part('dht22', 'Temperature and humidity sensor', 'sensor', 'celsius+humidity'),
  part('aht20', 'Temperature and humidity sensor', 'sensor', 'celsius+humidity'),
  part('bme280', 'Weather sensor', 'sensor', 'celsius+humidity+pressure'),
  part('tmp36', 'Temperature sensor', 'sensor', 'celsius'),
  part('hc-sr04', 'Distance sensor', 'sensor', 'distance'),
  part('led', 'LED, 5 mm', 'light'),
];

it('finds parts that measure the same, those that measure only that first', () => {
  expect(alike('dht22', list).map((e) => e.id)).toEqual(['aht20', 'bme280']);
  // Whoever needs the temperature alone can take any of them.
  expect(alike('tmp36', list).map((e) => e.id).sort()).toEqual(['aht20', 'bme280', 'dht22']);
  expect(alike('hc-sr04', list)).toEqual([]);
  expect(alike('nothing', list)).toEqual([]);
});
