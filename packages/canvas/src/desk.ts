import { BLEED, hitBoxes, itemLights, itemScreens, itemTurning, type Item, type Lang, type Light, type Point, type Turning } from '@coff/catalog';
import {
  addCorner,
  bendsOf,
  bent,
  buildNets,
  cablesOf,
  deskBox,
  endsOf,
  GRID,
  gripAt,
  isHeard,
  itemGrips,
  lampState,
  linesOf,
  pinDirection,
  pullCorner,
  pullLine,
  removeCorner,
  snap,
  together,
  toDesk,
  toItem,
  untouched,
  wayOf,
  waysOf,
  waysWhile,
  wayTo,
  wireColor,
  wiresAlong,
  withBends,
  withWire,
  type Bends,
  type Cable,
  type End,
  type Ends,
  type Grip,
  type Items,
  type Nets,
  type PinSource,
  type Placed,
  type Project,
  type Wire,
} from '@coff/project';
import { Application, CanvasSource, Container, getMaxFragmentPrecision, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { Pictures, ScreenPicture } from './raster.ts';
import { along, distanceTo, nearestOn, rounded, WIRE_TONES, wirePoints } from './wire.ts';

/** Units of the scene per millimetre. Pixi rounds curves too coarsely when a circle is only one unit wide. */
const U = 10;
const MIN_ZOOM = 1.1;
const MAX_ZOOM = 60;
/** A dark or a light page under the drawing. */
export type Look = 'dark' | 'light';

const LIVE = 0x2fd86f;
/** Below this current, in amperes, no movement is shown in a wire. */
const FLOWS = 5e-5;
/** Everything that lies directly on the page. */
const TONES = {
  dark: { picked: 0x6fd8ff, hover: 0xbfd0d6, off: 0x9fb0b6, name: 0x91a2a9, known: 0xc3cfd3, on: 0xffffff, value: 0xb9c6cb, back: 0x0f191e, shine: 'add', rim: 0x8df3b5 },
  light: { picked: 0x1296c8, hover: 0x3d5964, off: 0x5d7179, name: 0x50636b, known: 0x2f434b, on: 0x0a5a2a, value: 0x33474f, back: 0xf4f8f9, shine: 'normal', rim: 0x12823d },
} as const;
const EDGE = 0x0a1418;
const PRESSED = 0xffc531;
/** Waves around a buzzer or a speaker. */
const SOUND = 0x5cc8ff;
const FLOW = 0xfff3c4;
const MONO = 'JetBrains Mono, Consolas, monospace';
const SANS = 'Instrument Sans Variable, Segoe UI, sans-serif';

/** A lead of a meter that sits on a pin. */
export interface Probe {
  end: End;
  color: number;
}

export type Target =
  | { type: 'pin'; uid: string; pin: string }
  | { type: 'symbol'; uid: string; id: string }
  | { type: 'item'; uid: string }
  /** Two or more; a single one is an 'item'. */
  | { type: 'items'; uids: string[] }
  | { type: 'wire'; id: string }
  /** What the socket of this board is plugged into. */
  | { type: 'feed'; uid: string };

/** Items a target stands for. */
export const uidsOf = (t: Target | null): string[] => (!t || t.type === 'wire' || t.type === 'feed' ? [] : t.type === 'items' ? t.uids : [t.uid]);

export const itemsTarget = (uids: string[]): Target | null => (uids.length > 1 ? { type: 'items', uids } : uids[0] ? { type: 'item', uid: uids[0] } : null);

export interface DeskEvents {
  /** The user picked something, or nothing. */
  pick(target: Target | null): void;
  /** The user moved or wired something. */
  edit(project: Project): void;
  /** What is under the pointer, for a small tip next to it, and what a hand could do there. */
  hover?(target: Target | null, x: number, y: number, grip?: Grip): void;
  /** The user ended a wire on another wire. */
  join?(from: End, onto: string, at: Point): void;
  /** Wiring from a pin began or ended. */
  wiring?(from: End | null): void;
  /** While there are live values: a hand took hold of a button, a knob or a display. `keep`: it should stay when the hand is gone. `finger`: it is one on a touch screen. */
  hold?(uid: string, grip: Grip, at: Point, keep: boolean, finger?: boolean): Held;
  /** The graphics card let go of the drawing, for example after its driver was reset. A new desk has to take its place. */
  lost?(): void;
}

/** The tint of a part that burnt out. */
const CHARRED = 0x57483c;

/** The part of the desk that is on the screen, in millimetres. */
export type Sight = readonly [x: number, y: number, w: number, h: number];

/** A hand that holds something. Places are in millimetres from the top left corner of the item. */
export interface Held {
  move(at: Point): void;
  up(): void;
}

type Box = readonly [x: number, y: number, w: number, h: number];

const meet = (a: Box, b: Box): boolean => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/** Distance of a pin's name from the edge of the item, in millimetres. */
const NAME_GAP = 3.4;

/** Names beside a board are there once they are large enough to read. Half of them shining through looks like a mistake. */
const namesShown = (zoom: number): boolean => zoom * GRID >= 12.5;

export const sameTarget = (a: Target | null, b: Target | null): boolean => JSON.stringify(a) === JSON.stringify(b);

interface View {
  placed: Placed;
  item: Item;
  sprite: Sprite;
  /** What moves or lights up on top of the picture: arms, displays, the segments of digits. */
  over: Container;
  pieces: { turning: Turning; sprite: Sprite }[];
  /** Places that a hand can hold. */
  grips: Grip[];
  screens: ScreenPicture[];
  /** Lights that are drawn as they are and not only as a shine. */
  marks: Graphics;
  /** Light around pins and lamps. Lies in a layer of its own because it is added to what is below. */
  glow: Container;
  dots: Graphics;
  labels: Container | null;
  step: number;
}

/** The cable of a board, drawn like an item under all others. */
interface Cord extends View {
  cable: Cable;
}

interface WireView {
  wire: Wire;
  points: Point[];
  /** The corners of a wire in straight lines. */
  way: readonly Point[] | undefined;
  graphics: Graphics;
}

type Gesture =
  /** `target`: what a click picks; undefined for buttons that only move the view. */
  | { kind: 'pan'; x: number; y: number; moved: boolean; target: Target | null | undefined }
  | { kind: 'item'; uid: string; start: Point; moved: boolean; origin: Map<string, Point>; target: Target }
  | { kind: 'wire'; from: End; at: Point; moved: boolean; sticky: boolean }
  /** A line of a wire, or the corner behind it, is pulled. */
  | { kind: 'bend'; part: BendPart; start: Point; moved: boolean; bends?: Bends }
  | { kind: 'hand'; uid: string; held: Held }
  /** A frame drawn with Shift; items whose middle lies in it are added to `before`. */
  | { kind: 'frame'; start: Point; before: string[] }
  | { kind: 'pinch'; distance: number; middle: Point };

/** A piece of a wire in straight lines that somebody can pull. */
interface BendPart {
  wire: Wire;
  line: number;
  /** The corner behind this line, not the line itself. */
  corner: boolean;
  /** The wire as it was when somebody took hold of it. */
  bends: Bends;
  points: readonly Point[];
  ends: Ends;
}

/** Lines that somebody pulls stop at the same lines as the wires that find their way themselves. */
const NOTCH = GRID / 2;

/** The desk: shows a project, lets the user move and wire things and says what was picked. */
export class Desk {
  private readonly app = new Application();
  /** A render group: panning and zooming only move it, its contents stay on the graphics card. */
  private readonly world = new Container({ isRenderGroup: true });
  private readonly itemLayer = new Container();
  private readonly dotLayer = new Container();
  private readonly glowLayer = new Container();
  private readonly wireLayer = new Container();
  private readonly labelLayer = new Container();
  private readonly marks = new Graphics();
  /** What of the picked wire can be pulled. */
  private readonly handles = new Graphics();
  private readonly draft = new Graphics();
  private readonly flow = new Graphics();
  private readonly pictures = new Pictures();
  private readonly views = new Map<string, View>();
  private readonly wires = new Map<string, WireView>();
  private readonly cords = new Map<string, Cord>();
  private withCables = false;
  private unplugged = '';
  private readonly pointers = new Map<number, Point>();
  /** What a hand could do under the pointer. */
  private gripped: string | undefined;
  private readonly end = new AbortController();
  private readonly host: HTMLElement;
  private readonly events: DeskEvents;

  private items: Items = new Map();
  private project: Project = { format: 1, name: '', items: [], wires: [] };
  private picked: Target | null = null;
  private hovered: Target | null = null;
  private pointed: End[] = [];
  private flashed: readonly Target[] = [];
  private flashedAt = 0;
  private probes: readonly Probe[] = [];
  private live: PinSource | null = null;
  private stopLive: (() => void) | null = null;
  /** Wires that carry current: dots move along them, so many millimetres in a second. */
  private flowing: { points: Point[]; speed: number }[] = [];
  private flowTimer = 0;
  private saving: 0 | 1 | 2 = 0;
  private lang: Lang = 'tr';
  private tone: (typeof TONES)[Look] = TONES.dark;
  private zoom = 6;
  private center: Point = [0, 0];
  private gesture: Gesture | null = null;
  private frame = 0;
  private sharpen = 0;
  private glide: { from: [Point, number]; to: [Point, number]; start: number } | null = null;
  private glowTexture = Texture.EMPTY;
  private ready = false;
  private destroyed = false;
  private onlyShow = false;
  /** Shows everything again, as long as nobody has moved the view. */
  private fitted: (() => void) | undefined;

  private constructor(host: HTMLElement, events: DeskEvents) {
    this.host = host;
    this.events = events;
  }

  /** `plain`: without the graphics card. Slower, but it cannot be lost. A list, because a single name would let WebGPU step in, which leaves the drawing empty. */
  static async create(host: HTMLElement, events: DeskEvents, plain = false): Promise<Desk> {
    // A computer without a graphics driver can have a WebGL that answers nothing. The library stumbles over that once, and that would cost the first picture.
    try {
      getMaxFragmentPrecision();
    } catch {
      // From now on it takes the lower precision.
    }
    const desk = new Desk(host, events);
    await Promise.all([
      desk.app.init({ backgroundAlpha: 0, antialias: true, autoStart: false, autoDensity: true, resolution: window.devicePixelRatio || 1, preference: plain ? ['canvas'] : ['webgl', 'canvas'], width: host.clientWidth || 1, height: host.clientHeight || 1 }),
      // Names on boards are drawn once, so the letters have to be there before.
      ...['600 16px "Instrument Sans Variable"', '700 16px "Instrument Sans Variable"', '500 16px "JetBrains Mono"'].map((f) => document.fonts.load(f).catch(() => [])),
    ]);
    if (!desk.destroyed) desk.begin();
    return desk;
  }

  private begin(): void {
    const { app, world } = this;
    app.stage.addChild(world);
    world.addChild(this.itemLayer, this.marks, this.wireLayer, this.handles, this.flow, this.glowLayer, this.dotLayer, this.draft, this.labelLayer);
    app.stage.eventMode = 'none';
    this.glowTexture = glowPicture();
    this.host.append(app.canvas);
    app.canvas.style.cssText += ';display:block;touch-action:none;outline:none';
    this.ready = true;

    const { signal } = this.end;
    const c = app.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e), { signal });
    c.addEventListener('pointermove', (e) => this.move(e), { signal });
    c.addEventListener('pointerup', (e) => this.up(e), { signal });
    c.addEventListener('pointercancel', (e) => this.up(e), { signal });
    c.addEventListener('pointerleave', () => this.setHover(null, 0, 0), { signal });
    c.addEventListener('dblclick', (e) => this.twice(e), { signal });
    c.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    c.addEventListener('wheel', (e) => this.wheel(e), { signal, passive: false });
    c.addEventListener('webglcontextlost', () => this.events.lost?.(), { signal });
    if ((app.renderer as { gl?: WebGL2RenderingContext }).gl?.isContextLost()) this.events.lost?.();
    const size = new ResizeObserver(() => this.resize());
    size.observe(this.host);
    signal.addEventListener('abort', () => size.disconnect());
    this.watchDensity();
    this.resize();
    this.sync();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.end.abort();
    this.stopLive?.();
    cancelAnimationFrame(this.frame);
    clearTimeout(this.sharpen);
    clearTimeout(this.flowTimer);
    if (!this.ready) return;
    this.pictures.destroy();
    this.app.destroy(true, { children: true });
  }

  // What to show

  private get nets(): Nets {
    return buildNets(this.project, this.items);
  }

  /** `cables`: also what the boards have their power from. `pulled`: boards whose plug is out, with commas between them. */
  show(project: Project, items: Items, cables = false, pulled = ''): void {
    if (project === this.project && items === this.items && cables === this.withCables && pulled === this.unplugged) return;
    this.project = project;
    this.items = items;
    this.withCables = cables;
    this.unplugged = pulled;
    this.sync();
  }

  setLang(lang: Lang): void {
    this.lang = lang;
  }

  setLook(look: Look): void {
    if (TONES[look] === this.tone) return;
    this.tone = TONES[look];
    this.drawLive();
    this.drawMarks();
  }

  /** Looking only: nothing can be moved or wired. */
  setLocked(locked: boolean): void {
    this.onlyShow = locked;
  }

  pick(target: Target | null): void {
    if (sameTarget(target, this.picked)) return;
    this.picked = target;
    this.syncLabels();
    this.drawMarks();
  }

  /** Draws attention to pins, for example those named in a warning or a wiring step. */
  point(pins: End[]): void {
    this.pointed = pins;
    this.drawMarks();
  }

  /** Circles around things for a moment, so that the eye finds them. A quiet mark stays until it gets an empty list. */
  flash(targets: readonly Target[]): void {
    if (targets === this.flashed) return;
    this.flashed = targets;
    this.flashedAt = performance.now();
    const boxes = targets.flatMap((t) => this.boxesOf(t));
    if (boxes.length) {
      const [x0, y0] = [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1]))];
      const [x1, y1] = [Math.max(...boxes.map((b) => b[0] + b[2])), Math.max(...boxes.map((b) => b[1] + b[3]))];
      const [w, h] = [this.host.clientWidth / this.zoom / 2, this.host.clientHeight / this.zoom / 2];
      const [cx, cy] = this.center;
      if (x0 < cx - w || y0 < cy - h || x1 > cx + w || y1 > cy + h) {
        this.fitted = undefined;
        this.fly([(x0 + x1) / 2, (y0 + y1) / 2], Math.min(this.zoom, (w * 2 * this.zoom) / (x1 - x0 + 30), (h * 2 * this.zoom) / (y1 - y0 + 30)));
      }
    }
    this.drawMarks();
  }

  /** Where something is on the desk. */
  private boxesOf(t: Target): Box[] {
    if (t.type === 'pin') {
      const at = this.spot([t.uid, t.pin]);
      return at ? [[at[0] - 1.3, at[1] - 1.3, 2.6, 2.6]] : [];
    }
    if (t.type === 'wire') return [];
    if (t.type === 'feed') return this.cords.has(t.uid) ? [this.cords.get(t.uid)!.cable.source] : [];
    return uidsOf(t).flatMap((uid) => {
      const view = this.views.get(uid);
      if (!view) return [];
      const hit = t.type === 'symbol' ? hitBoxes(view.item, view.placed.props).find((b) => b.id === t.id)?.box : undefined;
      if (!hit) return [deskBox(view.placed, view.item)];
      const corners = ([[hit[0], hit[1]], [hit[0] + hit[2], hit[1] + hit[3]]] as Point[]).map((c) => toDesk(view.placed, view.item, c));
      const [xs, ys] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
      return [[Math.min(...xs), Math.min(...ys), Math.abs(xs[1]! - xs[0]!), Math.abs(ys[1]! - ys[0]!)]];
    });
  }

  /** Shows the leads of a meter on their pins. */
  probe(probes: readonly Probe[]): void {
    this.probes = probes;
    this.drawMarks();
  }

  setLive(source: PinSource | null): void {
    if (!source) this.letGo();
    this.stopLive?.();
    this.live = source;
    this.stopLive = source?.subscribe(() => this.drawLive()) ?? null;
    this.syncLabels();
    this.drawLive();
  }

  /** Starts a wire at a pin; the next pin that is clicked ends it. */
  startWire(from: End): void {
    const at = this.spot(from);
    if (!at || this.onlyShow) return;
    this.gesture = { kind: 'wire', from, at, moved: true, sticky: true };
    this.events.wiring?.(from);
    this.host.style.cursor = 'crosshair';
  }

  cancel(): boolean {
    if (this.gesture?.kind === 'frame') {
      this.gesture = null;
      this.draft.clear();
      this.invalidate();
      return true;
    }
    // A line that is being pulled goes back to where it was.
    if (this.gesture?.kind === 'bend') {
      this.gesture = null;
      this.host.style.cursor = '';
      this.sync();
      return true;
    }
    if (this.gesture?.kind !== 'wire') return false;
    this.stopWire();
    return true;
  }

  /** Ends the wire at a pin that was picked elsewhere, for example in a list. */
  finishWire(to: End): boolean {
    if (this.gesture?.kind !== 'wire') return false;
    const { from } = this.gesture;
    this.stopWire();
    this.connect(from, to);
    return true;
  }

  // View

  toWorld(clientX: number, clientY: number): Point {
    const box = this.app.canvas.getBoundingClientRect();
    return [this.center[0] + (clientX - box.left - box.width / 2) / this.zoom, this.center[1] + (clientY - box.top - box.height / 2) / this.zoom];
  }

  get middle(): Point {
    return this.center;
  }

  /** Called with every picture that shows another part of the desk, and once at the start. */
  watchView(changed: ((view: Sight) => void) | null): void {
    this.viewer = changed;
    this.shown = '';
    this.tellView();
  }
  private viewer: ((view: Sight) => void) | null = null;
  private shown = '';
  private tellView(): void {
    if (this.destroyed || !this.viewer) return;
    const { width, height } = this.app.screen;
    const [w, h] = [width / this.zoom, height / this.zoom];
    const view: Sight = [this.center[0] - w / 2, this.center[1] - h / 2, w, h];
    if (this.shown === view.join()) return;
    this.shown = view.join();
    this.viewer(view);
  }

  /** Brings a place of the desk to the middle. */
  lookAt(place: Point): void {
    this.fitted = undefined;
    this.glide = null;
    this.center = place;
    this.changedView();
  }

  zoomBy(factor: number): void {
    this.fitted = undefined;
    this.fly(this.center, this.zoom * factor);
  }

  /** Brings everything, or one item, into view. `top`: pixels at the upper edge where buttons lie over the drawing. */
  fit(uid?: string, calm = false, top = 0): void {
    this.fitted = () => this.fit(uid, true, top);
    const boxes = this.project.items.flatMap((p) => {
      const item = this.items.get(p.item);
      return item && (!uid || p.uid === uid) ? [deskBox(p, item)] : [];
    });
    // The cable can hang lower than the thing it comes from.
    if (!uid) for (const { cable } of this.cords.values()) boxes.push([...cable.source], ...cable.points.map(([x, y]): [number, number, number, number] => [x - 1.5, y - 1.5, 3, 3]));
    if (!boxes.length) return this.fly([0, 0], 6, calm);
    const x0 = Math.min(...boxes.map((b) => b[0]));
    const y0 = Math.min(...boxes.map((b) => b[1]));
    const x1 = Math.max(...boxes.map((b) => b[0] + b[2]));
    const y1 = Math.max(...boxes.map((b) => b[1] + b[3]));
    const { clientWidth: w, clientHeight: h } = this.host;
    // Room for the names beside a board.
    const zoom = Math.min(w / (x1 - x0 + 46), (h - top) / (y1 - y0 + 14), 16);
    this.fly([(x0 + x1) / 2, (y0 + y1 - top / zoom) / 2], zoom, calm);
  }

  private fly(center: Point, zoom: number, calm = false): void {
    const to = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
    if (calm || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.glide = null;
      this.center = center;
      this.zoom = to;
    } else this.glide = { from: [this.center, this.zoom], to: [center, to], start: performance.now() };
    this.changedView();
  }

  private changedView(): void {
    clearTimeout(this.sharpen);
    this.sharpen = window.setTimeout(() => this.refine(), 90);
    this.invalidate();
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

  /** Points of the drawing for one of the page. */
  private density(): number {
    const sharp = window.devicePixelRatio || 1;
    return [sharp, Math.min(1, 0.75 * sharp), Math.min(0.75, 0.6 * sharp)][this.saving]!;
  }

  /** For a slow computer: 1 has fewer points, and 2 also leaves out the dots that move along the wires. */
  setSaving(saving: 0 | 1 | 2): void {
    if (saving === this.saving) return;
    this.saving = saving;
    this.resize();
    this.drawFlow();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.app.renderer.resize(w, h, this.density());
    if (this.onlyShow) this.fitted?.();
    this.changedView();
  }

  /** Draws one picture soon. Nothing runs while nothing changes. */
  private invalidate(): void {
    if (this.frame || !this.ready || this.destroyed) return;
    this.frame = requestAnimationFrame((now) => {
      this.frame = 0;
      if (this.glide) {
        const t = Math.min(1, (now - this.glide.start) / 260);
        const e = 1 - (1 - t) ** 3;
        const { from, to } = this.glide;
        this.center = [from[0][0] + (to[0][0] - from[0][0]) * e, from[0][1] + (to[0][1] - from[0][1]) * e];
        this.zoom = from[1] * (to[1] / from[1]) ** e;
        if (t >= 1) this.glide = null;
        this.changedView();
      }
      const { width, height } = this.app.screen;
      this.world.scale.set(this.zoom / U);
      this.world.position.set(width / 2 - this.center[0] * this.zoom, height / 2 - this.center[1] * this.zoom);
      this.labelLayer.visible = namesShown(this.zoom);
      this.app.render();
      this.tellView();
    });
  }

  /** Renders now, for measuring. */
  renderNow(): void {
    this.app.render();
  }

  // Building the scene

  private sync(): void {
    if (!this.ready) return;
    const uids = new Set(this.project.items.map((i) => i.uid));
    // What is being dragged stays under the pointer, whatever else changes meanwhile.
    let held: ReadonlyMap<string, Point> | undefined;
    if (this.gesture?.kind === 'item') {
      if ([...this.gesture.origin.keys()].some((uid) => !uids.has(uid))) this.gesture = null;
      else if (this.gesture.moved) held = this.gesture.origin;
    }
    const present = new Set<string>();
    const moved = new Set<string>();
    this.project.items.forEach((placed) => {
      const item = this.items.get(placed.item);
      if (!item) return;
      present.add(placed.uid);
      let view = this.views.get(placed.uid);
      if (!view) {
        this.views.set(placed.uid, (view = this.newView(placed, item)));
      } else if ((view.placed === placed || held?.has(placed.uid)) && view.item === item) return;
      moved.add(placed.uid);
      const redraw = view.item !== item || view.placed.props !== placed.props;
      if (redraw || view.placed.rot !== placed.rot) this.dropLabels(view);
      view.item = item;
      view.placed = placed;
      if (redraw || !view.step) {
        this.furnish(view);
        this.setPicture(view, view.step || this.pictures.step(item, 8));
      }
      this.seat(view);
    });
    // Later items lie on top of earlier ones, breadboards below everything.
    this.itemLayer.sortableChildren = true;
    this.project.items.forEach((placed, i) => {
      const view = this.views.get(placed.uid);
      const z = view?.item.category === 'breadboard' ? i - 10_000 : i;
      if (view && view.sprite.zIndex !== z) view.over.zIndex = (view.sprite.zIndex = z) + 0.5;
    });
    for (const [uid, view] of this.views) {
      if (present.has(uid)) continue;
      dropView(view);
      this.views.delete(uid);
    }
    this.syncCords();
    if (this.gesture?.kind === 'wire' && !this.views.has(this.gesture.from[0])) this.stopWire();
    if (this.gesture?.kind === 'hand' && !this.views.has(this.gesture.uid)) this.letGo();
    this.syncWires(moved);
    this.syncLabels();
    this.drawMarks();
    // What moved takes its lights along and may cover other holes than before; the source says when values change.
    if (this.live) for (const [uid, view] of this.views) if (view.item.category === 'breadboard') moved.add(uid);
    this.drawLive(moved);
    this.changedView();
  }

  private newView(placed: Placed, item: Item): View {
    const view: View = { placed, item, sprite: new Sprite(), over: new Container(), pieces: [], grips: [], screens: [], marks: new Graphics(), glow: new Container(), dots: new Graphics(), labels: null, step: 0 };
    this.itemLayer.addChild(view.sprite, view.over);
    view.over.addChild(view.marks);
    this.glowLayer.addChild(view.glow);
    this.dotLayer.addChild(view.dots);
    return view;
  }

  /** Lays the cables of the boards. While a board is dragged its cable comes along; it finds a new place afterwards. */
  private syncCords(): void {
    if (this.gesture?.kind === 'item' && this.gesture.moved) return;
    const cables = this.withCables ? cablesOf(this.project, this.items, undefined, this.unplugged) : [];
    for (const [board, cord] of this.cords) {
      if (cables.some((c) => c.board === board)) continue;
      dropView(cord);
      this.cords.delete(board);
    }
    for (const cable of cables) {
      let cord = this.cords.get(cable.board);
      if (cord?.cable === cable && cord.placed === cable.placed) continue;
      if (!cord) this.cords.set(cable.board, (cord = Object.assign(this.newView(cable.placed, cable.item), { cable })));
      const redraw = !cord.step || cord.item.id !== cable.item.id;
      Object.assign(cord, { cable, placed: cable.placed, item: cable.item });
      cord.sprite.zIndex = -5000;
      cord.over.zIndex = -4999.5;
      if (redraw) this.setPicture(cord, cord.step || this.pictures.step(cable.item, 8));
      this.seat(cord);
    }
  }

  /** Makes room for the pieces that turn and for the displays of an item. */
  private furnish(view: View): void {
    const { item, placed, over } = view;
    for (const s of view.screens) s.destroy();
    for (const p of view.pieces) p.sprite.destroy();
    const at = ([x, y]: readonly [number, number]): Point => [(x - item.size[0] / 2) * U, (y - item.size[1] / 2) * U];
    view.screens = itemScreens(item, placed.props).map((screen) => {
      const picture = new ScreenPicture(screen.size, U);
      picture.sprite.position.set(...at(screen.at));
      picture.sprite.angle = screen.rot;
      over.addChild(picture.sprite);
      return picture;
    });
    view.grips = itemGrips(item, placed.props);
    view.pieces = itemTurning(item, placed.props).map((turning) => {
      const sprite = new Sprite();
      sprite.anchor.set(0.5);
      sprite.position.set(...at(turning.at));
      over.addChild(sprite);
      return { turning, sprite };
    });
  }

  private setPicture(view: View, step: number): void {
    view.pieces.forEach(({ turning, sprite }, i) => {
      sprite.texture = this.pictures.piece(view.item, view.placed.props, i, turning, step);
      sprite.scale.set(U / step);
      sprite.angle = turning.start + (this.live?.turn?.(view.placed.uid) ?? 0);
    });
    view.step = step;
    view.sprite.texture = this.pictures.get(view.item, view.placed.props, step);
    view.sprite.scale.set(U / step);
    view.sprite.pivot.set((view.item.size[0] / 2 + BLEED) * step, (view.item.size[1] / 2 + BLEED) * step);
  }

  private seat(view: View): void {
    const { placed, item } = view;
    const x = (placed.at[0] + item.size[0] / 2) * U;
    const y = (placed.at[1] + item.size[1] / 2) * U;
    for (const node of [view.sprite, view.over, view.glow, view.dots, view.labels]) {
      if (!node) continue;
      node.position.set(x, y);
      node.angle = placed.rot;
    }
  }

  /** Replaces blurred pictures by sharper ones, a few per frame so that nothing stutters. */
  private refine(): void {
    if (this.destroyed || this.glide) return;
    const need = this.zoom * (window.devicePixelRatio || 1);
    const started = performance.now();
    let left = false;
    for (const view of [...this.views.values(), ...this.cords.values()]) {
      if (!this.onScreen(view)) continue;
      const step = this.pictures.step(view.item, need);
      if (step === view.step) continue;
      if (performance.now() - started > 7) {
        left = true;
        break;
      }
      this.setPicture(view, step);
    }
    this.pictures.trim(new Set([...this.views.values(), ...this.cords.values()].flatMap((v) => [v.sprite.texture, ...v.pieces.map((p) => p.sprite.texture)])));
    this.syncLabels();
    if (left) this.sharpen = window.setTimeout(() => this.refine(), 16);
  }

  private spot([uid, pin]: End): Point | undefined {
    const view = this.views.get(uid);
    const p = view?.item.pins.find((x) => x.id === pin);
    return view && p && toDesk(view.placed, view.item, p.at);
  }

  private direction([uid, pin]: End): number | undefined {
    const view = this.views.get(uid);
    const p = view?.item.pins.find((x) => x.id === pin);
    return view && p && pinDirection(view.placed, p);
  }

  /** `moved`: only wires at these items have to be drawn again. `by`: they are on their way, and so far from where the project has them. */
  private syncWires(moved: ReadonlySet<string>, by?: Point): void {
    const present = new Set<string>();
    const now: Project = by ? { ...this.project, items: this.project.items.map((p) => this.views.get(p.uid)?.placed ?? p), wires: wiresAlong(this.project.wires, moved, by) } : this.project;
    const ways = by ? waysWhile(this.project, now, this.items, moved) : waysOf(this.project, this.items);
    for (const wire of this.project.wires) {
      const known = this.wires.get(wire.id);
      const way = ways.get(wire.id);
      if (known?.wire === wire && known.way === way && (way || (!moved.has(wire.from[0]) && !moved.has(wire.to[0]) && this.views.has(wire.from[0]) && this.views.has(wire.to[0])))) {
        present.add(wire.id);
        continue;
      }
      const [a, b] = [this.spot(wire.from), this.spot(wire.to)];
      if (!a || !b) continue;
      present.add(wire.id);
      const points = way ? rounded(way) : wirePoints(a, b, this.direction(wire.from), this.direction(wire.to));
      let view = known;
      if (!view) {
        view = { wire, points, way, graphics: new Graphics() };
        this.wires.set(wire.id, view);
        this.wireLayer.addChild(view.graphics);
      }
      Object.assign(view, { wire, points, way });
      drawWire(view.graphics, points, WIRE_TONES[wire.color] ?? WIRE_TONES.green!);
    }
    for (const [id, view] of this.wires) {
      if (present.has(id)) continue;
      view.graphics.destroy();
      this.wires.delete(id);
    }
  }

  // Names beside the board

  private wantsLabels(view: View): boolean {
    // Names are only made where somebody can read them.
    if (!namesShown(this.zoom) || !this.onScreen(view)) return false;
    if (!view.item.pins.some((p) => p.side)) return false;
    const uid = this.picked && 'uid' in this.picked ? this.picked.uid : undefined;
    return view.item.kind === 'board' || uid === view.placed.uid;
  }

  private dropLabels(view: View): void {
    view.labels?.destroy({ children: true });
    view.labels = null;
  }

  private syncLabels(): void {
    if (!this.ready) return;
    const made = new Set<string>();
    for (const view of this.views.values()) {
      const want = this.wantsLabels(view);
      if (!want) this.dropLabels(view);
      else if (!view.labels) {
        view.labels = this.makeLabels(view);
        made.add(view.placed.uid);
        this.labelLayer.addChild(view.labels);
        this.seat(view);
      }
    }
    this.drawLive(made);
    this.arrangeLabels();
    this.sharpenLabels();
    this.invalidate();
  }

  /** Hides names that would lie on another item or on the names of another board. With live values they stay, on a dark strip. */
  private arrangeLabels(): void {
    const views = [...this.views.values()];
    const uid = this.picked && 'uid' in this.picked ? this.picked.uid : undefined;
    const taken: Box[] = [];
    for (const view of views.filter((v) => v.labels).sort((a, b) => Number(b.placed.uid === uid) - Number(a.placed.uid === uid))) {
      const { placed, item } = view;
      const [w, h] = item.size;
      const reach: Box = [placed.at[0] + w / 2 - w - h - 40, placed.at[1] + h / 2 - w - h - 40, 2 * (w + h + 40), 2 * (w + h + 40)];
      const near = views.filter((v) => v !== view).map((v) => deskBox(v.placed, v.item)).filter((b) => meet(b, reach));
      const fresh: Box[] = [];
      const sides = new Map<string, { row: Container; box: Box; long: number; dir: number }[]>();
      for (const row of view.labels!.children) {
        const pin = item.pins.find((p) => p.id === row.label)!;
        const name = row.getChildByLabel('name') as Text;
        const value = row.getChildByLabel('value') as Text;
        const dir = pin.side === 'left' || pin.side === 'top' ? -1 : 1;
        const turned = pin.side === 'top' || pin.side === 'bottom';
        const long = 2 + (name.width + (value.text ? 0.7 * U + value.width : 0)) / U;
        const from = (turned ? h : w) / 2 + NAME_GAP - 0.6;
        const at = (u: number, v: number): Point => toDesk(placed, item, turned ? [pin.at[0] + v, h / 2 + dir * u] : [w / 2 + dir * u, pin.at[1] + v]);
        const side = sides.get(pin.side!) ?? [];
        side.push({ row, box: boxOf(at(from, -0.95), at(from + long, 0.95)), long, dir });
        sides.set(pin.side!, side);
      }
      // A side shows all its names or none; a few of them would look like a mistake.
      for (const side of sides.values()) {
        const covered = side.some(({ box }) => near.some((n) => meet(n, box)));
        const shown = (!covered || !!this.live) && !side.some(({ box }) => taken.some((t) => meet(t, box)));
        for (const { row, box, long, dir } of side) {
          const back = row.getChildByLabel('back') as Graphics;
          row.visible = shown;
          back.clear();
          if (shown) fresh.push(box);
          if (shown && covered) back.roundRect((dir < 0 ? 0.6 - long : -0.6) * U, -0.95 * U, long * U, 1.9 * U, 0.5 * U).fill({ color: this.tone.back, alpha: 0.88 });
        }
      }
      taken.push(...fresh);
    }
  }

  private onScreen(view: View): boolean {
    const { width, height } = this.app.screen;
    const [x, y, w, h] = deskBox(view.placed, view.item);
    const [dx, dy] = [width / 2 / this.zoom, height / 2 / this.zoom];
    return x < this.center[0] + dx && y < this.center[1] + dy && x + w > this.center[0] - dx && y + h > this.center[1] - dy;
  }

  private makeLabels(view: View): Container {
    const box = new Container();
    const { item, placed } = view;
    const [w, h] = item.size;
    for (const pin of item.pins) {
      if (!pin.side) continue;
      const row = new Container();
      row.label = pin.id;
      const [x, y] = [(pin.at[0] - w / 2) * U, (pin.at[1] - h / 2) * U];
      const gap = NAME_GAP * U;
      const turned = pin.side === 'top' || pin.side === 'bottom';
      if (pin.side === 'left') row.position.set(-w / 2 * U - gap, y);
      if (pin.side === 'right') row.position.set(w / 2 * U + gap, y);
      if (pin.side === 'top') row.position.set(x, -h / 2 * U - gap);
      if (pin.side === 'bottom') row.position.set(x, h / 2 * U + gap);
      const back = new Graphics();
      back.label = 'back';
      const dot = new Graphics();
      dot.label = 'dot';
      dot.visible = false;
      const name = new Text({ text: pin.id, style: { fontFamily: MONO, fontSize: 14, fontWeight: '500', fill: this.tone.name } });
      name.label = 'name';
      const value = new Text({ text: '', style: { fontFamily: SANS, fontSize: 14, fontWeight: '500', fill: this.tone.value } });
      value.label = 'value';
      // Names grow away from the board. On a turned board some would stand on their head.
      const dir = pin.side === 'left' || pin.side === 'top' ? -1 : 1;
      const flipped = placed.rot === (turned ? 90 : 180);
      if (turned) row.angle = 90;
      for (const t of [name, value]) {
        t.scale.set((1.42 * U) / 14);
        t.anchor.set(dir < 0 !== flipped ? 1 : 0, 0.5);
        if (flipped) t.angle = 180;
      }
      name.x = dir * 0.95 * U;
      value.x = dir * (0.95 * U + name.width + 0.7 * U);
      row.addChild(back, dot, name, value);
      box.addChild(row);
    }
    return box;
  }

  private sharpenLabels(): void {
    const need = Math.min(8, Math.max(1, Math.ceil(((this.zoom * 1.42) / 14) * (window.devicePixelRatio || 1) * 2) / 2));
    for (const view of this.views.values())
      for (const row of view.labels?.children ?? [])
        for (const t of row.children) if (t instanceof Text && t.resolution !== need) t.resolution = need;
  }

  // Live values

  /** `only`: leave the other items as they are. */
  private drawLive(only?: ReadonlySet<string>): void {
    if (!this.ready || only?.size === 0) return;
    const number = new Intl.NumberFormat(this.lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 0, useGrouping: false });
    for (const view of [...this.views.values(), ...this.cords.values()]) {
      const { placed, item, glow, dots, marks } = view;
      if (only && !only.has(placed.uid) && this.views.has(placed.uid)) continue;
      const middle: Point = [item.size[0] / 2, item.size[1] / 2];
      const at = (p: Point): Point => [(p[0] - middle[0]) * U, (p[1] - middle[1]) * U];
      dots.clear();
      marks.clear();
      if (view.pieces.length) this.movePieces(view, at);
      view.sprite.tint = this.live?.burnt?.(placed.uid) ? CHARRED : 0xffffff;
      const picture = this.live?.screen?.(placed.uid);
      for (const s of view.screens) s.show(picture);
      // Displays have many lights that go on and off all the time, so their pictures are used again.
      let shines = 0;
      if (this.live) {
        const shine = (p: Point, r: number, color: number, alpha: number, to?: Point) => {
          let s = glow.children[shines++] as Sprite | undefined;
          if (!s) {
            s = new Sprite(this.glowTexture);
            s.anchor.set(0.5);
            glow.addChild(s);
          }
          const [a, b] = [at(p), at(to ?? p)];
          const far = Math.hypot(b[0] - a[0], b[1] - a[1]);
          s.visible = true;
          s.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
          s.width = r * 2 * U + far;
          s.height = r * 2 * U;
          s.rotation = far ? Math.atan2(b[1] - a[1], b[0] - a[0]) : 0;
          s.tint = color;
          s.alpha = alpha;
          s.blendMode = this.tone.shine;
        };
        // Holes under a board or a module cannot be seen.
        const above = this.above(view);
        for (const pin of item.pins) {
          if (!this.live.read(placed.uid, pin.id)?.on || pin.kind === 'rail' || pin.kind === 'supply') continue;
          if (above.length) {
            const [x, y] = toDesk(placed, item, pin.at);
            if (above.some((b) => meet(b, [x, y, 0, 0]))) continue;
          }
          shine(pin.at, 2.7, LIVE, 0.55);
          dots.circle(...at(pin.at), 0.94 * U).fill(LIVE).stroke({ width: 0.1 * U, color: this.tone.rim, alpha: 0.8 });
        }
        for (const light of itemLights(item, placed.props)) {
          const state = lampState(item, light.signal, (name) => this.live!.read(placed.uid, name));
          if (!state) continue;
          const level = state.level ?? 1;
          const color = state.color ?? Number.parseInt(light.color.slice(1), 16);
          this.lightUp(light, color, level, at, marks, shine);
        }
        // Buttons that are pressed. What moves shows itself how it stands.
        for (const grip of view.grips) if ((grip.does === 'press' || grip.does === 'touch') && this.live.read(placed.uid, `closed:${grip.pin ?? grip.contact}`)?.on) shine(grip.at, Math.max(2, Math.min(...grip.size) * 0.7), PRESSED, 0.6);
        const sound = isHeard(item) ? this.live.read(placed.uid, 'sound') : undefined;
        if (sound?.on) {
          const [r, t] = [Math.min(...item.size) / 2, performance.now() / 600];
          for (let i = 0; i < 3; i++) {
            const far = (i + (t % 1)) / 3;
            marks.circle(...at(middle), r * (0.5 + 0.9 * far) * U).stroke({ width: 0.3 * U, color: SOUND, alpha: (1 - far) * (0.35 + 0.65 * (sound.level ?? 1)) });
          }
        }
        if (!view.grips.length && this.live.read(placed.uid, 'closed')?.on) shine(middle, Math.max(3, Math.min(...item.size) * 0.7), PRESSED, 0.6);
      }
      for (let i = shines; i < glow.children.length; i++) glow.children[i]!.visible = false;
      for (const row of view.labels?.children ?? []) {
        const state = this.live?.read(placed.uid, row.label);
        const dot = row.getChildByLabel('dot') as Graphics;
        const name = row.getChildByLabel('name') as Text;
        const value = row.getChildByLabel('value') as Text;
        const known = state?.on !== undefined;
        dot.visible = known;
        if (known) {
          dot.clear();
          if (state.on) dot.circle(0, 0, 0.4 * U).fill(LIVE);
          else dot.circle(0, 0, 0.34 * U).stroke({ width: 0.12 * U, color: this.tone.off });
        }
        const text = state?.volts === undefined ? '' : `${number.format(state.volts * 1000)} mV`;
        if (value.text !== text) value.text = text;
        const color = state?.on ? this.tone.on : known || text ? this.tone.known : this.tone.name;
        if (name.style.fill !== color) name.style.fill = color;
        if (value.style.fill !== this.tone.value) value.style.fill = this.tone.value;
      }
    }
    this.arrangeLabels();
    this.flowing = [...this.wires.values()].flatMap(({ wire, points }) => {
      const amps = this.live?.wire?.(wire.id) ?? 0;
      return Math.abs(amps) < FLOWS ? [] : [{ points: amps > 0 ? points : [...points].reverse(), speed: 5 + 7 * Math.log10(1 + Math.abs(amps) * 1000) }];
    });
    for (const { cable, placed } of this.cords.values()) {
      const amps = this.live?.wire?.(placed.uid) ?? 0;
      const [dx, dy] = [placed.at[0] - cable.placed.at[0], placed.at[1] - cable.placed.at[1]];
      if (amps > FLOWS) this.flowing.push({ points: cable.points.map(([x, y]) => [x + dx, y + dy]), speed: 5 + 7 * Math.log10(1 + amps * 1000) });
    }
    this.drawFlow();
    this.invalidate();
  }

  /** Turns and moves what turns and moves: arms, knobs, levers, sticks. */
  private movePieces({ pieces, placed: { uid } }: View, at: (p: Point) => Point): void {
    const turn = this.live?.turn?.(uid) ?? 0;
    const lean = this.live?.lean?.(uid) ?? [0, 0];
    for (const { turning, sprite } of pieces) {
      sprite.angle = turning.start + turn;
      const { slides, leans = 0 } = turning;
      if (!slides && !leans) continue;
      const by = slides && this.live?.read(uid, `closed:${slides.contact}`)?.on ? slides.by : [lean[0] * leans, lean[1] * leans];
      sprite.position.set(...at([turning.at[0] + by[0]!, turning.at[1] + by[1]!]));
    }
  }

  /** A lamp shines around itself. The bar of a digit is seen as a bar first. */
  private lightUp(light: Light, color: number, level: number, at: (p: Point) => Point, marks: Graphics, shine: (p: Point, r: number, color: number, alpha: number, to?: Point) => void): void {
    if (!light.to) {
      // First its own colour, or a light on a white body would only look pale.
      const [x, y] = at(light.at);
      if (light.square) marks.rect(x - light.r * U, y - light.r * U, 2 * light.r * U, 2 * light.r * U);
      else marks.circle(x, y, light.r * U);
      marks.fill({ color, alpha: 0.2 + 0.6 * level });
      shine(light.at, light.r * 3.6 * (0.6 + 0.4 * level), color, 0.85 * (0.25 + 0.75 * level));
      return shine(light.at, light.r * 1.1, 0xffffff, 0.5 * level);
    }
    const alpha = 0.5 + 0.5 * level;
    // White plastic with a weak light in it would only look pale among the white bars that are dark. Its middle turns white only when it is strong.
    marks.moveTo(...at(light.at)).lineTo(...at(light.to)).stroke({ width: 2 * light.r * U, color: 0x000000, alpha: 0.5 * (1 - level), cap: 'round' });
    marks.moveTo(...at(light.at)).lineTo(...at(light.to)).stroke({ width: 2 * light.r * U, color, alpha, cap: 'round' });
    marks.moveTo(...at(light.at)).lineTo(...at(light.to)).stroke({ width: 0.8 * light.r * U, color: 0xffffff, alpha: 0.35 * level, cap: 'round' });
    shine(light.at, light.r * 3, color, 0.5 * alpha, light.to);
  }

  /** Dots that move from plus to minus. The timer only runs while there is current, and rests in a hidden window. */
  private drawFlow(): void {
    clearTimeout(this.flowTimer);
    this.flow.clear();
    if (!this.flowing.length || this.saving === 2 || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (!document.hidden) {
      const now = performance.now() / 1000;
      const [r, gap] = [Math.max(0.3, Math.min(0.55, 2.6 / this.zoom)), 6];
      for (const { points, speed } of this.flowing) for (const [x, y] of along(points, gap, (now * speed) % gap)) this.flow.circle(x * U, y * U, r * U);
      this.flow.fill(FLOW).stroke({ width: 0.12 * U, color: EDGE, alpha: 0.7 });
      this.invalidate();
    }
    this.flowTimer = window.setTimeout(() => this.drawFlow(), document.hidden ? 500 : this.saving ? 100 : 33);
  }

  /** Boards and modules that lie on an item. Small parts leave enough of the holes to see. */
  private above(view: View): Box[] {
    const box = deskBox(view.placed, view.item);
    const boxes: Box[] = [];
    for (const v of this.views.values()) if (v.sprite.zIndex > view.sprite.zIndex && Math.min(...v.item.size) >= 10) boxes.push(deskBox(v.placed, v.item));
    return boxes.filter((b) => meet(b, box));
  }

  // Marks: what is picked, hovered or pointed at

  private drawMarks(): void {
    if (!this.ready) return;
    const g = this.marks.clear();
    // Every mark has a dark edge, so that it can be seen on a white breadboard as well as on a dark board.
    const stroke = (shape: () => Graphics, width: number, color: number, alpha: number) => {
      shape().stroke({ width: (width + 0.22) * U, color: EDGE, alpha: alpha * 0.55 });
      shape().stroke({ width: width * U, color, alpha });
    };
    const ring = (end: End, color: number, r = 1.32, alpha = 1) => {
      const at = this.spot(end);
      if (at) stroke(() => g.circle(at[0] * U, at[1] * U, r * U), 0.24, color, alpha);
    };
    const frame = (uid: string, box: readonly [number, number, number, number], color: number, alpha: number, width: number) => {
      const view = this.views.get(uid);
      if (!view) return;
      const [x, y, w, h] = box;
      const corners = ([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as Point[]).map((c) => toDesk(view.placed, view.item, c));
      const xs = corners.map((c) => c[0]);
      const ys = corners.map((c) => c[1]);
      stroke(() => g.roundRect(Math.min(...xs) * U, Math.min(...ys) * U, (Math.max(...xs) - Math.min(...xs)) * U, (Math.max(...ys) - Math.min(...ys)) * U, 0.7 * U), width, color, alpha);
    };
    const mark = (t: Target | null, strong: boolean) => {
      if (!t) return;
      const color = strong ? this.tone.picked : this.tone.hover;
      if (t.type === 'pin') {
        ring([t.uid, t.pin], color, 1.32, strong ? 1 : 0.8);
        if (!strong) return;
        // Everything that is connected to it.
        for (const c of this.nets.of(t.uid, t.pin)?.contacts ?? []) {
          const self = c.placed.uid === t.uid && c.pin.id === t.pin;
          if (!self && c.item.category !== 'breadboard') ring([c.placed.uid, c.pin.id], LIVE, 1.2, 0.75);
        }
      } else if (t.type === 'symbol') {
        const view = this.views.get(t.uid);
        const hit = view && hitBoxes(view.item, view.placed.props).find((b) => b.id === t.id);
        if (hit) frame(t.uid, [hit.box[0] - 0.35, hit.box[1] - 0.35, hit.box[2] + 0.7, hit.box[3] + 0.7], color, strong ? 0.95 : 0.6, 0.2);
      } else if (t.type === 'feed') {
        const cord = this.cords.get(t.uid);
        if (!cord) return;
        const [x, y, w, h] = cord.cable.source;
        line(g, cord.cable.points, 5, color, strong ? 0.45 : 0.2);
        stroke(() => g.roundRect((x - 1.2) * U, (y - 1.2) * U, (w + 2.4) * U, (h + 2.4) * U, 2.4 * U), 0.24, color, strong ? 0.85 : 0.5);
      } else if (t.type !== 'wire') {
        for (const uid of strong ? uidsOf(t) : []) {
          const view = this.views.get(uid);
          if (view) frame(uid, [-1.2, -1.2, view.item.size[0] + 2.4, view.item.size[1] + 2.4], this.tone.picked, 0.8, 0.22);
        }
      } else {
        const view = this.wires.get(t.id);
        if (!view) return;
        line(g, view.points, 2, strong ? this.tone.picked : this.tone.hover, strong ? 0.7 : 0.3);
      }
    };
    mark(this.hovered, false);
    mark(this.picked, true);
    this.drawHandles();
    for (const e of this.pointed) {
      ring(e, 0xffc531, 1.5);
      ring(e, 0xffc531, 2.2, 0.35);
    }
    if (this.flashed.length) {
      const beat = (performance.now() - this.flashedAt) / 520;
      const waves = matchMedia('(prefers-reduced-motion: reduce)').matches || beat > 3 ? 1 : beat % 1;
      for (const [x, y, w, h] of this.flashed.flatMap((t) => this.boxesOf(t))) {
        const round = (grow: number, width: number, alpha: number) =>
          stroke(() => g.roundRect((x - grow) * U, (y - grow) * U, (w + 2 * grow) * U, (h + 2 * grow) * U, Math.min(1.3 + grow, Math.min(w, h) / 2 + grow) * U), width, 0xffc531, alpha);
        round(0.7, 0.42, 1);
        if (waves < 1) round(0.7 + waves * 7, 0.6 * (1 - waves) + 0.1, 0.9 * (1 - waves));
      }
      if (waves < 1) requestAnimationFrame(() => this.drawMarks());
    }
    for (const { end, color } of this.probes) {
      const at = this.spot(end);
      if (!at) continue;
      // A steel tip on the pin, a coloured handle that leans to the right.
      const along = (d: number, side = 0): [number, number] => [(at[0] + d * 0.6 + side * 0.8) * U, (at[1] - d * 0.8 + side * 0.6) * U];
      const bar = (from: number, to: number, width: number, ink: number) => {
        g.moveTo(...along(from)).lineTo(...along(to)).stroke({ width: (width + 0.36) * U, color: EDGE, alpha: 0.8, cap: 'round' });
        g.moveTo(...along(from)).lineTo(...along(to)).stroke({ width: width * U, color: ink, cap: 'round' });
      };
      bar(0.1, 4, 0.34, 0xd6dee1);
      bar(4, 14, 1.9, color);
      g.moveTo(...along(4.6)).lineTo(...along(5)).stroke({ width: 2.9 * U, color, cap: 'round' });
      g.moveTo(...along(6.4, -0.4)).lineTo(...along(13.6, -0.4)).stroke({ width: 0.3 * U, color: 0xffffff, alpha: 0.45, cap: 'round' });
    }
    this.invalidate();
  }

  /** On the wire that is picked: a dot on each corner and a short bar on each line, for the hand to pull. They lie above the wires. */
  private drawHandles(): void {
    const g = this.handles.clear();
    const view = this.picked?.type === 'wire' && !this.onlyShow ? this.wires.get(this.picked.id) : undefined;
    if (!view?.way) return;
    const thick = Math.min(1.1, Math.max(0.5, 4 / this.zoom));
    const paint = () => g.fill(this.tone.back).stroke({ width: 0.34 * thick * U, color: this.tone.picked });
    for (const { a, b, long } of linesOf(view.way)) {
      if (long < 6 * thick) continue;
      const [x, y] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const [w, h] = Math.abs(a[1] - b[1]) < 0.01 ? [2.4 * thick, thick] : [thick, 2.4 * thick];
      g.roundRect((x - w / 2) * U, (y - h / 2) * U, w * U, h * U, 0.5 * thick * U);
      paint();
    }
    const ends = { from: view.way[0]!, to: view.way.at(-1)! };
    for (const p of view.way.slice(1, -1)) {
      if (atPin(p, ends)) continue;
      const [x, y] = p;
      g.circle(x * U, y * U, 0.72 * thick * U);
      paint();
    }
  }

  // Finding what is under the pointer

  /** The line or the corner of a wire under this place. */
  private bendAt(at: Point, id: string): BendPart | undefined {
    const view = this.wires.get(id);
    const ends = view?.way && !this.onlyShow ? endsOf(this.project, this.items, view.wire) : undefined;
    if (!view?.way || !ends) return undefined;
    const bends = view.wire.bends ?? untouched(view.way);
    const points = bent(ends.from, bends, ends.to);
    const reach = Math.max(1, 6 / this.zoom);
    let corner = -1;
    points.slice(1, -1).forEach((p, i) => {
      if (Math.hypot(p[0] - at[0], p[1] - at[1]) <= reach && !atPin(p, ends)) corner = i;
    });
    const part = { wire: view.wire, bends, points, ends };
    if (corner >= 0) return { ...part, line: corner, corner: true };
    const [near] = linesOf(points).sort((a, b) => distanceTo([a.a, a.b], at) - distanceTo([b.a, b.b], at));
    return near && { ...part, line: near.line, corner: false };
  }

  /** The place where a pulled line comes to rest: in line with the other end, or a whole number of half holes from the first one. */
  private notch(v: number, axis: 0 | 1, ends: Ends): number {
    if (Math.abs(v - ends.to[axis]) < NOTCH / 2) return ends.to[axis];
    return ends.from[axis] + Math.round((v - ends.from[axis]) / NOTCH) * NOTCH;
  }

  /** The corners of a wire while one of its pieces is pulled by so much. */
  private pulled({ bends, line, points, ends, corner }: BendPart, [dx, dy]: Point, free: boolean): Bends {
    const axis = (n: number): 0 | 1 => ((n + (bends[0] === 'h' ? 1 : 0)) % 2) as 0 | 1;
    const by = (n: number): number => {
      const level = points[n]![axis(n)];
      const want = level + (axis(n) ? dy : dx);
      return (free ? want : this.notch(want, axis(n), ends)) - level;
    };
    if (!corner) return pullLine(bends, line, by(line), ends);
    return pullCorner(bends, line, axis(line) ? [by(line + 1), by(line)] : [by(line), by(line + 1)], ends);
  }

  /** Two clicks: a new corner on a line, or one less. */
  private twice(e: MouseEvent): void {
    const at = this.toWorld(e.clientX, e.clientY);
    const target = this.targetAt(at);
    const part = target?.type === 'wire' ? this.bendAt(at, target.id) : undefined;
    if (!part) return;
    const { wire, bends, points, line, corner, ends } = part;
    this.events.edit(withBends(this.project, wire.id, corner ? removeCorner(bends, line, ends) : addCorner(bends, line, nearestOn(points, at), ends)));
  }

  private pinAt(at: Point, reach: number): End | undefined {
    let best: End | undefined;
    let bestD = reach;
    // Later items lie on top. Breadboards come last because parts stand on them.
    const order = [...this.views.values()].sort((a, b) => b.sprite.zIndex - a.sprite.zIndex);
    for (const view of order) {
      const [x, y, w, h] = deskBox(view.placed, view.item);
      if (at[0] < x - reach || at[1] < y - reach || at[0] > x + w + reach || at[1] > y + h + reach) continue;
      const [u, v] = toItem(view.placed, view.item, at);
      for (const pin of view.item.pins) {
        const d = Math.hypot(pin.at[0] - u, pin.at[1] - v);
        if (d < bestD - 0.01) {
          bestD = d;
          best = [view.placed.uid, pin.id];
        }
      }
      // Holes under a part cannot be reached through it.
      const [w0, h0] = view.item.size;
      if (view.item.category !== 'breadboard' && (best || (u >= 0 && v >= 0 && u <= w0 && v <= h0))) break;
    }
    return best;
  }

  private targetAt(at: Point): Target | null {
    const pin = this.pinAt(at, Math.max(1.15, 5 / this.zoom));
    if (pin) return { type: 'pin', uid: pin[0], pin: pin[1] };
    const reach = Math.max(0.75, 4 / this.zoom);
    for (const view of [...this.wires.values()].reverse()) if (distanceTo(view.points, at) <= reach) return { type: 'wire', id: view.wire.id };
    for (const view of [...this.views.values()].sort((a, b) => b.sprite.zIndex - a.sprite.zIndex)) {
      const [u, v] = toItem(view.placed, view.item, at);
      const [w, h] = view.item.size;
      if (u < 0 || v < 0 || u > w || v > h) continue;
      const hit = hitBoxes(view.item, view.placed.props).find(({ box: [x, y, bw, bh] }) => u >= x && v >= y && u <= x + bw && v <= y + bh);
      return hit ? { type: 'symbol', uid: view.placed.uid, id: hit.id } : { type: 'item', uid: view.placed.uid };
    }
    for (const [uid, { cable }] of this.cords) if (cableAt(cable, at, reach)) return { type: 'feed', uid };
    return null;
  }

  /** What a hand could hold here. Pins that somebody aims at come first. */
  private gripAt(at: Point): { view: View; grip: Grip } | undefined {
    if (!this.live || !this.events.hold || this.pinAt(at, 0.7)) return undefined;
    for (const view of [...this.views.values()].sort((a, b) => b.sprite.zIndex - a.sprite.zIndex)) {
      const [u, v] = toItem(view.placed, view.item, at);
      const [w, h] = view.item.size;
      if (u < 0 || v < 0 || u > w || v > h) continue;
      const grip = gripAt(view.grips, [u, v], 8 / this.zoom);
      return grip && { view, grip };
    }
    return undefined;
  }

  private letGo(): void {
    if (this.gesture?.kind !== 'hand') return;
    const { held } = this.gesture;
    this.gesture = null;
    this.gripped = undefined;
    held.up();
  }

  private setHover(target: Target | null, x: number, y: number, grip?: Grip): void {
    const changed = !sameTarget(target, this.hovered) || grip?.hand !== this.gripped;
    this.hovered = target;
    this.gripped = grip?.hand;
    if (changed) {
      if (this.gesture?.kind !== 'wire') this.host.style.cursor = grip ? (grip.does === 'turn' || grip.does === 'stick' ? 'grab' : 'pointer') : target?.type === 'pin' ? (this.onlyShow ? 'pointer' : 'crosshair') : target ? 'pointer' : '';
      this.drawMarks();
    }
    if (changed || target) this.events.hover?.(target, x, y, grip);
  }

  // Pointer

  private down(e: PointerEvent): void {
    this.app.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
    this.glide = null;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()] as [Point, Point];
      this.stopWire();
      this.letGo();
      const held = this.gesture?.kind === 'item' && this.gesture.moved;
      this.gesture = { kind: 'pinch', distance: Math.hypot(a[0] - b[0], a[1] - b[1]), middle: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
      // The first finger only started to drag something: put it back.
      if (held) this.sync();
      return;
    }
    const at = this.toWorld(e.clientX, e.clientY);
    if (this.gesture?.kind === 'wire' && this.gesture.sticky) return;
    if (e.button === 1 || e.button === 2) {
      this.gesture = { kind: 'pan', x: e.clientX, y: e.clientY, moved: false, target: undefined };
      return;
    }
    const hand = this.gripAt(at);
    if (hand) {
      const { uid } = hand.view.placed;
      this.gesture = { kind: 'hand', uid, held: this.events.hold!(uid, hand.grip, toItem(hand.view.placed, hand.view.item, at), e.shiftKey, e.pointerType === 'touch') };
      if (hand.grip.does === 'turn' || hand.grip.does === 'stick') this.host.style.cursor = 'grabbing';
      return;
    }
    const target = this.targetAt(at);
    const part = target?.type === 'wire' && !e.shiftKey ? this.bendAt(at, target.id) : undefined;
    if (part) {
      this.gesture = { kind: 'bend', part, start: at, moved: false };
      return;
    }
    if (e.shiftKey && !this.onlyShow) {
      const before = uidsOf(this.picked);
      // Shift and a click adds an item or takes it out again; small parts are nearly all pins.
      const [uid] = uidsOf(target);
      if (uid) return this.events.pick(itemsTarget(before.includes(uid) ? before.filter((u) => u !== uid) : [...before, uid]));
      this.gesture = { kind: 'frame', start: at, before };
      return;
    }
    if (target?.type === 'pin' && !this.onlyShow) {
      const end: End = [target.uid, target.pin];
      this.gesture = { kind: 'wire', from: end, at: this.spot(end)!, moved: false, sticky: false };
    } else if ((target?.type === 'item' || target?.type === 'symbol') && !this.onlyShow) {
      const group = uidsOf(this.picked);
      const along = [...together(this.project, this.items, this.picked?.type === 'items' && group.includes(target.uid) ? group : [target.uid])];
      const origin = new Map(along.flatMap((uid) => (this.views.has(uid) ? [[uid, this.views.get(uid)!.placed.at] as const] : [])));
      this.gesture = { kind: 'item', uid: target.uid, start: at, moved: false, origin, target };
    } else this.gesture = { kind: 'pan', x: e.clientX, y: e.clientY, moved: false, target };
  }

  private move(e: PointerEvent): void {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, [e.clientX, e.clientY]);
    const at = this.toWorld(e.clientX, e.clientY);
    const g = this.gesture;
    if (!g) {
      if (e.pointerType === 'touch') return;
      const hand = this.gripAt(at);
      const target = hand ? undefined : this.targetAt(at);
      this.setHover(hand ? { type: 'item', uid: hand.view.placed.uid } : (target ?? null), e.clientX, e.clientY, hand?.grip);
      const part = target?.type === 'wire' ? this.bendAt(at, target.id) : undefined;
      if (part) this.host.style.cursor = bendCursor(part);
      return;
    }
    if (g.kind === 'hand') {
      const view = this.views.get(g.uid);
      if (view) g.held.move(toItem(view.placed, view.item, at));
      return;
    }
    if (g.kind === 'pinch') {
      const [a, b] = [...this.pointers.values()] as [Point, Point | undefined];
      if (!b) return;
      const distance = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      this.fitted = undefined;
      this.center = [this.center[0] - (middle[0] - g.middle[0]) / this.zoom, this.center[1] - (middle[1] - g.middle[1]) / this.zoom];
      this.zoomAt(middle[0], middle[1], distance / (g.distance || 1));
      this.gesture = { kind: 'pinch', distance, middle };
    } else if (g.kind === 'pan') {
      const [dx, dy] = [e.clientX - g.x, e.clientY - g.y];
      if (!g.moved && Math.hypot(dx, dy) < 4) return;
      g.moved = true;
      g.x = e.clientX;
      g.y = e.clientY;
      this.host.style.cursor = 'grabbing';
      this.fitted = undefined;
      this.center = [this.center[0] - dx / this.zoom, this.center[1] - dy / this.zoom];
      this.changedView();
    } else if (g.kind === 'item') {
      const [dx, dy] = [at[0] - g.start[0], at[1] - g.start[1]];
      if (!g.moved && Math.hypot(dx, dy) * this.zoom < 4) return;
      if (!g.moved) this.setHover(null, 0, 0);
      g.moved = true;
      this.host.style.cursor = 'grabbing';
      const view = this.views.get(g.uid)!;
      const start = g.origin.get(g.uid)!;
      const wish: Placed = { ...view.placed, at: [start[0] + dx, start[1] + dy] };
      const rest = { ...this.project, items: this.project.items.filter((i) => !g.origin.has(i.uid)) };
      const spot = snap(wish, view.item, rest, this.items);
      for (const [uid, from] of g.origin) {
        const v = this.views.get(uid)!;
        v.placed = { ...v.placed, at: [from[0] + spot[0] - start[0], from[1] + spot[1] - start[1]] };
        this.seat(v);
        const cord = this.cords.get(uid);
        if (!cord) continue;
        const [x, y] = cord.cable.placed.at;
        cord.placed = { ...cord.placed, at: [x + spot[0] - start[0], y + spot[1] - start[1]] };
        this.seat(cord);
      }
      this.arrangeLabels();
      this.syncWires(new Set(g.origin.keys()), [spot[0] - start[0], spot[1] - start[1]]);
      this.drawMarks();
    } else if (g.kind === 'bend') {
      const by: Point = [at[0] - g.start[0], at[1] - g.start[1]];
      if (!g.moved && Math.hypot(...by) * this.zoom < 4) return;
      const { wire, ends } = g.part;
      const view = this.wires.get(wire.id);
      if (!view) return;
      if (!g.moved) this.setHover(null, 0, 0);
      g.moved = true;
      g.bends = this.pulled(g.part, by, e.altKey);
      view.way = bent(ends.from, g.bends, ends.to);
      view.points = rounded(view.way);
      drawWire(view.graphics, view.points, WIRE_TONES[wire.color] ?? WIRE_TONES.green!);
      this.host.style.cursor = bendCursor(g.part);
      this.drawMarks();
    } else if (g.kind === 'frame') {
      const [x, y, w, h] = boxOf(g.start, at);
      this.draft.clear().rect(x * U, y * U, w * U, h * U).fill({ color: this.tone.picked, alpha: 0.1 }).stroke({ width: (1.5 / this.zoom) * U, color: this.tone.picked });
      this.invalidate();
    } else {
      if (!g.moved && Math.hypot(at[0] - g.at[0], at[1] - g.at[1]) * this.zoom < 6) return;
      if (!g.moved) this.events.wiring?.(g.from);
      g.moved = true;
      const over = this.pinAt(at, Math.max(1.6, 9 / this.zoom));
      const valid = over && !(over[0] === g.from[0] && over[1] === g.from[1]);
      const onto = valid ? undefined : this.wireUnder(at, g.from);
      this.setHover(valid ? { type: 'pin', uid: over[0], pin: over[1] } : onto ? { type: 'wire', id: onto.id } : null, e.clientX, e.clientY);
      const to = valid ? this.spot(over)! : (onto?.at ?? at);
      const color = wireColor(this.project, this.items, this.nets, g.from, valid ? over : undefined);
      const way = wayOf(this.project, {}) === 'square' ? wayTo(this.project, this.items, g.from, valid ? over : to) : [];
      drawWire(this.draft.clear(), way.length ? rounded(way) : wirePoints(g.at, to, this.direction(g.from), valid ? this.direction(over) : undefined), WIRE_TONES[color]!);
      this.draft.alpha = valid || onto ? 1 : 0.75;
      this.invalidate();
    }
  }

  private up(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    this.host.style.cursor = '';
    if (g.kind === 'hand') return this.letGo();
    if (g.kind === 'pinch') {
      if (!this.pointers.size) this.gesture = null;
      return;
    }
    if (g.kind === 'pan') {
      this.gesture = null;
      if (!g.moved && g.target !== undefined) this.events.pick(g.target);
      return;
    }
    if (g.kind === 'item') {
      this.gesture = null;
      if (!g.moved) return this.events.pick(g.target);
      const moved = new Map([...g.origin.keys()].map((uid) => [uid, this.views.get(uid)!.placed.at]));
      if ([...moved].every(([uid, at]) => at[0] === g.origin.get(uid)![0] && at[1] === g.origin.get(uid)![1])) return this.sync();
      const [now, was] = [moved.get(g.uid)!, g.origin.get(g.uid)!];
      this.events.edit({ ...this.project, items: this.project.items.map((i) => (moved.has(i.uid) ? { ...i, at: moved.get(i.uid)! } : i)), wires: wiresAlong(this.project.wires, moved, [now[0] - was[0], now[1] - was[1]]) });
      return;
    }
    if (g.kind === 'bend') {
      this.gesture = null;
      const { wire, ends, points } = g.part;
      // Lines that came to lie in one row are one line again.
      const next = g.moved && g.bends && bendsOf(bent(ends.from, g.bends, ends.to));
      // Somebody who pulls a line along itself, or puts it back, has changed nothing.
      if (next && next.join() !== bendsOf(points).join()) this.events.edit(withBends(this.project, wire.id, next));
      else if (next) this.sync();
      return this.events.pick({ type: 'wire', id: wire.id });
    }
    const at = this.toWorld(e.clientX, e.clientY);
    if (g.kind === 'frame') {
      this.gesture = null;
      this.draft.clear();
      this.invalidate();
      const [x, y, w, h] = boxOf(g.start, at);
      const inside = [...this.views.values()].filter((v) => {
        const [a, b, c, d] = deskBox(v.placed, v.item);
        return a + c / 2 >= x && a + c / 2 <= x + w && b + d / 2 >= y && b + d / 2 <= y + h;
      });
      const uids = [...new Set([...g.before, ...inside.map((v) => v.placed.uid)])];
      if (uids.length > g.before.length) this.events.pick(itemsTarget(uids));
      return;
    }
    if (!g.moved) {
      this.gesture = null;
      return this.events.pick({ type: 'pin', uid: g.from[0], pin: g.from[1] });
    }
    const over = this.pinAt(at, Math.max(1.6, 9 / this.zoom));
    const { from } = g;
    const onto = over ? undefined : this.wireUnder(at, from);
    this.stopWire();
    if (over) this.connect(from, over);
    else if (onto) this.events.join!(from, onto.id, onto.at);
  }

  /** The wire on which a new one would end here, and the place on it. */
  private wireUnder(at: Point, from: End): { id: string; at: Point } | undefined {
    if (!this.events.join) return undefined;
    const reach = Math.max(1, 6 / this.zoom);
    for (const { wire, points } of [...this.wires.values()].reverse()) {
      if ([wire.from, wire.to].some((e) => e[0] === from[0] && e[1] === from[1])) continue;
      const near = nearestOn(points, at);
      if (Math.hypot(near[0] - at[0], near[1] - at[1]) <= reach) return { id: wire.id, at: near };
    }
    return undefined;
  }

  private stopWire(): void {
    if (this.gesture?.kind !== 'wire') return;
    if (this.gesture.moved) this.events.wiring?.(null);
    this.gesture = null;
    this.draft.clear();
    this.host.style.cursor = '';
    this.setHover(null, 0, 0);
    this.invalidate();
  }

  private connect(one: End, other: End): void {
    const next = withWire(this.project, this.items, one, other, this.nets);
    if (next !== this.project) this.events.edit(next);
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    this.glide = null;
    const pixels = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    // A touchpad that scrolls sideways moves the desk; a wheel or a pinch zooms.
    if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      this.fitted = undefined;
      this.center = [this.center[0] + e.deltaX / this.zoom, this.center[1] + e.deltaY / this.zoom];
      this.changedView();
      return;
    }
    this.zoomAt(e.clientX, e.clientY, Math.exp(-pixels * (e.ctrlKey ? 0.01 : 0.0016)));
  }

  private zoomAt(clientX: number, clientY: number, factor: number): void {
    const before = this.toWorld(clientX, clientY);
    this.fitted = undefined;
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom * factor));
    const after = this.toWorld(clientX, clientY);
    this.center = [this.center[0] + before[0] - after[0], this.center[1] + before[1] - after[1]];
    this.changedView();
  }
}

