import { buildNets, type Project } from '@coff/project';
import { fitRobot, Life, placeFor, PLATES, TURRET, type Fit } from '@coff/robot';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { Cables, lineOf, ringsOf } from '../src/cables.ts';
import { FRAMES } from '../src/frames.ts';
import { planOf, seatAll } from '../src/seats.ts';
import { placeIn, strandsOf, type Rig, type Strand } from '../src/strands.ts';
import { items, LESSONS, OTHERS } from './robots.ts';

/** A robot as the floor builds it, without anything that needs a screen. */
function build(project: Project): { fit: Fit; rig: Rig; strands: Strand[] } {
  const fit = fitRobot(project, items)!;
  const [root, deck, head, crown] = [new THREE.Group(), new THREE.Group(), new THREE.Group(), new THREE.Group()];
  crown.position.y = TURRET.up - TURRET.eyes;
  head.add(crown);
  const frame = FRAMES[fit.body](fit, (uid) => items.get(project.items.find((p) => p.uid === uid)?.item ?? ''));
  root.add(deck, head, frame.shop.node);
  const seating = seatAll(project, items, fit);
  if (seating.head) head.position.set(...seating.head);
  frame.show(new Life(fit, placeFor(project.drive)).robot);
  const rig: Rig = { root, deck, head, crown, shop: frame.shop, seating, fit };
  return { fit, rig, strands: strandsOf(project, items, rig) };
}

/** The middle line of a cable. */
function lineIn(root: THREE.Object3D, strand: Strand): THREE.Vector3[] {
  const places = strand.knots.map((k) => placeIn(root, k.node));
  const { rings, long } = ringsOf(strand, places);
  const line = new Float32Array(rings.length * 3);
  lineOf(strand, rings, long, places, line);
  return rings.map((_, i) => new THREE.Vector3().fromArray(line, i * 3));
}

const longOf = (line: THREE.Vector3[]) => line.slice(1).reduce((sum, p, i) => sum + p.distanceTo(line[i]!), 0);

