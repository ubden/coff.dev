import { afterEach, expect, it, vi } from 'vitest';
import { installed } from '../src/shell.ts';

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

/** The installed program with these files in the folder of the class. */
async function withFiles(files: Record<string, string> | undefined) {
  const invoke = async (command: string, args?: { name: string }) => {
    if (!files) throw new Error('no such command');
    return command === 'shared_circuits' ? Object.keys(files).sort() : new TextEncoder().encode(files[args!.name]).buffer;
  };
  vi.stubGlobal('__TAURI__', { core: { invoke } });
  return import('../src/shared.ts');
}

it('shows the circuits of the class in the order in which a person counts', async () => {
  const { classCircuits, classFile, classTitle } = await withFiles({ '2 Çan.coff': '{"b":1}', '10 Yağmur.COFF': '{}', '1 Işık.coff': '{}' });
  const names = await classCircuits();
  expect(names.map(classTitle)).toEqual(['1 Işık', '2 Çan', '10 Yağmur']);
  const file = await classFile('2 Çan.coff');
  expect([file.name, await file.text()]).toEqual(['2 Çan.coff', '{"b":1}']);
});

it('shows nothing in a browser, and nothing when the folder cannot be read', async () => {
  expect(installed()).toBe(false);
  expect(await (await import('../src/shared.ts')).classCircuits()).toEqual([]);
  vi.resetModules();
  expect(await (await withFiles(undefined)).classCircuits()).toEqual([]);
});
