import { itemLights, itemScreens, itemSolids, itemTurning, PCB_THICKNESS, type Item, type Light, type PropValues, type Turning } from '@coff/catalog';
import type { Picture, PinSource, Placed } from '@coff/project';
import * as THREE from 'three';
import { heightAt, itemHeight, makePiece, standing, type Body, type Materials } from './body.ts';

/** In front of the picture on the lid, which is pulled forward itself. */
const ABOVE = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -16 } as const;

interface Screen {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  canvas: HTMLCanvasElement;
  seen?: Picture;
  version: number;
}

/** What only some items have and what changes while the power is on: arms that turn, displays, bars of digits. */
export class Extra {
  readonly group = new THREE.Group();
  readonly key: string;
  private readonly uid: string;
  private readonly pieces: { body: Body; turning: Turning; node: THREE.Group }[];
  private readonly screens: Screen[];
  private readonly bars: { light: Light; mesh: THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial> }[];

  static needed(item: Item, props?: PropValues): boolean {
    return itemTurning(item, props).length > 0 || itemScreens(item, props).length > 0 || itemLights(item, props).some((l) => l.to);
  }

  constructor(key: string, { uid, props }: Placed, item: Item, materials: Materials) {
    this.key = key;
    this.uid = uid;
    this.group.matrixAutoUpdate = false;
    const base = item.pcb ? standing(item) + PCB_THICKNESS : 0;

    this.pieces = itemTurning(item, props).map((turning) => {
      const body = makePiece(turning, base, materials);
      const node = new THREE.Group();
      node.position.set(turning.at[0], 0, turning.at[1]);
      for (const { geometry, material } of body.parts) {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.castShadow = mesh.receiveShadow = true;
        node.add(mesh);
      }
      this.group.add(node);
      return { body, turning, node };
    });

    // The picture lies on the glass, which is a thin body of its own.
    const glass = Math.max(0, ...itemSolids(item, props).flatMap(({ solid }) => (solid.material === 'screen' && solid.body !== 'dome' && solid.body !== 'rod' ? [base + solid.z[1]] : [])));
    this.screens = itemScreens(item, props).map((screen) => {
      const canvas = document.createElement('canvas');
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(...screen.size), new THREE.MeshBasicMaterial({ transparent: true, ...ABOVE }));
      mesh.rotation.set(-Math.PI / 2, 0, (-screen.rot * Math.PI) / 180);
      mesh.position.set(screen.at[0], (glass || itemHeight(item, props)) + 0.03, screen.at[1]);
      mesh.visible = false;
      this.group.add(mesh);
      return { mesh, canvas, version: -1 };
    });

    this.bars = itemLights(item, props).flatMap((light) => {
      if (!light.to) return [];
      const [[ax, ay], [bx, by]] = [light.at, light.to];
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(bx - ax, by - ay) + 1.4 * light.r, 0.06, 2 * light.r), new THREE.MeshBasicMaterial({ color: light.color, ...ABOVE }));
      mesh.position.set((ax + bx) / 2, heightAt(item, props, light.at) + 0.05, (ay + by) / 2);
      mesh.rotation.y = -Math.atan2(by - ay, bx - ax);
      mesh.visible = false;
      this.group.add(mesh);
      return [{ light, mesh }];
    });
  }

  /** True when a piece has turned or moved. */
  show(live: PinSource | null): boolean {
    const turn = live?.turn?.(this.uid) ?? 0;
    const lean = live?.lean?.(this.uid) ?? [0, 0];
    let moved = false;
    for (const { node, turning } of this.pieces) {
      const { at, start, slides, leans = 0 } = turning;
      const by = slides && live?.read(this.uid, `closed:${slides.contact}`)?.on ? slides.by : [lean[0] * leans, lean[1] * leans];
      const [x, z, angle] = [at[0] + by[0]!, at[1] + by[1]!, (-(start + turn) * Math.PI) / 180];
      if (Math.abs(node.position.x - x) + Math.abs(node.position.z - z) + Math.abs(node.rotation.y - angle) < 3e-3) continue;
      node.position.set(x, 0, z);
      node.rotation.y = angle;
      moved = true;
    }
    const picture = live?.screen?.(this.uid);
    for (const s of this.screens) this.paint(s, picture);
    for (const { light, mesh } of this.bars) {
      const state = live?.read(this.uid, light.signal?.slice(light.signal.indexOf(':') + 1) ?? '');
      mesh.visible = !!state?.on;
      if (state?.on) mesh.material.color.set(state.color ?? light.color).multiplyScalar(0.35 + 0.65 * (state.level ?? 1));
    }
    return moved;
  }

  private paint(s: Screen, dots: Picture | undefined): void {
    s.mesh.visible = !!dots;
    if (!dots || (dots === s.seen && dots.version === s.version)) return;
    const { canvas, mesh } = s;
    if (canvas.width !== dots.width || canvas.height !== dots.height || !mesh.material.map) {
      [canvas.width, canvas.height] = [dots.width, dots.height];
      mesh.material.map?.dispose();
      const map = new THREE.CanvasTexture(canvas);
      map.colorSpace = THREE.SRGBColorSpace;
      map.magFilter = THREE.NearestFilter;
      map.anisotropy = 8;
      mesh.material.map = map;
      mesh.material.needsUpdate = true;
    }
    canvas.getContext('2d')!.putImageData(new ImageData(dots.pixels as Uint8ClampedArray<ArrayBuffer>, dots.width, dots.height), 0, 0);
    mesh.material.map!.needsUpdate = true;
    [s.seen, s.version] = [dots, dots.version];
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const { body } of this.pieces) body.dispose();
    for (const { mesh } of this.screens) mesh.material.map?.dispose();
    for (const { mesh } of [...this.screens, ...this.bars]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
}