const bendCursor = ({ corner, line, bends }: BendPart): string => (corner ? 'move' : (line % 2 === 0) === (bends[0] === 'h') ? 'ns-resize' : 'ew-resize');

/** A corner that lies on a pin belongs to a line without length. Nobody can see or pull it. */
const atPin = (p: Point, { from, to }: Pick<Ends, 'from' | 'to'>): boolean => [from, to].some((e) => Math.hypot(e[0] - p[0], e[1] - p[1]) < 0.01);

/** Whether a cable, its plug or its other end lies under this place. */
export const cableAt = ({ source: [x, y, w, h], plug, points }: Cable, at: Point, reach = 1): boolean =>
  (at[0] >= x && at[1] >= y && at[0] <= x + w && at[1] <= y + h) || distanceTo(plug, at) <= 4.6 || distanceTo(points, at) <= 1.4 + reach;

function dropView(view: View): void {
  for (const s of view.screens) s.destroy();
  view.sprite.destroy();
  view.over.destroy({ children: true });
  view.glow.destroy({ children: true });
  view.dots.destroy();
  view.labels?.destroy({ children: true });
}

const boxOf = (a: Point, b: Point): [number, number, number, number] => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];

function line(g: Graphics, points: readonly Point[], width: number, color: number | string, alpha = 1, shift = 0): void {
  points.forEach(([x, y], i) => (i ? g.lineTo((x + shift) * U, (y + shift) * U) : g.moveTo((x + shift) * U, (y + shift) * U)));
  g.stroke({ width: width * U, color, alpha, cap: 'round', join: 'round' });
}

function drawWire(g: Graphics, points: readonly Point[], tone: string): void {
  g.clear();
  line(g, points, 1.25, 0x000000, 0.22, 0.5);
  line(g, points, 1.16, 0x0a0f12, 0.85);
  line(g, points, 0.86, tone);
  line(g, points, 0.24, 0xffffff, 0.3, -0.16);
  for (const [x, y] of [points[0]!, points.at(-1)!]) {
    g.circle(x * U, y * U, 0.92 * U).fill(0x12181b).stroke({ width: 0.14 * U, color: 0x000000, alpha: 0.6 });
    g.circle(x * U, y * U, 0.52 * U).fill(tone);
  }
}

function glowPicture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, a] of [[0, 1], [0.25, 0.62], [0.5, 0.24], [0.75, 0.06], [1, 0]] as const) g.addColorStop(at, `rgba(255,255,255,${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new Texture({ source: new CanvasSource({ resource: canvas }) });
}
