import type { Item } from '@coff/catalog';
import { Bench, type Hands, type Project } from '@coff/project';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, Rig } from '../src/index.ts';

/** What the program prints before, while and after the button of the pin is held down. */
function press(board: string, pin: string, mode: string, name: string): string[] {
  const item = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../boards', board, 'board.json'), 'utf8')) as Item;
  const project: Project = { format: 1, name: '', items: [{ uid: 'b', item: item.id, at: [0, 0], rot: 0 }], wires: [] };
  const { program, problem } = build(`void setup() { Serial.begin(115200); pinMode(${name}, ${mode}); }\nvoid loop() { Serial.println(digitalRead(${name})); delay(50); }`, item);
  if (problem) throw new Error(problem.text.en);
  const bench = new Bench(project, new Map([[item.id, item]]));
  const rig = new Rig(bench, new Map([['b', program]]));
  return [{}, { pressed: [pin] }, {}].map((hands: Hands) => {
    bench.setHands(new Map([['b', hands]]));
    rig.controllers[0]!.clear();
    rig.run(0.2);
    return [...new Set(rig.controllers[0]!.text.trim().split('\n'))].join();
  });
}

describe('buttons on boards', () => {
  it('reads the BOOT button of an ESP32', () => expect(press('espressif/esp32-devkitc-v4', 'GPIO0', 'INPUT_PULLUP', '0')).toEqual(['1', '0', '1']));
  it('reads a button that joins its pin with the supply', () => {
    expect(press('stmicroelectronics/nucleo-g431rb', 'PC13', 'INPUT', 'PC13')).toEqual(['0', '1', '0']);
    expect(press('stmicroelectronics/nucleo-f767zi', 'PC13', 'INPUT', 'USER_BTN')).toEqual(['0', '1', '0']);
    expect(press('generic/black-f407ve', 'PA0', 'INPUT_PULLDOWN', 'BTN_K_UP')).toEqual(['0', '1', '0']);
  });
  it('knows which chips can pull a pin down', () => {
    const down = (board: string, pin: string, name: string) => press(board, pin, 'INPUT_PULLDOWN', name);
    expect(down('espressif/esp32-devkitc-v4', 'GPIO0', '0')).toEqual(['0', '0', '0']);
    expect(() => down('arduino/uno-r3', 'D2', '2')).toThrow('INPUT_PULLUP');
    expect(() => down('nodemcu/devkit-v1', 'D1', '5')).toThrow('no resistor to ground');
  });
  it('reads a button whose pin has no place on the edge of the board', () => expect(press('doit/esp32-devkit-v1', 'GPIO0', 'INPUT_PULLUP', '0')).toEqual(['1', '0', '1']));
  it('needs no resistor in the chip where one is on the board', () => {
    expect(press('lilygo/t-display', 'GPIO35', 'INPUT', '35')).toEqual(['1', '0', '1']);
    expect(press('stmicroelectronics/nucleo-f411re', 'PC13', 'INPUT', 'PC13')).toEqual(['1', '0', '1']);
  });
});
