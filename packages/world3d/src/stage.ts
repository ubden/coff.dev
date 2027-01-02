import type { Look } from '@coff/canvas';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Materials } from './body.ts';
import { SoftPainter } from './soft/painter.ts';

/** How much is left out for a slow computer: nothing, every other point of a sharp screen, or the shadows too. */
export type Saving = 0 | 1 | 2;

/** The graphics card. Without one the processor draws, if the scene allows that: it is slower, but nothing is missing. */
function painterFor(soft: boolean): THREE.WebGLRenderer | SoftPainter {
  try {
    return new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch (e) {
    if (!soft) throw e;
    return new SoftPainter();
  }
}

/** A room with light, a camera that a hand turns around, and pictures only when something changed. */
export class Stage {
  protected readonly renderer: THREE.WebGLRenderer | SoftPainter;
  protected readonly scene = new THREE.Scene();
  protected readonly camera = new THREE.PerspectiveCamera(32, 1, 1, 4000);
  protected readonly controls: OrbitControls;
  protected readonly sun = new THREE.DirectionalLight('#fff4e4', 2.1);
  protected readonly sky = new THREE.HemisphereLight('#cfe6ef', '#0c1216', 0.5);
  protected readonly materials = new Materials();
  protected readonly end = new AbortController();
  protected readonly host: HTMLElement;
  private frame = 0;
  /** The most points of the screen for one of the page. */
  private sharp = 2;
  /** The picture had a size before. */
  private sized = false;

  /** `soft`: it may also be drawn without a graphics card. */
  constructor(host: HTMLElement, soft = false) {
    this.host = host;
    this.renderer = painterFor(soft);
    const { renderer, scene, camera, sun } = this;
    renderer.toneMapping = THREE.NeutralToneMapping;
    renderer.toneMappingExposure = 0.9;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // The light stands still, so shadows only change together with the things.
    renderer.shadowMap.autoUpdate = false;
    renderer.domElement.style.cssText = 'display:block;touch-action:none;outline:none';
    host.append(renderer.domElement);

    this.lightRoom();
    scene.environmentIntensity = 0.55;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.radius = 5;
    sun.shadow.bias = -0.0006;
    scene.add(sun, sun.target, this.sky);

    camera.position.set(0, 220, 220);
    this.controls = new OrbitControls(camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.addEventListener('change', () => this.invalidate());
  }

  /** To be called at the end of the constructor, when everything that has a size is there. */
  protected open(): void {
    const { signal } = this.end;
    const size = new ResizeObserver(() => this.resize());
    size.observe(this.host);
    signal.addEventListener('abort', () => size.disconnect());
    // After the graphics driver was reset everything that was only drawn once is gone.
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      () => {
        this.lightRoom();
        this.renderer.shadowMap.needsUpdate = true;
        this.invalidate();
      },
      { signal },
    );
    this.watchDensity();
    this.resize();
  }

  /** The page behind the scene is dark or light. */
  setLook(look: Look): void {
    this.sky.groundColor.set(look === 'dark' ? '#0c1216' : '#8b9da5');
    this.invalidate();
  }

  /** The processor draws it, because there is no graphics card. */
  get soft(): boolean {
    return this.renderer instanceof SoftPainter;
  }

  /** What the scene is drawn on. Its picture is there until the end of the task that drew it. */
  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  /** Makes the picture easier for a slow computer. */
  setSaving(saving: Saving): void {
    this.sharp = [2, 1, 0.75][saving]!;
    this.sun.castShadow = saving < 2;
    this.renderer.shadowMap.needsUpdate = true;
    this.resize();
  }

  /** Reflections of a bright room, painted once by the graphics card. */
  private lightRoom(): void {
    if (this.renderer instanceof SoftPainter) return;
    this.scene.environment?.dispose();
    const room = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = room.fromScene(new RoomEnvironment(), 0.04).texture;
    room.dispose();
  }

  destroy(): void {
    this.end.abort();
    cancelAnimationFrame(this.frame);
    this.controls.dispose();
    this.materials.dispose();
    this.scene.environment?.dispose();
    this.renderer.dispose();
    // Frees the memory of the graphics card now and not when the browser gets round to it.
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  /** Lets the shadows cover a circle on the floor. */
  protected shine(middle: THREE.Vector3, radius: number): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.sun.target.position.copy(middle);
    this.sun.position.copy(middle).add(new THREE.Vector3(-0.55, 1.2, -0.35).multiplyScalar(radius * 2.2));
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -radius * 1.25;
    c.right = c.top = radius * 1.25;
    c.near = 1;
    c.far = radius * 6;
    c.updateProjectionMatrix();
  }

  /** The size of a ball that just fits into the picture, for each step of distance. Narrow pictures hold less. */
  private view(): number {
    return Math.sin(Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * Math.min(1, this.camera.aspect)));
  }

  /** Brings a ball into view, seen from this side. */
  protected frameBall(middle: THREE.Vector3, radius: number, from: THREE.Vector3): void {
    this.controls.target.copy(middle);
    this.camera.position.copy(middle).add(from.clone().normalize().multiplyScalar(radius / this.view()));
    this.controls.update();
    this.invalidate();
  }

  zoomBy(factor: number): void {
    const { target } = this.controls;
    this.camera.position.sub(target).divideScalar(factor).add(target);
    this.controls.update();
    this.invalidate();
  }

  /** `fine`: for a picture that is saved. */
  renderNow(fine = false): void {
    if (this.renderer instanceof SoftPainter) this.renderer.render(this.scene, this.camera, fine);
    else this.renderer.render(this.scene, this.camera);
  }

  protected rayAt(clientX: number, clientY: number): THREE.Raycaster {
    const box = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2), this.camera);
    return ray;
  }

  protected clear(group: THREE.Group): void {
    for (const child of [...group.children]) {
      group.remove(child);
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      if (mesh instanceof THREE.InstancedMesh) mesh.dispose();
    }
  }

  /** The window can move to a screen with other pixels while its size stays the same. */
  private watchDensity(): void {
    const { signal } = this.end;
    const changed = () => {
      this.resize();
      this.watchDensity();
    };
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', changed, { signal, once: true });
  }

  protected resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setPixelRatio(Math.min(this.sharp, window.devicePixelRatio || 1));
    this.renderer.setSize(w, h);
    const before = this.view();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // On a phone full screen is high and narrow. The camera steps back, so that what was in the picture stays in it.
    const closer = this.view() / before;
    if (this.sized && closer !== 1 && this.controls.enabled) this.zoomBy(closer);
    this.sized = true;
    this.invalidate();
  }

  protected invalidate(): void {
    this.frame ||= requestAnimationFrame((now) => {
      this.frame = 0;
      if (this.renderer instanceof SoftPainter && now < this.renderer.free) return this.invalidate();
      // With damping the camera keeps moving a little; "change" asks for the next picture. One that sits on a robot is not theirs.
      if (this.controls.enabled) this.controls.update();
      this.renderNow();
    });
  }
}
