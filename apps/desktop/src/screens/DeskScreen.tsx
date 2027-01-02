import { itemsTarget, uidsOf, type Desk, type Probe, type Target } from '@coff/canvas';
import type { Point } from '@coff/catalog';
import { beside, bringChips, feedOf, freshId, joinWires, keyName, languageOf, moveItems, nameOf, onlyItems, painted, snap, tellStep, turnItems, WIRE_COLORS, withCopy, withLanguage, withoutItems, writeProject, type AllHands, type End, type Grip, type Placed } from '@coff/project';
import { fitRobot, placeSuiting } from '@coff/robot';
import { runsLinux, withChips } from '@coff/sketch';
import type { Ground, Taken, World } from '@coff/world3d';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { firstHands } from '../arrivals.ts';
import { onLive, takeLive } from '../board/live.ts';
import { allTogether, pulledOut } from '../boards-alone.ts';
import { chatReady } from '../assistant/chat-desk.ts';
import { remember } from '../assistant/measured.ts';
import { openFilms, useFilms } from '../films.ts';
import { fileName, MOD } from '../files.ts';
import { host } from '../host/host.ts';
import { handOver } from '../save.ts';
import { setRoom, useRoom } from '../code/cm-kept.ts';
import { planOf, shareAt, USUAL } from '../code/cm-room.ts';
import { runTogether, useDeskMenu } from '../desk-menu.ts';
import { useKept } from '../kept.ts';
import { askChip, bringToDesk, openChip, useChips } from '../own-chips.ts';
import { Button } from '../parts/Button.tsx';
import { ChatToggle, toggleChat, useChatRoom, useChatting } from '../parts/ChatToggle.tsx';
import { ChipDialog } from '../parts/ChipDialog.tsx';
import { ModelWindow } from '../parts/ModelDialog.tsx';
import { ChipPane } from '../parts/ChipPane.tsx';
import { CodePane, type CodeHandle } from '../parts/CodePane.tsx';
import { DeskView } from '../parts/DeskView.tsx';
import { Divider } from '../parts/Divider.tsx';
import { hasSource, NoSource, SourceName } from '../parts/Feed.tsx';
import { Films, FilmToggle } from '../parts/Films.tsx';
import { FollowMark } from '../parts/FollowMark.tsx';
import { Icon } from '../parts/Icon.tsx';
import { duplicate, Inspector } from '../parts/Inspector.tsx';
import { LinkScope } from '../parts/Linked.tsx';
import { PanelBorder } from '../parts/PanelBorder.tsx';
import { LinkDialog, LinkPane, LinkRibbon, LinkToggle, useLink } from '../parts/Link.tsx';
import { LoadToggle } from '../parts/LoadDoor.tsx';
import { LEADS, Meter } from '../parts/Meter.tsx';
import { Network, NetworkToggle, useNetwork } from '../parts/Network.tsx';
import { RobotPanel } from '../parts/RobotPanel.tsx';
import { changed, RobotView, type RobotState } from '../parts/RobotView.tsx';
import { ScenePanel } from '../parts/ScenePanel.tsx';
import { SceneView, useScene, type SceneState } from '../parts/SceneView.tsx';
import { SheetDialog } from '../parts/SheetDialog.tsx';
import { Shelf, type Chosen } from '../parts/Shelf.tsx';
import { SoundSwitch } from '../parts/SoundSwitch.tsx';
import { filledWith, Steps, toldOf } from '../parts/Steps.tsx';
import { SwapDialog } from '../parts/SwapDialog.tsx';
import { WorldView } from '../parts/WorldView.tsx';
import { clampOn, onDesk, touch } from '../leads.ts';
import { panelsNow, setPanels, usePanels } from '../panels.ts';
import '../style-panels.css';
import { sceneWith, swapWorld } from '../scene-jobs.ts';
import { touchLane, useLanes, useLeads } from '../scope-state.ts';
import { holdWith } from '../grasp.ts';
import { Fingers, keyOf, keyText, pressedBy } from '../keys.ts';
import { link, speedIn } from '../link.ts';
import { withFeed } from '../sources.ts';
import { app, circuitIn, edit, loadItem, redoStep, say, takeSwap, undoStep, useApp, useProjectReady, useText } from '../store.ts';
import { useView } from '../tiles/view-choice.ts';
import { markSaved } from '../tabs.ts';
import { CODE } from '../texts-code.ts';
import { FEED } from '../texts-feed.ts';
import { LINK } from '../texts-link.ts';
import { M } from '../texts-menu.ts';
import { P } from '../texts-panels.ts';
import { T as K } from '../texts-keys.ts';
import { R } from '../texts-robot.ts';
import { S } from '../texts-scene.ts';
import { GRIPS, T } from '../texts.ts';
import { firstWorld, OwnWorldEntry, OwnWorldPanel, OwnWorldView, useOwnWorld } from '../parts/OwnWorld.tsx';
import { W } from '../texts-worlds.ts';
import { useLinkLife, useLinkPlace } from '../use-link-life.ts';
import { useRun } from '../use-run.ts';

// Loaded when somebody opens it for the first time.
const Chat = lazy(() => import('../parts/Chat.tsx').then((m) => ({ default: m.Chat })));

