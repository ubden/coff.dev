import { describe, expect, it } from 'vitest';
import { beside, buildNets, moveItem, snap, turnItem, withoutItem, type Placed, type Project } from '../src/index.ts';
import { build, catalogue } from './fixtures.ts';

const get = (id: string) => catalogue.get(id)!;

/** A breadboard with an LED in a3/a4 (long leg first) and a sensor far away. */
function plugged(): Project {
  const project = build({ b: { item: 'board', at: [0, 100] }, s: { item: 'sonar', at: [200, 0] } });
  const led: Placed = { uid: 'd', item: 'led', at: [2.54 * 3 - 1.23, 100 + 2.54 - 8], rot: 0 };
  return { ...project, items: [...project.items, { ...led, at: snap(led, get('led'), project, catalogue) }] };
}
const at = (p: Project, uid: string) => p.items.find((i) => i.uid === uid)!.at;
/** Hole under a leg, named by the first hole of its column. */
const column = (p: Project, uid: string, pin: string) => buildNets(p, catalogue).of(uid, pin)?.contacts.find((c) => c.placed.uid === 'b')?.pin.id;

describe('turning', () => {
  it('keeps the first leg of a plugged part in its hole', () => {
    let p = plugged();
    const before = column(p, 'd', 'A');
    expect(before).toBeDefined();
    for (let i = 0; i < 4; i++) {
      p = turnItem(p, catalogue, 'd');
      expect(column(p, 'd', 'A')).toBe(before);
    }
    expect(at(p, 'd')).toEqual(at(plugged(), 'd'));
  });

  it('takes the parts of a breadboard along', () => {
    let p = plugged();
    const before = [column(p, 'd', 'A'), column(p, 'd', 'K')];
    for (const rot of [90, 180, 270, 0]) {
      p = turnItem(p, catalogue, 'b');
      expect(p.items.map((i) => i.rot)).toEqual([rot, 0, rot]);
      expect([column(p, 'd', 'A'), column(p, 'd', 'K')]).toEqual(before);
    }
    expect(at(p, 'd')).toEqual(at(plugged(), 'd'));
    expect(at(p, 's')).toEqual(at(plugged(), 's'));
  });

  it('puts a loose part back on the grid', () => {
    const p = turnItem(build({ s: { item: 'sonar', at: [1.27, 2.54] } }), catalogue, 's');
    expect(p.items[0]).toMatchObject({ rot: 90, at: [1.27, 2.54] });
  });

  it('leaves the project alone when the item is not there', () => {
    const p = plugged();
    expect(turnItem(p, catalogue, 'nobody')).toBe(p);
  });
});

describe('moving, adding and removing', () => {
  it('moves a breadboard with its parts, and a part alone', () => {
    const p = plugged();
    const both = moveItem(p, catalogue, 'b', [2.54, 0]);
    expect(at(both, 'd')[0] - at(p, 'd')[0]).toBeCloseTo(2.54);
    expect(at(both, 's')).toEqual(at(p, 's'));
    const one = moveItem(p, catalogue, 'd', [2.54, 0]);
    expect(at(one, 'b')).toEqual(at(p, 'b'));
  });

  it('puts a new item beside the others', () => {
    const fresh: Placed = { uid: 'n', item: 'led', at: [0, 0], rot: 0 };
    expect(beside(fresh, build({}), catalogue).at).toEqual([0, 0]);
    expect(beside(fresh, plugged(), catalogue).at).toEqual([240, 0]);
  });

  it('removes an item together with its wires', () => {
    const p = withoutItem(build({ u: 'uno', d: 'led', r: 'resistor' }, 'u.D2-r.1 r.2-d.A'), 'r');
    expect(p.items.map((i) => i.uid)).toEqual(['u', 'd']);
    expect(p.wires).toEqual([]);
  });
});
