import { describe, expect, it } from 'vitest';
import { tellCircuit } from '../src/index.ts';
import { build, catalogue } from './fixtures.ts';

const project = { ...build({ u: 'uno', a: 'led', r: { item: 'resistor', props: { ohms: 4700 } } }, 'u.D2-r.1 r.2-a.A u.GND1-a.K'), name: 'Lamba' };

describe('a circuit in words', () => {
  it('names the parts, what touches what, and ends with an empty question', () => {
    const words = tellCircuit(project, catalogue, 'tr');
    expect(words).toContain('# Devrem: Lamba');
    expect(words).toContain('4,7 kΩ');
    const nets = words.slice(words.indexOf('## Bağlantılar'), words.indexOf('## Denetimin'));
    expect(nets.split('\n').filter((l) => l.startsWith('- '))).toHaveLength(3);
    expect(nets).toMatch(/: D2 ↔ /);
    expect(words.endsWith('## Sorum\n')).toBe(true);
  });

  it('passes on what the check found', () => {
    const bad = build({ u: 'uno', a: 'led' }, 'u.D2-a.A u.GND1-a.K');
    expect(tellCircuit(bad, catalogue, 'en')).toMatch(/- Danger: LED without a resistor\./);
    expect(tellCircuit(project, catalogue, 'en')).not.toContain('- Danger');
  });

  it('shows the program of a Raspberry Pi as Python, also when the project does not say so', () => {
    const items = new Map([['pi', { ...catalogue.get('uno')!, id: 'pi', chip: 'BCM2711' }]]);
    const words = tellCircuit({ ...project, items: [{ uid: 'p', item: 'pi', at: [0, 0], rot: 0, code: 'print(1)' }], wires: [] }, items, 'en');
    expect(words).toContain('```python\nprint(1)');
  });

  it('names the libraries of the project by what a program writes to get them, without their texts', () => {
    const libraries = [
      { name: 'Knob', files: [{ name: 'Knob.h', text: '// SECRET' }, { name: 'Knob.cpp', text: '' }] },
      { name: 'Many', files: Array.from({ length: 30 }, (_, n) => ({ name: `m${n + 10}.h`, text: '' })) },
    ];
    const words = tellCircuit({ ...project, libraries }, catalogue, 'en');
    expect(words).toContain('## Libraries in the project\n- Knob: Knob.h\n- Many: m10.h, ');
    expect(words).toContain('m21.h, …');
    expect(words).not.toMatch(/SECRET|m22\.h/);
    expect(tellCircuit(project, catalogue, 'tr')).not.toContain('kütüphaneler');
  });

  it('manages an empty desk and a part it does not know', () => {
    expect(tellCircuit(build({}), catalogue, 'en')).toContain('Nothing is connected yet.');
    const strange = build({ u: 'uno' });
    strange.items[0]!.item = 'nobody/knows';
    expect(tellCircuit(strange, catalogue, 'en')).toContain('- nobody/knows');
  });
});