describe('cables on a robot', () => {
  it.each([...LESSONS, ...OTHERS])('join everything that is wired on %s', (_, project) => {
    const { fit, rig, strands } = build(project);
    const floor = ['legs', 'biped'].includes(fit.body) ? -70 : 0;
    // Every wire between two items that can be seen has its cable, in its own colour.
    const seen = new Set([...rig.shop.leads.keys(), ...[rig.seating.rows.flat(), rig.seating.body, rig.seating.heads, rig.seating.tips].flat().map((r) => r.placed.uid)]);
    const ids = new Set(strands.map((s) => s.id));
    const wires = project.wires.filter((w) => seen.has(w.from[0]) && seen.has(w.to[0]));
    expect(wires.length).toBeGreaterThan(8);
    expect(wires.filter((w) => !ids.has(w.id))).toEqual([]);
    expect(ids.size).toBe(strands.length);
    // What has a wire has a cable, even when the wire ends on something without a place.
    const nets = buildNets(project, items);
    const wired = new Set(project.wires.flatMap((w) => [w.from, w.to].filter(([uid]) => seen.has(uid)).filter((e) => nets.of(...e)).map(([uid]) => uid)));
    expect([...wired].filter((uid) => !strands.some((s) => s.ends.some((e) => e[0] === uid)))).toEqual([]);

    for (const strand of strands) {
      const line = lineIn(rig.root, strand);
      expect(line.every((p) => Number.isFinite(p.x + p.y + p.z)), strand.id).toBe(true);
      expect(Math.min(...line.map((p) => p.y)), strand.id).toBeGreaterThan(floor);
      // From plug to plug, without a jump and without a detour.
      for (const [i, end] of [line[0]!, line.at(-1)!].entries()) {
        const tip = strand.tips[i as 0 | 1];
        expect(end.distanceTo(tip.from.clone().addScaledVector(tip.out, tip.long).applyMatrix4(placeIn(rig.root, tip.node))), strand.id).toBeLessThan(0.1);
      }
      for (const [i, p] of line.slice(1).entries()) expect(p.distanceTo(line[i]!), strand.id).toBeLessThan(25);
      // The frame of a machine that draws is half a metre wide.
      expect(longOf(line), strand.id).toBeLessThan(1000);
    }
  });

  it('do not run through the boards they pass', () => {
    const { rig, strands } = build(LESSONS.get('robot-hexapod')!);
    const deck = rig.seating.rows.flat().map(({ item, matrix, placed }) => ({ uid: placed.uid, item, back: matrix.clone().invert() }));
    for (const strand of strands)
      for (const p of lineIn(rig.root, strand))
        for (const { item, back } of deck) {
          const q = p.clone().applyMatrix4(back);
          // The board itself is 1.6 mm thick, whatever stands on it.
          const inside = q.x > 0 && q.z > 0 && q.x < item.size[0] && q.z < item.size[1] && q.y > -0.5 && q.y < 1.6;
          expect(inside, `${strand.id} ${item.id}`).toBe(false);
        }
  });

  it('follow a joint that moves, and nothing else does', () => {
    const { rig, strands } = build(LESSONS.get('robot-hexapod')!);
    const cables = new Cables(rig.root);
    cables.show(strands);
    expect(cables.count).toBe(strands.length);
    expect(cables.follow()).toBe(false);
    const mesh = cables.node.children[0] as THREE.Mesh;
    const spots = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const now = () => Array.from(spots.array as Float32Array);
    const was = now();
    const lead = [...rig.shop.leads.values()][0]!;
    lead.node.rotation.y += 0.3;
    expect(cables.follow()).toBe(true);
    const changed = now().filter((v, i) => v !== was[i]).length;
    // Three wires out of the many of this robot.
    expect(changed).toBeGreaterThan(0);
    expect(changed).toBeLessThan(was.length / 5);
    expect(now().every(Number.isFinite)).toBe(true);
    cables.dispose();
    expect(rig.root.children).not.toContain(cables.node);
  });

  it.each([['robot-arm', 50, 58], ['robot-turret', 54, 62], ['radar', 54, 62], ['sun', 54, 62]] as const)('go over the edges of both sheets below the turntable of %s, however it is turned', (name, upper, lower) => {
    const { rig, strands } = build((LESSONS.get(name) ?? OTHERS.get(name))!);
    const table = [...rig.shop.ties.values()].flat().find((t) => t.loop === 'round')!.node;
    for (const angle of [-80, -40, 0, 40, 80]) {
      table.rotation.y = (angle * Math.PI) / 180;
      for (const strand of strands) {
        const line = lineIn(rig.root, strand);
        for (const [i, p] of line.slice(1).entries())
          for (const [half, y] of [[upper, 26.5], [lower, 1.5]] as const) {
            const from = line[i]!;
            if ((from.y - y) * (p.y - y) >= 0) continue;
            const { x, z } = from.clone().lerp(p, (y - from.y) / (p.y - from.y));
            expect(Math.max(Math.abs(x), Math.abs(z)), `${strand.id} at ${angle}`).toBeGreaterThan(half);
          }
      }
    }
  });

  it('light up for the item or the pin that somebody has picked', () => {
    const { rig, strands } = build(LESSONS.get('robot-drive')!);
    const cables = new Cables(rig.root);
    cables.show(strands);
    const colors = () => ((cables.node.children[0] as THREE.Mesh).geometry.getAttribute('color') as THREE.BufferAttribute).array.slice();
    const plain = colors();
    const [uid, pin] = strands[0]!.ends[0];
    cables.light(uid);
    const all = colors();
    expect(all).not.toEqual(plain);
    cables.light(uid, pin);
    expect(colors()).not.toEqual(all);
    // They stay lit when the robot is built anew, for example with one more wire.
    const one = colors();
    cables.show(strands);
    expect(colors()).toEqual(one);
    // An item without a cable, or the floor, puts them back.
    cables.light('nobody');
    expect(colors()).toEqual(plain);
    cables.light(uid);
    cables.light();
    expect(colors()).toEqual(plain);
    cables.dispose();
  });

  it('are laid anew for another wire, and not for another letter in the program', () => {
    const project = LESSONS.get('robot-drive')!;
    const { items: all, wires } = project;
    const plan = (change: Partial<Project>) => planOf({ ...project, ...change }, items, fitRobot(project, items)!);
    const was = plan({});
    expect(plan({ items: all.map((i) => ({ ...i, code: 'void loop() {}' })) })).toBe(was);
    expect(plan({ wires: wires.slice(1) })).not.toBe(was);
    expect(plan({ wires: wires.map((w, i) => (i ? w : { ...w, color: 'white' })) })).not.toBe(was);
    expect(plan({ items: all.map((i, n) => (n ? i : { ...i, at: [i.at[0] + 5, i.at[1]] })) })).not.toBe(was);
  });

  it('bring the power of a board from the bank that rides along', () => {
    for (const id of ['robot-hills', 'robot-maze', 'robot-hexapod', 'robot-biped', 'robot-balance']) {
      const { rig, strands } = build(LESSONS.get(id)!);
      const bank = rig.seating.rows.flat().find((r) => r.placed.uid === 'feed:esp')!;
      const cord = strands.find((s) => s.id === 'feed:esp')!;
      expect(cord.ends, id).toEqual([['feed:esp', 'usb'], ['esp', 'usb']]);
      // Nothing else lies where it lies.
      const box = (r: typeof bank) => new THREE.Box3(new THREE.Vector3(1, 0.5, 1), new THREE.Vector3(r.item.size[0] - 1, 5, r.item.size[1] - 1)).applyMatrix4(r.matrix);
      expect(rig.seating.rows.flat().filter((r) => r !== bank && box(r).intersectsBox(box(bank))).map((r) => r.placed.uid), id).toEqual([]);
    }
    const line = LESSONS.get('robot-line')!;
    expect(build(line).strands.some((s) => s.id.startsWith('feed:'))).toBe(false);
  });

  it('lead over the edge of the table when a computer feeds the board', () => {
    const { rig, fit } = build(LESSONS.get('robot-arm')!);
    const cord = strandsOf(LESSONS.get('robot-arm')!, items, { ...rig, leave: (from, way) => from.clone().addScaledVector(way, 200) }).find((s) => s.id === 'feed:uno')!;
    const long = lineIn(rig.root, cord);
    if (cord.ends[0][0] === 'uno') long.reverse();
    const edge = PLATES[fit.body].back - 200 + (PLATES[fit.body].front - PLATES[fit.body].back) / 2;
    expect(long[0]!.y).toBeLessThan(-50);
    for (const p of long) if (p.x > edge + 6) expect(p.y).toBeGreaterThan(1);
  });

  it('has none when nothing is wired', () => {
    const robot = LESSONS.get('robot-drive')!;
    const { rig, strands } = build({ ...robot, items: robot.items.map((i) => (items.get(i.item)?.kind === 'board' ? { ...i, feed: 'none' } : i)), wires: [] });
    const cables = new Cables(rig.root);
    cables.show(strands);
    expect([cables.count, cables.follow()]).toEqual([0, false]);
    cables.dispose();
  });
});
