import { describe, expect, it } from 'vitest';
import { fromFolder, lostPrograms, placesIn, programName, toFolder } from '../src/folder.ts';
import { idfFiles, readIdf } from '../src/idf-folder.ts';
import { emptyProject, type Project } from '../src/project.ts';

const YML = 'main/idf_component.yml';
const program = (...headers: string[]): string => `${headers.map((h) => `#include "${h}"\n`).join('')}void app_main(void) {}\n`;

describe('the components of a folder for ESP-IDF', () => {
  it('name what does not come with ESP-IDF', () => {
    const text = idfFiles('room', program('esp_log.h', 'onewire_bus.h', 'ds18b20.h', 'mdns.h'), []).get(YML)!;
    expect(text.split('\n').map((l) => l.trim().split(':')[0]).filter(Boolean)).toEqual(['dependencies', 'espressif/mdns', 'espressif/onewire_bus', 'espressif/ds18b20']);
  });
  it('say where the helper for the network lies', () => {
    expect(idfFiles('room', program('protocol_examples_common.h'), []).get(YML)).toBe('dependencies:\n  protocol_examples_common:\n    path: ${IDF_PATH}/examples/common_components/protocol_examples_common\n');
  });
  it('are left out when everything comes with ESP-IDF, or when the project brings them', () => {
    expect(idfFiles('room', program('esp_wifi.h', 'nvs_flash.h'), []).has(YML)).toBe(false);
    expect(idfFiles('room', program('ds18b20.h'), [{ name: 'components/ds18b20/include/ds18b20.h', text: '' }]).has(YML)).toBe(false);
  });
  it('do not come back as a file of the person', () => {
    const code = program('protocol_examples_common.h');
    const all = [...idfFiles('room', code, [])].map(([name, text]) => ({ name, text }));
    expect(readIdf('room', all)).toEqual({ code, files: [] });
  });
});

describe('a desk that lives in a folder', () => {
  const desk = (code: string, files: { name: string; text: string }[] = []): Project =>
    ({ ...emptyProject('Hall'), items: [{ uid: 'esp', item: 'espressif/esp32-devkitc-v4', name: 'Hall', at: [0, 0], rot: 0, code, files }] });
  const listed = (files: Map<string, string>) => [...files].map(([name, text]) => ({ name, data: new TextEncoder().encode(text) }));

  it('knows the program of ESP-IDF by its place', () => {
    const project = desk(program('esp_log.h'), [{ name: 'lamp.h', text: '#pragma once\n' }]);
    const files = toFolder(project);
    expect([...files.keys()].sort()).toEqual(['Hall/CMakeLists.txt', 'Hall/main/CMakeLists.txt', 'Hall/main/lamp.h', 'Hall/main/main.c', 'circuit.coff']);
    const places = placesIn([...files]);
    expect(places.get('esp')).toEqual({ folder: 'Hall', main: 'main/main.c', language: undefined });
    expect(programName(project.items[0]!, 'Hall', () => undefined, places)).toBe('main/main.c');
    expect(lostPrograms([...files])).toEqual([]);
    // Saved again into the same folder, every file stays where it is.
    const again = toFolder(fromFolder(listed(files)), () => undefined, places);
    expect([...again.keys()].sort()).toEqual([...files.keys()].sort());
  });
  it('misses nothing when all files of the program have names of their own', () => {
    const files = toFolder(desk('', [{ name: 'main/hall.c', text: program('esp_log.h') }]));
    expect([...files.keys()]).toContain('Hall/main/hall.c');
    expect(lostPrograms([...files])).toEqual([]);
    expect(placesIn([...files]).get('esp')!.main).toBe('');
    expect(fromFolder(listed(files)).items[0]!.files).toEqual([{ name: 'main/hall.c', text: program('esp_log.h') }]);
  });
  it('says which program is gone', () => {
    const files = [...toFolder(desk(program('esp_log.h')))].filter(([name]) => !name.endsWith('main.c'));
    expect(lostPrograms(files)).toHaveLength(1);
  });
});
