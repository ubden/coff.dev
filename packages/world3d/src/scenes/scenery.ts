import { bodyOf, type Move, type Piece, type Site, type Vec } from '@coff/robot';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const turn = (degrees = 0): number => (degrees * Math.PI) / 180;
/** Millimetres with z up and y away from the viewer, as the graphics card wants them. */
export const spot = ([x, y, z]: Vec): THREE.Vector3 => new THREE.Vector3(x, z, -y);

function shapeOf({ shape, size: [w, d, h] }: Piece): THREE.BufferGeometry {
  switch (shape) {
    case 'box':
      return Math.min(w, d, h) > 4 ? new RoundedBoxGeometry(w, h, d, 2, Math.min(w, d, h) * 0.12).translate(0, h / 2, 0) : new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0);
    case 'tube':
      return new THREE.CylinderGeometry(0.5, 0.5, h, 28).scale(w, 1, d).translate(0, h / 2, 0);
    case 'cone':
      return new THREE.ConeGeometry(0.5, h, 32).scale(w, 1, d).translate(0, h / 2, 0);
    case 'ring':
      return new THREE.TorusGeometry(0.5, 0.08, 10, 32).rotateX(Math.PI / 2).scale(w, h * 6, d);
    default:
      return new THREE.SphereGeometry(0.5, 24, 16).scale(w, h, d).translate(0, h / 2, 0);
  }
}

interface Node {
  group: THREE.Group;
  piece: Piece;
  paint?: THREE.MeshStandardMaterial;
  /** What it was when it was last moved. */
  told: string;
}

/** The things of a place, built from simple shapes. */
export class Scenery {
  readonly group = new THREE.Group();
  private readonly nodes = new Map<string, Node>();
  private readonly lamps: { job: string; paint: THREE.MeshStandardMaterial; level: number }[] = [];
  private readonly rubbish: { dispose(): void }[] = [];

  /** Builds a place, and everybody who goes around in it. */
  constructor(site: Site) {
    this.add(site.pieces, this.group);
    for (const f of site.figures) {
      const before = new Set(this.nodes.keys());
      this.add(bodyOf(`figure ${f.id}`, f.kind, f.color), this.group);
      for (const [id, { group }] of this.nodes) if (!before.has(id)) group.userData.figure = f.id;
    }
  }

  private add(pieces: readonly Piece[], to: THREE.Group): void {
    const shared = new Map<string, THREE.MeshStandardMaterial>();
    for (const piece of pieces) {
      const group = new THREE.Group();
      group.rotation.order = 'YXZ';
      const node: Node = { group, piece, told: '' };
      if (piece.shape !== 'none') {
        const key = `${piece.color} ${piece.clear ?? 0} ${piece.smooth ?? ''}`;
        let paint = piece.id || piece.lit ? undefined : shared.get(key);
        if (!paint) {
          paint = new THREE.MeshStandardMaterial({ color: piece.color, roughness: piece.smooth ? 0.25 : 0.8, ...(piece.clear && { transparent: true, opacity: 1 - piece.clear, depthWrite: false }) });
          this.rubbish.push(paint);
          if (!piece.id && !piece.lit) shared.set(key, paint);
        }
        const geometry = shapeOf(piece);
        this.rubbish.push(geometry);
        const mesh = new THREE.Mesh(geometry, paint);
        if (piece.off) mesh.position.copy(spot(piece.off));
        // Glass lets the light through, and the ground has nothing below it.
        mesh.castShadow = !piece.clear && !piece.flat;
        mesh.receiveShadow = true;
        group.add(mesh);
        node.paint = paint;
        if (piece.lit) this.lamps.push({ job: piece.lit, paint, level: -1 });
      }
      if (piece.id) this.nodes.set(piece.id, node);
      this.place(node, {});
      (piece.on ? (this.nodes.get(piece.on)?.group ?? to) : to).add(group);
    }
  }

  private place({ group, piece, paint }: Node, move: Move): void {
    group.position.copy(spot(move.at ?? piece.at));
    // Around its own axes: first it leans, then it is turned.
    group.rotation.set(-turn(move.tilt ?? piece.tilt), turn(move.turned ?? piece.turned), -turn(move.roll ?? piece.roll));
    const [x, y, z] = move.grow ?? [1, 1, 1];
    group.scale.set(x, z, y);
    group.visible = !move.hidden;
    if (!paint) return;
    paint.color.set(move.color ?? piece.color);
    paint.emissive.set(move.color ?? piece.color);
    paint.emissiveIntensity = move.glow ?? 0;
  }

  nodeOf(id: string): THREE.Object3D | undefined {
    return this.nodes.get(id)?.group;
  }

  /** Puts the things where they are now. True when one of them has moved. */
  follow(moves: Record<string, Move>): boolean {
    let moved = false;
    for (const [id, move] of Object.entries(moves)) {
      const node = this.nodes.get(id);
      const told = JSON.stringify(move, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
      if (!node || told === node.told) continue;
      node.told = told;
      this.place(node, move);
      moved ||= !node.piece.flat && !node.piece.clear;
    }
    return moved;
  }

  /** The glass of the lamps shines. */
  light(level: (job: string) => number, color: (job: string) => string | undefined): void {
    for (const lamp of this.lamps) {
      const now = level(lamp.job);
      if (now === lamp.level) continue;
      lamp.level = now;
      lamp.paint.emissive.set(color(lamp.job) ?? '#ffe7b8');
      lamp.paint.emissiveIntensity = 1.4 * now;
    }
  }

  dispose(): void {
    for (const r of this.rubbish) r.dispose();
  }
}