/** Places where the keys and the clipboard belong to the text. */
const TYPED = 'input, textarea, select, dialog, .cm-editor, .tiles';
/** The key belongs to a field or to a window over the desk. There the page itself has the keyboard after a pressed button goes away. */
const notForDesk = (e: Event): boolean => !!(e.target as Element | null)?.closest?.(TYPED) || !!document.querySelector('dialog:modal');

function useWidth(): number {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const look = () => setWidth(window.innerWidth);
    window.addEventListener('resize', look);
    return () => window.removeEventListener('resize', look);
  }, []);
  return width;
}

export function DeskScreen() {
  const text = useText();
  const project = useApp((s) => s.history.now);
  const items = useApp((s) => s.items);
  const id = useApp((s) => s.id);
  const lane = useApp((s) => s.history.circuit);
  const panels = usePanels();
  const sound = useApp((s) => s.sound);
  const ready = useProjectReady();
  const desk = useRef<Desk>(null);
  const world = useRef<World>(null);
  const floor = useRef<Ground>(null);
  const [picked, setPicked] = useState<Target | null>(null);
  const [pointed, setPointed] = useState<End[]>([]);
  /** What a sentence on the right speaks about. */
  const [flashed, setFlashed] = useState<Target[]>([]);
  const [wiring, setWiring] = useState(false);
  /** Pin a wire should start at once the drawing is there. */
  const [wireFrom, setWireFrom] = useState<End | null>(null);
  const [view, setView] = useState<'flat' | 'solid' | 'robot' | 'scene'>('flat');
  /** What is picked on the floor of the robot, and whether the next stroke draws a line there. */
  const [onFloor, setOnFloor] = useState<Taken | null>(null);
  const [inking, setInking] = useState(false);
  const [on, setOn] = useState(false);
  const [hands, setHands] = useState<AllHands>(new Map());
  const [metering, setMetering] = useState(false);
  const [leads, setLeads] = useLeads(project);
  const [clamps, setClamps] = useState<string[]>([]);
  /** The next pin gets the black lead. */
  const [blackNext, setBlackNext] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; note: string } | null>(null);
  const [sheet, setSheet] = useState(false);
  /** Board that gets another one in its place. */
  const [swapping, setSwapping] = useState<string | null>(null);
  /** Somebody asked for power, and nothing on the desk gives any. */
  const [without, setWithout] = useState(false);
  /** The steps to connect a real board. */
  /** The steps to a real board are open, perhaps for one with MicroPython. */
  const [linking, setLinking] = useState<boolean | 'python'>(false);
  /** The left column holds the parts or the program. */
  const [side, setSide] = useState<'parts' | 'program' | null>(() => {
    const { side: last } = panelsNow();
    return last?.id === id ? last.side : project.items.some((i) => i.code) ? 'program' : window.innerWidth <= 820 ? null : 'parts';
  });
  const shelf = side === 'parts';
  const coding = side === 'program';
  const setShelf = (to: boolean) => setSide(to ? 'parts' : null);
  const setCoding = (to: boolean) => (setFront('code'), setOnly(false), setSide(to ? 'program' : window.innerWidth > 820 ? 'parts' : null));
  const chatting = useChatting();
  const width = useWidth();
  /** Pixels for the program and the drawing. What the chat takes beside them stands in style-chat.css too. */
  const wide = width - (!chatting || width < 900 ? 0 : width > 1260 ? 380 : 340);
  const room = useRoom();
  /** The program has the whole window. */
  const [only, setOnly] = useState(() => panelsNow().side?.id === id && panelsNow().side!.only);
  /** Ready blocks stand beside the program. */
  const [blocks, setBlocks] = useState(false);
  /** So do the blocks that a program is made of, with their shelf. */
  const roomy = useView(id) !== 'code' || blocks;
  const plan = planOf(wide, room.share, roomy);
  const tabs = coding && plan.shape === 'tabs';
  /** Where there is room for one of them only: the tab that is open. */
  const [front, setFront] = useState<'code' | 'drawing'>('drawing');
  const whole = coding && only && !tabs;
  const code = useRef<CodeHandle>(null);
  /** The values stand below the drawing, and not beside it. */
  const low = width <= 820 || tabs || (coding ? plan.shape === 'under' : chatting && width <= 1500);
  /** Somebody who opens only the drawing does not wait for the editor. */
  const met = useRef(false);
  if (coding && (!tabs || front === 'code')) met.current = true;
  if (!coding) met.current = false;
  /** Where the pointer went down while the cursor stood in the program. */
  const writing = useRef<{ x: number; y: number } | null>(null);
  /** What could be written there for the pin that was clicked. */
  const [pinWords, setPinWords] = useState<{ x: number; y: number; words: string[] } | null>(null);

  // Forget what is picked when it is gone, for example after an undo step.
  const alive = !picked || (picked.type === 'wire' ? project.wires.some((w) => w.id === picked.id) : uidsOf(picked).every((uid) => project.items.some((i) => i.uid === uid)));
  const current = alive ? picked : null;
  useEffect(() => setPointed([]), [current, project]);
  useEffect(() => setFlashed([]), [current]);
  useEffect(() => (setPicked(null), setOn(false), setMetering(false), openFilms(false), setClamps([]), setHands(firstHands(id)), setOnFloor(null), setInking(false), setView(app().history.now.drive ? 'robot' : app().history.now.scene ? 'scene' : 'flat')), [id]);
  useEffect(() => {
    const board = takeSwap() && project.items.find((i) => items.get(i.item)?.kind === 'board');
    if (board) setSwapping(board.uid);
  }, [id]);
  useEffect(() => {
    const show = () => {
      const how = takeLive();
      if (how) setLinking(how);
    };
    show();
    return onLive(show);
  }, [id]);
  // A circuit that comes with a program shows it.
  useEffect(() => {
    const { side: last } = panelsNow();
    setFront('drawing');
    setOnly(last?.id === id && last.only);
    if (last?.id === id) setSide(last.side);
    else if (project.items.some((i) => i.code)) setSide('program');
  }, [id]);
  useEffect(() => setPanels({ side: { id, side, only } }), [id, side, only]);

  useChatRoom(width, chatting, side, () => setSide(null), () => fitSoon());
  /** The chip of one's own whose program is open in the left column. */
  const chips = useChips();
  const chip = chips.open !== null && project.chips && Object.hasOwn(project.chips, chips.open) ? chips.open : undefined;
  useEffect(() => openChip(null), [id]);
  useEffect(() => (chip === undefined ? undefined : setCoding(true)), [chip]);
  useEffect(() => (coding ? undefined : openChip(null)), [coding]);

  const linked = useLink(id, project, items, () => setLinking(true));
  // A real board and a simulated one never feed the drawing at the same time.
  const { run, rest } = useRun(id, on && !linked.open, project, items, hands);
  useEffect(() => {
    remember(run);
    if (run) run.onHands = setHands;
  }, [run]);
  useKept(run, id);
  const networking = useNetwork(run, metering || linked.open, () => setMetering(false));
  /** A recording that is shown in the place of the circuit. */
  const { open: filming, playing: film } = useFilms();
  const live = film ?? (linked.open ? linked.source : (run?.source ?? rest));
  useEffect(() => {
    if (linked.open) (setOn(false), setMetering(false), openFilms(false));
  }, [linked.open]);
  const fit = useMemo(() => fitRobot(project, items), [project.items, project.drive, items]);
  const driving = view === 'robot' && !!fit && !project.drive?.world;
  /** The pins of a real board move the robot like those of a simulated one. */
  const linkLife = useLinkLife(driving && linked.open ? linked.source : null, project, items, fit);
  /** The circuit stands beside its robot. */
  const [twin, setTwin] = useState(false);
  const solid = view === 'solid';
  const setDrive: RobotState['setDrive'] = (change, name) => {
    const now = app().history.now;
    edit({ ...now, drive: changed(now.drive, change) }, name);
  };
  const own = useOwnWorld(project, items, run, setDrive, view === 'robot', linked.open ? linked.source : null);
  const robot: RobotState | undefined = fit && { project, items, fit, run: linked.open ? linkLife : run, taken: onFloor, setTaken: setOnFloor, inking, setInking, setDrive };
  const setScene: SceneState['setScene'] = (change, name) => {
    const now = app().history.now;
    edit({ ...now, scene: sceneWith(now.scene, change) }, name);
  };
  const linkPlace = useLinkPlace(view === 'scene' && linked.open ? linked.source : null, project, items);
  const place = useScene(project, items, linked.open ? linkPlace : run, setScene, view === 'scene');
  /** What it was before it became a robot, or came into a place. */
  const aside = useRef<Parameters<typeof swapWorld>[2]>({});
  useEffect(() => void (aside.current = {}), [id]);
  /** The world that the person has written, also while the circuit is in another place. */
  const mine = project.drive?.world ?? aside.current.drive?.world;
  /** Leaves the drawing for one of the other views. */
  const goTo = (to: 'solid' | 'robot' | 'scene') => {
    if (to === 'scene' && (project.drive || !project.scene)) edit(swapWorld(project, items, aside.current, 'scene'));
    if (to === 'robot' && project.scene) edit(swapWorld(project, items, aside.current, 'drive'));
    if (to === 'robot' && fit && !app().history.now.drive) setDrive({ place: placeSuiting(fit) });
    setTip(null);
    setWiring(false);
    setMetering(false);
    if (to !== 'solid') setPicked(null);
    setView(to);
  };
  /** What draws the view that is open. */
  const stage = () => (own ? own.toys : place ? place.diorama : driving ? floor : solid ? world : desk).current;
  /** The circuit is only a circuit again. */
  const leaveRobot = () => {
    const { drive: _, scene: __, ...rest } = app().history.now;
    edit(rest);
    setView('flat');
  };
  // The drawing shows everything again when it gets more or less room. Twice, because it hears about its new size after the first picture.
  const refit = () => requestAnimationFrame(() => requestAnimationFrame(() => stage()?.fit()));
  const shape = coding ? `${plan.shape}${whole}${roomy}` : '';
  const known = useRef(shape);
  useEffect(() => {
    setPinWords(null);
    if (known.current === shape) return;
    known.current = shape;
    refit();
  }, [shape, id]);
  const solved = film ? undefined : run?.solved;
  const power = film ? null : run && { hands, setHands, solved: run.solved, run, metering };
  const placedLeads = useMemo(() => onDesk(leads, project), [leads, project]);
  /** Pins of the logic analyzer, while it is open. */
  const lanes = useLanes(project);
  const look = useApp((s) => s.look);
  const probes = useMemo((): Probe[] => {
    if (!metering) return [];
    if (lanes) return lanes.map((end) => ({ end, color: look === 'light' ? 0x257de0 : 0x338ced }));
    const red = placedLeads.red.flatMap((end, i) => (end ? [{ end, color: Number.parseInt(LEADS[i]![look === 'light' ? 'light' : 'dark'].slice(1), 16) }] : []));
    return placedLeads.black ? [...red, { end: placedLeads.black, color: 0x2a3338 }] : red;
  }, [metering, placedLeads, lanes, look]);

  const alone = !run?.programs.size && project.items.some((i) => items.get(i.item)?.kind === 'board');
  const off = run && !run.solved.short && project.items.find((i) => items.get(i.item)?.kind === 'board' && !run.hasPower(i.uid) && !hands.get(i.uid)?.unplugged);
  /** Plugs that lie beside their boards now. */
  const pulled = run ? pulledOut(hands).join() : '';
  const ribbon = run && (run.paused ? T.timeStopped : run.speed < 0.85 ? T.tooFast : alone ? T.powerNote : null);

  /** True while a real board is connected. Says how to get the simulation back. */
  const taken = () => {
    if (linked.open) say(LINK.noSimulation, { label: LINK.leave, run: () => (say(null), void link.disconnect()) });
    return linked.open;
  };
  const switchOn = (to: boolean) => {
    if (to && taken()) return;
    if (to && app().history.now.items.length && !hasSource(app().history.now, app().items)) return setWithout(true);
    // With the power everything goes on again that was stopped or unplugged by itself.
    if (to) setHands(allTogether);
    setOn(to);
    if (!to) setMetering(false);
  };
  const switchMeter = (to: boolean) => {
    if (to && taken()) return;
    setMetering(to);
    setBlackNext(false);
    if (to) {
      openFilms(false);
      // A meter for resistance needs no power on the desk.
      setOn(true);
      setView('flat');
    }
  };

  const take = async (entry: Chosen, at: { x: number; y: number } | null) => {
    const misses = () => at && !document.elementFromPoint(at.x, at.y)?.closest('.drawing');
    if (entry.own && misses()) return;
    const own = entry.own && bringToDesk(entry.own);
    if (entry.own && !own) return;
    const id = own?.id ?? entry.id;
    const item = await loadItem(id);
    if (!item) return;
    if (!own && misses()) return;
    const d = desk.current;
    // In 3D there is no place under the pointer, so the item goes next to the others.
    if (!d) at = null;
    const { history, items } = app();
    const now = history.now;
    const middle = at && d ? d.toWorld(at.x, at.y) : (d?.middle ?? [0, 0]);
    const uid = freshId(now, 'i');
    let placed: Placed = { uid, item: id, at: [middle[0] - item.size[0] / 2, middle[1] - item.size[1] / 2], rot: 0 };
    if (!at) placed = beside(placed, now, items);
    placed = { ...placed, at: snap(placed, item, now, items) };
    edit({ ...now, items: [...now.items, placed] }, own?.group);
    setPicked({ type: 'item', uid });
    if (own && entry.open) openChip(own.name);
    if (!at || !now.items.length) fitSoon();
  };

  /** Shows everything as soon as the drawing has it. */
  const fitSoon = () => requestAnimationFrame(() => (desk.current ?? world.current)?.fit());

  /** A wire that ends on another wire. */
  const join = async (from: End, onto: string, at: Point) => {
    const joint = await loadItem('generic/solder-joint');
    if (joint) edit(joinWires(app().history.now, joint, from, onto, at));
  };

  const pick = (t: Target | null) => {
    // While a wire is being drawn, a pin picked in a list ends it as a click in the drawing would.
    if (wiring && t?.type === 'pin' && desk.current?.finishWire([t.uid, t.pin])) return;
    setPicked(t);
  };

  const holding = holdWith(run, items, hands, setHands);
  const fingers = useRef(new Fingers());
  useEffect(() => (run ? undefined : fingers.current.liftAll()), [run]);
  /** A click in the drawing also puts the leads of the meter on pins. */
  const click = (t: Target | null) => {
    if (metering && t?.type === 'pin') {
      if (lanes) return touchLane(lanes, [t.uid, t.pin]);
      setBlackNext(false);
      return setLeads(touch(placedLeads, [t.uid, t.pin], blackNext));
    }
    if (metering && t?.type === 'wire') setClamps(clampOn(clamps, t.id));
    if (t?.type === 'pin' && writing.current) {
      const words = [...new Set(code.current?.pinsFor([t.uid, t.pin]))].slice(0, 2);
      if (words.length) setPinWords({ ...writing.current, words });
    }
    pick(t);
  };
  /** A hand on a button, a knob or a display while the power is on. */
  const hold: typeof holding = (uid, grip, at, keep, finger) => {
    setTip(null);
    // Nothing can be changed in what is over. The part is picked, so that its values can be read.
    if (film) return setPicked({ type: 'item', uid }), { move: () => undefined, up: () => undefined };
    if (!metering && window.innerWidth > 820) setPicked({ type: 'item', uid });
    return holding(uid, grip, at, keep, finger);
  };

  const save = () => {
    // A number that is still being typed counts too.
    (document.activeElement as HTMLElement | null)?.blur();
    const now = app().history.now;
    if (!now.items.length) return;
    const name = now.name || text(T.untitled);
    handOver(new Blob([writeProject({ ...now, name })], { type: 'application/json' }), `${fileName(name)}.coff`);
    markSaved(id, now);
  };

  const removePicked = () => {
    if (!current) return;
    // A piece of a part that can be picked, such as the lens of an LED, stands for the whole part, as it does for turning and cutting.
    if (current.type === 'item' || current.type === 'items' || current.type === 'symbol') edit(withoutItems(project, uidsOf(current)));
    if (current.type === 'feed') (edit(withFeed(project, current.uid, 'none')), setTip(null));
    if (current.type === 'wire') edit({ ...project, wires: project.wires.filter((w) => w.id !== current.id) });
    setPicked(null);
  };
  /** The words of the next step in each direction. */
  const [before, after] = [lane.past.at(-1), lane.future[0]];
  const undo = useMemo(() => before && tellStep(before, items), [before, items]);
  const redo = useMemo(() => after && tellStep(after, items), [after, items]);
  const openSheet = () => app().history.now.items.length > 0 && setSheet(true);
  const openLink = () => (linked.open ? void link.disconnect() : setLinking(true));
  const firstBoard = (project.items.find((i) => i.uid === (current && 'uid' in current ? current.uid : '') && items.get(i.item)?.kind === 'board') ?? project.items.find((i) => items.get(i.item)?.kind === 'board'))?.uid;
  useDeskMenu({
    project, items, run, picked: current, undo, redo, panels, side, only, tabs, front, metering, filming, networking, sound,
    onUndo: () => undoStep(),
    onRedo: () => redoStep(),
    onSave: () => save(),
    onSheet: openSheet,
    onAll: () => setPicked(itemsTarget(project.items.map((i) => i.uid))),
    onTurn: () => edit(turnItems(project, items, uidsOf(current))),
    onTwice: () => setPicked(duplicate(project, items, uidsOf(current))),
    onRemove: removePicked,
    onSwap: () => firstBoard && setSwapping(firstBoard),
    view: driving || own ? 'robot' : place ? 'scene' : solid ? 'solid' : 'flat',
    robot: !!fit || !!mine,
    onView: (to) => (to === 'flat' ? setView('flat') : goTo(to)),
    onFit: () => stage()?.fit(),
    onZoom: (by) => stage()?.zoomBy(by),
    onPlace: (to, alone, show) => (setSide(to), setOnly(alone), setFront(show), refit()),
    onMeter: (to) => to !== metering && switchMeter(to),
    power: on,
    onPower: (to) => switchOn(to),
    onRunAll: () => (run ? runTogether(run, project, items) : switchOn(true)),
    linked: linked.open,
    onLink: openLink,
  });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const low = e.key.toLowerCase();
      const act = (f: () => void) => {
        e.preventDefault();
        f();
      };
      // Inside of an editor both keys are for that: its file is always saved.
      if (host && mod && (low === 's' || low === 'p')) return;
      if (mod && low === 's') return act(save);
      if (mod && low === 'p' && !e.shiftKey && !(e.target as HTMLElement).closest('dialog')) return act(openSheet);
      if (mod && e.key === 'Enter' && !e.defaultPrevented && !(e.target as HTMLElement).closest('dialog')) return act(() => (on ? switchOn(false) : undefined, switchOn(true)));
      if (notForDesk(e)) return;
      if (mod && low === 'z') return act(() => (e.shiftKey ? redoStep() : undoStep()));
      if (mod && low === 'y') return act(() => redoStep());
      const own = run && !film && keyOf(e);
      if (own && fingers.current.press(own, () => pressedBy(own, project, items).map(({ uid, grip }) => holding(uid, grip, grip.at, false)))) return e.preventDefault();
      if (e.key === 'Escape') return act(() => (setPinWords(null), desk.current?.cancel() ? undefined : setPicked(null)));
      if (!mod && low === 'f') return act(() => stage()?.fit());
      if (!mod && low === 'e') return act(() => switchOn(!on));
      if (!mod && low === 'p') return act(() => setCoding(!coding));
      if (!mod && low === 'm') return act(() => switchMeter(!metering));
      if (!mod && low === 'b') return act(() => (setPanels({ big: !panels.big }), refit()));
      if (!mod && low === 'a' && chatReady()) return act(toggleChat);
      if (mod && low === 'a') return act(() => setPicked(itemsTarget(project.items.map((i) => i.uid))));
      if (!current) return;
      const uids = uidsOf(current);
      if (e.key === 'Delete' || e.key === 'Backspace') return act(removePicked);
      if (current.type === 'wire' && !mod) {
        // The colours in the order in which the panel shows them.
        const color = WIRE_COLORS[Number(e.key) - 1];
        if (color) return act(() => edit(painted(project, current.id, color)));
      }
      if (current.type === 'wire' || current.type === 'feed') return;
      if (mod && low === 'd') return act(() => setPicked(duplicate(project, items, uids)));
      if (!mod && low === 'r') return act(() => edit(turnItems(project, items, uids)));
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step) {
        const d = e.shiftKey ? 12.7 : 2.54;
        return act(() => edit(moveItems(project, items, uids, [step[0]! * d, step[1]! * d]), `move.${uids.join()}`));
      }
    };
    // The clipboard holds the text of a project, so parts can go to another window or into a message.
    const clip = (e: ClipboardEvent) => {
      if (notForDesk(e)) return;
      if (e.type === 'paste') {
        const words = e.clipboardData?.getData('text/plain') ?? '';
        if (!words.trimStart().startsWith('{')) return;
        e.preventDefault();
        void circuitIn(words).then(
          (copy) => {
            const { project: all, copy: named } = bringChips(app().history.now, copy);
            const { project, uids } = withCopy(all, named, withChips(app().items, all));
            if (!uids.length) return;
            edit(project);
            setPicked(itemsTarget(uids));
            requestAnimationFrame(() => (desk.current ?? world.current)?.fit());
          },
          () => undefined,
        );
        return;
      }
      const uids = uidsOf(current);
      if (!uids.length || !getSelection()?.isCollapsed) return;
      e.preventDefault();
      e.clipboardData?.setData('text/plain', writeProject(onlyItems(project, uids)));
      if (e.type === 'cut') (edit(withoutItems(project, uids)), setPicked(null));
    };
    const clips = ['copy', 'cut', 'paste'] as const;
    const lift = (e: KeyboardEvent) => fingers.current.lift(keyName(e.key));
    const liftAll = () => fingers.current.liftAll();
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', lift);
    window.addEventListener('blur', liftAll);
    for (const c of clips) window.addEventListener(c, clip);
    return () => {
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', lift);
      window.removeEventListener('blur', liftAll);
      for (const c of clips) window.removeEventListener(c, clip);
    };
  });

  const show = (target: Target | null, x: number, y: number, grip?: Grip) => {
    const placed = target && 'uid' in target ? project.items.find((i) => i.uid === target.uid) : undefined;
    const item = placed && items.get(placed.item);
    if (item && grip) {
      const [title, note] = GRIPS[grip.does];
      const key = placed.keys?.[grip.hand];
      return setTip({ x, y, title: grip.label ?? text(title), note: key ? text(K.key).replace('{}', keyText(key, text)) : note ? text(note) : '' });
    }
    if (item && target?.type === 'feed') return setTip({ x, y, title: text(FEED.names[feedOf(project, items, placed)]), note: text(FEED.notes[feedOf(project, items, placed)]) });
    if (!item || (target?.type !== 'pin' && target?.type !== 'symbol')) return setTip(null);
    if (target.type === 'pin') {
      const pin = item.pins.find((p) => p.id === target.pin);
      return setTip(pin && item.category !== 'breadboard' ? { x, y, title: pin.id, note: (pin.functions ?? []).slice(0, 3).join(' · ') } : null);
    }
    const shape = item.drawing.find((s) => s.id === target.id);
    setTip(shape?.title ? { x, y, title: text(shape.title), note: '' } : null);
  };

  const drawing = (
    <DeskView map cables pulled={pulled} desk={desk} project={project} items={items} picked={current} pointed={pointed} flashed={flashed} live={live} probes={probes} fitKey={`${id}${ready}`} onPick={click} onHold={hold} onJoin={(...what) => void join(...what)} onEdit={(p) => edit(p)} onHover={(t, x, y, grip) => show(t, x, y, linked.open ? undefined : grip)} onWiring={(f) => setWiring(!!f)} wireFrom={wireFrom} onWireStarted={() => setWireFrom(null)} />
  );

  return (
    <LinkScope project={project} items={items} onShow={(t) => ((driving || place) && setView('flat'), setFlashed(t))} onTake={(e) => void take(e, null)}>
      <div className={`desk ${panels.values ? '' : 'no-info'} ${coding ? `coding ${tabs ? `in-tabs front-${front}` : plan.shape} ${whole ? 'only' : ''}` : shelf ? '' : 'no-shelf'} ${chatting ? 'chatting' : ''}`} style={{ '--code': `${plan.code}px`, ...(panels.shelf && { '--shelf-w': `min(${panels.shelf}px, 30vw)` }), ...(panels.info && { '--info-w': `min(${panels.info}px, 40vw)` }), ...(panels.low && { '--low-h': `min(${panels.low}px, 60%)` }) } as CSSProperties}>
        <div className="toolbar" role="toolbar">
          <Button look="plain" icon="panel" label={text(T.parts)} aria-pressed={shelf} onClick={() => setShelf(!shelf)} />
          <input className="title" aria-label={text(T.projectName)} placeholder={text(T.untitled)} value={project.name} onChange={(e) => edit({ ...project, name: e.target.value }, 'name')} />
          <FollowMark onFilled={fitSoon} />
          <Button look="plain" icon="undo" label={`${text(undo ? filledWith(M.willUndo, undo) : T.undo)} (${MOD}Z)`} disabled={!undo} onClick={() => undoStep()} />
          <Button look="plain" icon="redo" label={`${text(redo ? filledWith(M.willRedo, redo) : T.redo)} (${MOD}Y)`} disabled={!redo} onClick={() => redoStep()} />
          <Steps disabled={!undo && !redo} tell={() => [{ ...toldOf(lane, items), onGo: (by) => (by < 0 ? undoStep('circuit', -by) : redoStep('circuit', by)) }]} />
          <div className="switch" role="group">
            <button type="button" aria-pressed={!solid && !driving && !place && !own} onClick={() => setView('flat')}>
              {text(T.flat)}
            </button>
            <button type="button" aria-pressed={solid} onClick={() => goTo('solid')}>
              {text(T.solid)}
            </button>
            {(fit || mine) && (
              <button type="button" aria-pressed={driving || !!own} title={text(mine ? W.hint : R.hint)} onClick={() => goTo('robot')}>
                {text(mine ? W.short : R.robot)}
              </button>
            )}
            {project.items.length > 0 && (
              <button type="button" aria-pressed={!!place} title={text(S.hint)} onClick={() => goTo('scene')}>
                {text(S.scene)}
              </button>
            )}
          </div>
          <button type="button" className="toggle program-toggle" aria-pressed={coding} title={text(T.programHintKey)} onClick={() => setCoding(!coding)}>
            <Icon name="code" />
            {text(T.program)}
          </button>
          <button type="button" className="toggle" aria-pressed={on} title={text(T.powerHint)} onClick={() => switchOn(!on)}>
            <Icon name="bolt" />
            {text(T.powerOn)}
          </button>
          {!linked.open && <SourceName project={project} items={items} onShow={(t) => ((driving || place) && setView('flat'), setFlashed(t))} />}
          <SoundSwitch run={run} />
          <button type="button" className="toggle meter-toggle" aria-pressed={metering} title={text(T.meterHint)} onClick={() => switchMeter(!metering)}>
            <Icon name="probe" />
            {text(T.meter)}
          </button>
          {/* All three stand in the menu. What goes on right now can be ended here. */}
          {!linked.open && filming && <FilmToggle />}
          {!linked.open && networking && <NetworkToggle />}
          {linked.open && <LinkToggle open onOpen={() => setLinking(true)} />}
          <LoadToggle />
          <ChatToggle />
          <Button look="plain" icon="panel" className="info-toggle" label={text(P.info)} aria-pressed={panels.values} onClick={() => (setPanels({ values: !panels.values }), refit())} />
        </div>
        {shelf && <Shelf onTake={(e, at) => void take(e, at)} />}
        {shelf && <PanelBorder panel="shelf" onDone={refit} />}
        {panels.values && !(chatting && width < 900) && <PanelBorder key={low ? 'low' : 'info'} panel={low ? 'low' : 'info'} onDone={refit} />}
        {tabs && (
          <div className="code-tabs switch" role="group">
            <button type="button" aria-pressed={front === 'code'} onClick={() => setFront('code')}>
              {text(T.program)}
            </button>
            <button type="button" aria-pressed={front === 'drawing'} onClick={() => setFront('drawing')}>
              {text(CODE.drawing)}
            </button>
          </div>
        )}
        {coding && !tabs && !only && (
          <Divider
            way="x"
            label={text(CODE.divider)}
            hint={text(CODE.dividerHint)}
            value={(plan.code / wide) * 100}
            onDrag={(x) => setRoom({ share: shareAt(x, wide, roomy) })}
            onStep={(way) => setRoom({ share: shareAt(plan.code + way * 24, wide, roomy) })}
            onReset={() => setRoom({ share: USUAL.share })}
            onDone={refit}
          />
        )}
        {met.current && chip !== undefined && (
          <ChipPane
            key={`${id}/${chip}`}
            project={project}
            items={items}
            run={run}
            name={chip}
            picked={current && 'uid' in current ? current.uid : undefined}
            onPower={switchOn}
            onClose={(board) => {
              openChip(null);
              if (board) setPicked({ type: 'item', uid: board });
              else if (!project.items.some((i) => i.code)) setCoding(false);
            }}
          />
        )}
        {met.current && chip === undefined && (
          <CodePane
            handle={code}
            project={project}
            items={items}
            run={run}
            picked={current && 'uid' in current ? current.uid : undefined}
            onCode={(uid, code) => {
              // The editor speaks a moment after the last key. The desk may be another one by then.
              const { history, id: open } = app();
              if (open === id) edit({ ...history.now, items: history.now.items.map((i) => (i.uid === uid ? { ...i, code } : i)) }, `code.${uid}`);
            }}
            onLanguage={(uid, language, code) => {
              const { now } = app().history;
              edit({ ...now, items: now.items.map((i) => (i.uid === uid ? withLanguage({ ...i, code }, language) : i)) });
            }}
            onSwap={setSwapping}
            onPower={switchOn}
            onClose={() => setCoding(false)}
            onShow={(ends) => setFlashed(ends.map(([uid, pin]): Target => (pin ? { type: 'pin', uid, pin } : { type: 'item', uid })))}
            only={whole}
            onOnly={tabs ? undefined : setOnly}
            blocks={blocks}
            onBlocks={setBlocks}
          />
        )}
        <div className={`stage ${(driving || own) && twin ? 'besides' : ''} ${linked.open ? 'linked' : metering ? 'metering' : filming ? 'filming' : networking ? 'networking' : ''}`} onPointerLeave={() => setTip(null)}
          onPointerDownCapture={(e) => {
            if ((e.target as Element).closest('.pin-words')) return;
            const box = e.currentTarget.getBoundingClientRect();
            writing.current = document.activeElement?.closest('.cm-editor') ? { x: e.clientX - box.left, y: e.clientY - box.top } : null;
            setPinWords(null);
          }}
        >
          {driving && robot ? (
            <RobotView {...robot} floor={floor} picked={current} onPick={setPicked} beside={twin} onBeside={setTwin} />
          ) : own ? (
            <OwnWorldView {...own} beside={twin} onBeside={setTwin} />
          ) : place ? (
            <SceneView key={id} {...place} real={linked.open} picked={current} onPick={setPicked} onHold={hold} />
          ) : solid ? (
            <WorldView world={world} project={project} items={items} pulled={pulled} picked={current} flashed={flashed} live={live} onPick={click} onHold={hold} />
          ) : (
            drawing
          )}
          {(driving || own) && twin && <div className="twin">{drawing}</div>}
          {!project.items.length && (
            <div className="empty">
              <strong>{text(T.emptyDesk)}</strong>
              {text(T.emptyDeskText)}
            </div>
          )}
          {solved && (solved.short ? <p className="ribbon short">{text(T.powerShort).replace('{}', solved.short.pin)}</p> : off ? <p className="ribbon">{`${text(nameOf(off, items.get(off.item)!))} ${text(FEED.off)}`}</p> : ribbon && <p className="ribbon">{text(ribbon).replace('{}', String(Math.max(1, Math.round(run!.speed * 100))))}</p>)}
          {linked.open && <LinkRibbon match={linked.match} />}
          {wiring && <p className="ribbon low">{text(T.wiringHint)}</p>}
          <div className="zoom">
            <Button look="plain" icon="plus" label={text(T.zoomIn)} onClick={() => stage()?.zoomBy(1.4)} />
            <Button look="plain" icon="minus" label={text(T.zoomOut)} onClick={() => stage()?.zoomBy(1 / 1.4)} />
            <Button look="plain" icon="fit" label={`${text(T.fit)} (F)`} onClick={() => stage()?.fit()} />
          </div>
          {metering && run && <Meter run={run} leads={placedLeads} project={project} items={items} blackNext={blackNext} setBlackNext={setBlackNext} setLeads={setLeads} clamps={clamps} setClamps={setClamps} onClose={() => switchMeter(false)} />}
          {filming && !metering && !linked.open && <Films key={id} id={id} project={project} items={items} run={run} picked={current && 'uid' in current ? current.uid : undefined} onPower={() => (switchOn(true), hasSource(project, items))} />}
          {networking && !metering && !filming && !linked.open && <Network project={project} items={items} run={run} onPower={() => switchOn(true)} onTake={(e) => void take(e, null)} />}
          {linked.open && <LinkPane id={id} linked={linked} onSteps={() => setLinking(true)} onTake={(e) => void take(e, null)} onShow={(t) => ((driving || place) && setView('flat'), setFlashed(t))} />}
          {tip && view === 'flat' && !wiring && !pinWords && (
            <div className="tip" style={{ left: tip.x, top: tip.y }}>
              <strong>{tip.title}</strong>
              {tip.note && <span>{tip.note}</span>}
            </div>
          )}
          {pinWords && (
            <div className="pin-words" style={{ left: `min(${pinWords.x}px, 100% - 190px)`, top: `min(${pinWords.y}px, 100% - ${pinWords.words.length * 38 + 24}px)` }}>
              {pinWords.words.map((words) => (
                <button key={words} type="button" onClick={() => (code.current?.write(words), setPinWords(null))}>
                  <Icon name="code" size={16} />
                  {text(CODE.insert).replace('{}', words)}
                </button>
              ))}
            </div>
          )}
        </div>
        {without && <NoSource project={project} items={items} onAdd={(e) => void take(e, null)} onReady={() => (setOn(true), fitSoon())} onClose={() => setWithout(false)} />}
        <ModelWindow onTake={(e) => void take(e, null)} />
        {chips.asking && <ChipDialog onTake={(e) => void take(e, null)} onClose={() => askChip(false)} />}
        {sheet && <SheetDialog project={project} items={items} onClose={() => setSheet(false)} />}
        {swapping && project.items.some((i) => i.uid === swapping) && (
          <SwapDialog
            project={project}
            items={items}
            uid={swapping}
            onClose={() => setSwapping(null)}
            onSwap={(next) => {
              edit(next);
              setPicked({ type: 'item', uid: swapping });
              requestAnimationFrame(() => stage()?.fit());
            }}
          />
        )}
        {linking && <LinkDialog usual={speedIn(project)} inPython={linking === 'python' || project.items.some((i) => languageOf(items.get(i.item), i.language) === 'python' && !runsLinux(items.get(i.item)))} pi={project.items.some((i) => runsLinux(items.get(i.item)))} servo={project.items.some((i) => items.get(i.item)?.works?.as.startsWith('servo'))} onClose={() => setLinking(false)} />}
        <Inspector project={project} items={items} picked={current} onPick={pick} onPoint={setPointed} onWire={(e) => (setView('flat'), setWireFrom(e))} onSwap={setSwapping} onNew={fitSoon} power={power} linked={linked.open}>
          {driving && robot && <RobotPanel {...robot} onPick={(uid) => setPicked({ type: 'item', uid })} onLeave={leaveRobot} />}
          {own && <OwnWorldPanel {...own} id={id} real={linked.open} onLeave={() => (fit ? setDrive({ world: undefined }) : leaveRobot())} />}
          {place && <ScenePanel {...place} real={linked.open} onPick={(uid) => setPicked({ type: 'item', uid })} onLeave={leaveRobot} />}
          {(driving || place) && !linked.open && <OwnWorldEntry onStart={() => (edit({ ...swapWorld(project, items, aside.current, 'drive'), drive: { place: 'room', ...project.drive, world: { code: firstWorld(project, items, app().lang) } } }), setView('robot'))} />}
        </Inspector>
        {chatting && (
          <Suspense fallback={<section className="chat" />}>
            <Chat picked={current && 'uid' in current ? current.uid : undefined} onShow={(t) => ((driving || place) && setView('flat'), setFlashed(t))} onBuilt={fitSoon} />
          </Suspense>
        )}
      </div>
    </LinkScope>
  );
}
