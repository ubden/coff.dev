import { itemLights, lookOf, type Item, type Light, type Point } from '@coff/catalog';
import { itemGrips, type PinSource, type Placed } from '@coff/project';
import * as THREE from 'three';
import { heightAt, itemHeight, makeBody, pinTop, type Body, type Materials } from './body.ts';
import { Extra } from './extra.ts';
import { Glow } from './glow.ts';

/** An item and where it stands. */
export interface Role {
  placed: Placed;
  item: Item;
  matrix: THREE.Matrix4;
}

/** All items that look the same. They are drawn in one go, however many there are. */
interface Kind {
  body: Body;
  meshes: THREE.InstancedMesh[];
  uids: string[];
  /** Its lights, each with the height of the surface it sits in. */
  lights: { light: Light; height: number }[];
}

const keyOf = ({ item, placed }: Role): string => `${lookOf(item)} ${JSON.stringify(placed.props ?? {})}`;
const lightsOf = ({ item, placed: { props } }: Role): Kind['lights'] => itemLights(item, props).map((light) => ({ light, height: heightAt(item, props, light.at) + 0.5 }));

/** The items of a scene as bodies, with their lights, displays and pieces that turn. */
export class Cast {
  readonly group = new THREE.Group();
  readonly glow = new Glow();
  readonly roles = new Map<string, Role>();
  private readonly materials: Materials;
  private readonly kinds = new Map<string, Kind>();
  private readonly extras = new Map<string, Extra>();

  constructor(materials: Materials) {
    this.materials = materials;
    // Light is nothing a hand could take hold of.
    this.glow.points.raycast = () => undefined;
    this.group.add(this.glow.points);
  }

  /** Puts these items where they stand and takes all others away. */
  show(roles: Iterable<Role>): void {
    this.roles.clear();
    const groups = new Map<string, Role[]>();
    for (const role of roles) {
      this.roles.set(role.placed.uid, role);
      const key = keyOf(role);
      const group = groups.get(key);
      if (group) group.push(role);
      else groups.set(key, [role]);
    }
    for (const [key, kind] of this.kinds) {
      if (groups.has(key)) continue;
      this.drop(kind);
      this.kinds.delete(key);
    }
    for (const [key, group] of groups) {
      let kind = this.kinds.get(key);
      if (!kind) this.kinds.set(key, (kind = { body: makeBody(group[0]!.item, group[0]!.placed.props, this.materials), meshes: [], uids: [], lights: lightsOf(group[0]!) }));
      if (kind.uids.length !== group.length) this.populate(kind, group.length);
      kind.uids = group.map((r) => r.placed.uid);
      for (const mesh of kind.meshes) {
        group.forEach((role, i) => mesh.setMatrixAt(i, role.matrix));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.boundingSphere = null;
        mesh.boundingBox = null;
      }
    }
    this.furnish();
  }

  /** Pieces that turn, displays and digits belong to one item each. */
  private furnish(): void {
    for (const [uid, extra] of this.extras) {
      const role = this.roles.get(uid);
      if (role && keyOf(role) === extra.key) continue;
      extra.dispose();
      this.extras.delete(uid);
    }
    for (const role of this.roles.values()) {
      const { placed, item, matrix } = role;
      let extra = this.extras.get(placed.uid);
      if (!extra) {
        if (!Extra.needed(item, placed.props)) continue;
        this.extras.set(placed.uid, (extra = new Extra(keyOf(role), placed, item, this.materials)));
        this.group.add(extra.group);
      }
      extra.group.matrix.copy(matrix);
      extra.group.matrixWorldNeedsUpdate = true;
    }
  }

  private populate(kind: Kind, count: number): void {
    this.empty(kind);
    kind.meshes = kind.body.parts.map(({ geometry, material }) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      return mesh;
    });
  }

  private empty(kind: Kind): void {
    for (const mesh of kind.meshes) {
      this.group.remove(mesh);
      mesh.dispose();
    }
  }

  private drop(kind: Kind): void {
    this.empty(kind);
    kind.body.dispose();
  }

  /** Shows what goes on in the circuit. True when something has moved, which takes its shadow along. */
  live(live: PinSource | null): boolean {
    const { glow } = this;
    let moved = false;
    for (const extra of this.extras.values()) if (extra.show(live)) moved = true;
    const at = new THREE.Vector3();
    glow.begin();
    for (const role of live ? this.roles.values() : []) {
      const { placed, item, matrix } = role;
      const shine = ([x, y]: Point, height: number, size: number, color: string, alpha: number) => {
        at.set(x, height, y).applyMatrix4(matrix);
        glow.add(at.x, at.y, at.z, size, color, alpha);
      };
      // Lit holes would only wash out the white board; the parts in them show the same.
      if (item.category === 'breadboard') continue;
      for (const pin of item.pins) if (live!.read(placed.uid, pin.id)?.on && pin.kind !== 'rail' && pin.kind !== 'supply') shine(pin.at, pinTop(item, pin.style) + 0.6, 6, '#2fd86f', 0.9);
      const top = itemHeight(item, placed.props);
      for (const grip of itemGrips(item, placed.props)) if (grip.does === 'press' && live!.read(placed.uid, `closed:${grip.pin ?? grip.contact}`)?.on) shine(grip.at, top + 0.8, Math.max(6, Math.min(...grip.size) * 1.6), '#ffb23e', 0.8);
      const sound = item.category === 'sound' ? live!.read(placed.uid, 'sound') : undefined;
      if (sound?.on) shine([item.size[0] / 2, item.size[1] / 2], top + 1.5, Math.min(...item.size) * (1.6 + 0.8 * ((performance.now() / 600) % 1)), '#5cc8ff', 0.25 + 0.45 * (sound.level ?? 1));
      for (const { light, height } of this.kinds.get(keyOf(role))?.lights ?? []) {
        const pin = light.signal?.slice(light.signal.indexOf(':') + 1);
        const { on, level = 1, color } = live!.read(placed.uid, pin ?? '') ?? {};
        if (light.signal?.startsWith('pin-low:') ? on !== false : !on) continue;
        const tone = color === undefined ? light.color : `#${color.toString(16).padStart(6, '0')}`;
        // The bar of a digit lights up as a body of its own and only glimmers around it.
        if (light.to) shine([(light.at[0] + light.to[0]) / 2, (light.at[1] + light.to[1]) / 2], height, light.r * 9, tone, 0.3 * level);
        else shine(light.at, height, light.r * 7 * (0.7 + 0.3 * level), tone, 0.25 + 0.75 * level);
      }
    }
    glow.end();
    return moved;
  }

  /** The item that a ray has hit. */
  roleAt(hit: THREE.Intersection): Role | undefined {
    const extra = [...this.extras].find(([, e]) => e.group === hit.object.parent || e.group === hit.object.parent?.parent);
    const kind = [...this.kinds.values()].find((k) => k.meshes.includes(hit.object as THREE.InstancedMesh));
    return this.roles.get(extra?.[0] ?? kind?.uids[hit.instanceId ?? -1] ?? '');
  }

  dispose(): void {
    for (const kind of this.kinds.values()) this.drop(kind);
    for (const extra of this.extras.values()) extra.dispose();
    this.glow.dispose();
  }
}
