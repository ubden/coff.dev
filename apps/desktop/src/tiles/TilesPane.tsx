import './tiles.css';
import type { End } from '@coff/project';
import { boardOf } from '@coff/sketch';
import { givesOf, offered, read, sites, tileAt, type Kind, type Speech, type Step, type Tile, type Tree } from '@coff/tiles';
import { startTransition, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent, type PointerEvent as Press, type Ref, type RefObject } from 'react';
import { difference, lineAt } from '../code/cm-edit.ts';
import type { Finding } from '../code/cm-findings.ts';
import type { Place } from '../code/types.ts';
import { Button } from '../parts/Button.tsx';
import type { EditorHandle } from '../parts/Editor.tsx';
import { Icon } from '../parts/Icon.tsx';
import { app, say, useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { askAt, askNote, askText, type Ask } from './ask.ts';
import { carry, type Goal, type Hand } from './carry.ts';
import { fetchPieces, isElsewhere, kindsOnDesk, partOf, readyPieces, weaveNeeds } from './desk-kinds.ts';
import { drawerOf, type Drawer } from './drawers.ts';
import { Fill } from './Fill.tsx';
import { Finder, Marks } from './finder.ts';
import { hereOn, readyFor } from './here.ts';
import { follow, isFull, newPiece, remember, setLoose, setMine, useLoose, useMine, type Mine } from './loose.ts';
import { pinAt, pinFor, pinRows, pinWords } from './pins.ts';
import { NameField, Shelf } from './Shelf.tsx';
import { TILES } from './texts-tiles.ts';
import { troubleOn } from './sound.ts';
import { TilesBar } from './TilesBar.tsx';
import { Alone, Lines, NOTHING_TOLD, type Look, type Told } from './TileView.tsx';
import { act, actAll, add, begin, carried, changesIn, drop, foldsAfter, handOfRun, keptOf, leftOf, rename, sheetsOf, tileOnLine, topPlace, type After, type Refused, type State, type Ways } from './work.ts';
import { atOf, fieldWords, lineOfTile, liveWords, nextPocket, nextRow, offersFor, placeFor, PROGRAM, pulledWith, rowsOf, runOf, saidOf, settle, spotOf, standOf, tilesOfRun, walk, type Run, type Sheet, type Spot } from './walk.ts';

/** The window in which a program is put together from blocks. The text of the program stays the only source: this is another way to look at it, and every step writes its few letters through the editor, so undo, the marks in the text and everything else go on as before. */

export interface TilesHandle {
  /** Chooses the block at this letter and brings it into sight. */
  go: (letter: number) => void;
  /** The same, while somebody writes in the text beside it. */
  cursor: (letter: number) => void;
}

interface Props {
  /** The name of the program, as the editor knows it. */
  name: string;
  value: string;
  speech: Speech;
  place: Place;
  editor: RefObject<EditorHandle | null>;
  handle: Ref<TilesHandle>;
  checked: { source: string; findings: readonly Finding[] };
  stops: readonly number[];
  settle: (line: number) => number | undefined;
  /** The line that the program stands in front of. */
  here: number | undefined;
  /** What the variables hold, while the program runs. */
  values: (() => readonly { name: string; value: string }[]) | undefined;
  /** What a new program begins with. */
  starter: string;
  /** Used as long as the editor is not there yet. */
  onChange: (code: string) => void;
  onShow: (ends: readonly End[]) => void;
  /** The text stands beside the blocks. */
  isBeside: boolean;
  onText: (letter: number) => void;
}

/** Below this many pixels the shelf comes up from below. */
const NARROW = 640;
const ZOOM = { least: 0.6, most: 1.8, step: 0.1, key: 'coff.tiles-zoom' };
const zoomIn = (n: number): number => (Number.isFinite(n) ? Math.round(Math.max(ZOOM.least, Math.min(ZOOM.most, n)) * 100) / 100 : 1);
let lastWidth = 640;
/** So many lines of each block are drawn first. */
const FEW = 16;
/** So far a pointer goes before it pulls, and so long a finger rests before it lifts. */
const PULL = { mouse: 5, finger: 10, rest: 350 };
/** Values that are only typed. Pulling one of them pulls the block that it is in. */
const TYPED = ['number', 'text', 'letter', 'level', 'truth'];

interface Pick {
  /** What the places are counted in. */
  tree: Tree;
  spot?: Spot | undefined;
  /** So many lines more, upwards when it is less than nothing. */
  more: number;
  folded: ReadonlySet<Spot>;
}
/** A place on the shelf that waits for a block. */
interface Goes {
  below?: true;
  /** Only what fits into the blank that is chosen. */
  only?: true;
}

export function TilesPane(props: Props) {
  const { name, value, speech, place, editor, handle, checked, stops, here, values, starter, isBeside, onShow } = props;
  const text = useText();
  const lang = useApp((s) => s.lang);
  const key = `${name}.${speech === 'arduino' ? 'c' : 'py'}`;
  const loose = useLoose(key);
  const mine = useMine();
  const [pieces, setPieces] = useState(readyPieces);
  useEffect(() => void fetchPieces().then(() => setPieces(readyPieces())), []);
  const kinds = kindsOnDesk(value, place, lang, pieces);

  // ---- The program as blocks
  const last = useRef<Tree>(undefined);
  const treeOf = (source: string): Tree => {
    const l = last.current;
    if (l?.text === source && l.speech === speech && KINDS.get(l) === kinds) return l;
    const tree = read(source, speech, kinds);
    KINDS.set(tree, kinds);
    return (last.current = tree);
  };
  const tree = treeOf(value);
  const state = useMemo((): State => ({ tree, loose }), [tree, loose]);
  const sheets = useMemo(() => sheetsOf(state), [state]);
  const isHere = useMemo(() => hereOn(place), [place.item, place.language]);
  const all = useMemo(() => offered(tree, boardOf(place.item)?.chip.family, isHere), [tree, place.item, isHere]);

  const [kept, setPick] = useState<Pick>({ tree, more: 0, folded: new Set() });
  let pick = kept;
  if (kept.tree !== tree) setPick((pick = after(kept, tree, sheets)));
  const { spot, more, folded } = pick;
  const [fill, setFill] = useState<{ ask: Ask; at: DOMRect; typed?: string | undefined; isTouch: boolean }>();
  const [goes, setGoes] = useState<Goes>({});
  const [drawer, setDrawer] = useState<Drawer>(() => (all.some((k) => drawerOf(k) === 'parts') ? 'parts' : 'events'));
  const [query, setQuery] = useState('');
  const [isOpen, setOpen] = useState(false);
  const [naming, setNaming] = useState(false);
  const [said, setSaid] = useState('');
  /** What was said about the last step. It goes with the next one: an old reason only confuses, and an old “undo” would take too much back. */
  const spoke = useRef<{ tr: string; en: string }>(undefined);
  const notify: typeof say = (words, act) => {
    spoke.current = words ?? undefined;
    say(words, act);
  };
  const hush = (): void => {
    setBlamed(undefined);
    if (spoke.current && app().notice?.text === spoke.current) say(null);
    spoke.current = undefined;
  };
  /** The block that a step could not be done for. */
  const [blamed, setBlamed] = useState<{ tree: Tree; spot: Spot }>();
  const [zoom, setZoom] = useState(() => zoomIn(Number(localStorage.getItem(ZOOM.key) ?? 1)));
  const [isNarrow, setNarrow] = useState(false);
  /** In a long program what can be seen at once comes first, and the rest right behind it. */
  const [few, setFew] = useState(() => (sites(tree).size > 250 ? FEW : undefined));
  useEffect(() => startTransition(() => setFew(undefined)), []);

  const frame = useRef<HTMLElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const ground = useRef<HTMLDivElement>(null);
  const finder = useRef<Finder>(undefined);
  finder.current ??= new Finder(() => ground.current);
  const marks = useRef(new Marks());
  const was = useRef(tree);
  /** The tree that a step of this window has made. */
  const own = useRef<Tree>(undefined);
  /** What brings the chosen block into sight after the next drawing. */
  const bring = useRef(false);
  /** A hand let something go: the click behind it means nothing. */
  const dragged = useRef(false);
  const lifted = useRef<{ end: () => void }>(undefined);

  const at = spot === undefined ? undefined : atOf(spot);
  const sheet = at && sheets.find((s) => s.id === at.sheet);
  const tile = at && sheet && sites(sheet.tree).get(at.tile)?.tile;
  const line = tile && sites(sheet!.tree).get(lineOfTile(tile.id))?.tile;
  const run: Run | undefined = tile && (at.field === undefined ? runOf(sheet!.tree, tile.id, more) : { first: tile.id, count: 1 });

  const ways: Ways = { lang, weave: (source, needs) => weaveNeeds(source, needs, place), trouble: troubleOn(place) };
  const choose = (spot: Spot | undefined, more = 0, show = true): void => {
    bring.current = show;
    setPick((now) => ({ ...now, spot, more }));
  };
  const focus = (): void => area.current?.focus({ preventScroll: true });

  // ---- Steps

  /** Writes what a step has made. False: it could not be done, and nothing was changed. */
  const commit = (next: After | Refused, words?: { tr: string; en: string }): boolean => {
    if (next.why) {
      notify(next.why);
      setSaid(text(next.why));
      if (next.at !== undefined && at) {
        // Somebody who never looks at the text knows no line 10: the block itself is shown.
        const id = tileAt(tree, next.at)?.id;
        if (id) setBlamed({ tree, spot: spotOf({ sheet: PROGRAM, tile: lineOfTile(id) }) });
      }
      return false;
    }
    if (!setLoose(key, next.loose)) return notify(TILES.besideFull), false;
    hush();
    if (next.changes.length) {
      remember(key, tree.text, next.tree.text, loose, next.loose);
      KINDS.set(next.tree, kinds);
      last.current = own.current = next.tree;
      if (editor.current) editor.current.put({ changes: [...next.changes] }, tree.text);
      else props.onChange(next.tree.text);
    } else if (next.loose.length < loose.length) {
      // The undo of the program knows nothing about it.
      notify(TILES.done.removed, { label: T.undo, run: () => (setLoose(key, loose), say(null)) });
    }
    const done = sheetsOf(next);
    bring.current = true;
    setPick({ tree: next.tree, spot: next.chosen ?? settle(done, run && spotOf({ sheet: at!.sheet, tile: run.first })), more: (next.count ?? 1) - 1, folded: foldsAfter(tree, next.tree, next.changes, folded) });
    if (words) setSaid(text(words));
    // The button that did it can be gone with the last block. The keys do not fall out of the blocks with it.
    if (frame.current?.contains(document.activeElement)) requestAnimationFrame(() => document.activeElement === document.body && focus());
    return true;
  };
  /** What was typed in the text a moment ago counts. True: these are the blocks that one sees. */
  const isFresh = (): boolean => (editor.current?.flush() ?? value) === tree.text;
  const step = (one: Step, words?: { tr: string; en: string }): boolean => !!at && isFresh() && commit(act(state, at.sheet, one, ways), words);
  const removeRun = (): void => {
    if (!run || !at) return;
    if (at.field !== undefined) return void (/\.\d+$/.test(at.field) && step({ do: 'set', tile: at.tile, field: at.field, to: '' }, TILES.done.removed));
    step({ do: 'remove', tile: run.first, count: run.count }, TILES.done.removed);
  };
  const putAside = (): void => void (run && at && isFresh() && handNow() && commit(drop(state, handNow()!, 'beside', ways), TILES.done.aside));
  const handNow = (): Hand | undefined => run && sheet && at?.field === undefined ? handOfRun(sheet, run, tile!.shape === 'value' ? givesOf(sheet.tree, tile!) : undefined) : undefined;
  const undo = (back: boolean): void => {
    if (!editor.current) return;
    hush();
    back ? editor.current.undo() : editor.current.redo();
    // The editor waits a little for more letters. Here none are typed, and the blocks would only be late.
    editor.current.flush();
    setSaid(text(back ? TILES.done.undone : TILES.done.redone));
  };
  const toggleFold = (id: Spot, fold = !folded.has(id)): void => {
    setPick((now) => {
      const next = new Set(now.folded);
      fold ? next.add(id) : next.delete(id);
      return { ...now, folded: next, ...(fold && { spot: id, more: 0 }) };
    });
  };
  const stopAt = (id: string): void => {
    if (at?.sheet !== PROGRAM) return;
    const to = props.settle(lineAt(tree.text, sites(tree).get(lineOfTile(id))!.tile.from));
    if (to !== undefined) editor.current?.stop(to);
  };
  const asideNow = (kind: Kind): Record<string, string> => {
    const out = readyFor(tree, kind, isHere);
    for (const [name, blank] of Object.entries(kind.blanks ?? {})) {
      const pin = blank.is === 'value' && blank.pin ? pinFor(tree.text, place, blank.pin, kind.shape === 'value') : undefined;
      if (pin !== undefined) out[name] = pin;
    }
    return out;
  };

  // ---- New blocks

  const below = goes.below ?? false;
  const goal = (hand: Hand): Exclude<Goal, 'bin'> => {
    if (sheet && at) {
      // Below all of them when several are chosen, such as those that one block of the shelf has brought.
      const last = run && run.count > 1 && hand.shape !== 'value' ? tilesOfRun(sheet.tree, run).at(-1) : undefined;
      const to = placeFor(sheet, last ? { sheet: sheet.id, tile: last.id } : at, hand.code, hand.shape, hand.gives, below || !!last);
      if (to) return { sheet: sheet.id, place: to };
    }
    // A value has no place of its own. Lines find one in the program.
    const to = hand.shape === 'value' ? undefined : placeFor(sheets[0]!, undefined, hand.code, hand.shape);
    return to ? { sheet: PROGRAM, place: to } : 'beside';
  };
  const withPins = (hand: Hand): Hand => (hand.kind ? { ...hand, fields: { ...asideNow(hand.kind), ...hand.fields } } : hand);
  const pickNew = (hand: Hand, isByKeys: boolean): void => {
    if (dragged.current || !isFresh()) return;
    const full = withPins(hand);
    const to = goal(full);
    const done = full.kind ? add(state, full.kind, full.fields, full.code, to, ways) : drop(state, full, to, ways);
    if (!commit(done, to === 'beside' ? TILES.done.aside : TILES.done.added)) return;
    setGoes({});
    if (isNarrow || isByKeys || goes.only || goes.below) {
      setOpen(false);
      setQuery('');
      requestAnimationFrame(focus);
    }
  };
  const newVariable = (name: string): boolean => {
    const kind = all.find((k) => drawerOf(k) === 'data' && Object.values(k.blanks ?? {}).some((b) => b.is === 'new'));
    const blank = Object.entries(kind?.blanks ?? {}).find(([, b]) => b.is === 'new')?.[0];
    return !!kind && !!blank && isFresh() && commit(act(state, PROGRAM, { do: 'insert', kind: kind.id, fields: { [blank]: name }, at: topPlace(tree) }, ways), TILES.done.added);
  };
  const forget = (name: string): void => {
    const made = tree.names.find((n) => n.name === name);
    const tile = made && tileAt(tree, made.from);
    if (tile) commit(act(state, PROGRAM, { do: 'remove', tile: lineOfTile(tile.id) }, ways), TILES.done.removed);
    setFill(undefined);
  };
  /** Opens the shelf for the place that is chosen. */
  const openShelf = (goes: Goes = {}, words = ''): void => {
    setGoes(goes);
    setQuery(words);
    setOpen(true);
    requestAnimationFrame(() => {
      // On a phone the search would bring up the keys of the screen, over the blocks.
      if (!words && matchMedia('(pointer: coarse)').matches) return frame.current?.querySelector<HTMLElement>('.shelf-drawers [aria-selected=true]')?.focus();
      const field = frame.current?.querySelector<HTMLInputElement>('.tiles-shelf input[type=search]');
      field?.focus();
      field?.setSelectionRange(words.length, words.length);
    });
  };
  const only = goes.only && at && sheet && tile ? blankAt(sheet, tile, at.field) : undefined;
  const shown = useMemo(() => (only ? all.filter((k) => k.shape === 'value' && offersFor(only, k.gives, speech)) : all), [all, only, speech]);
  // For a blank the parts of the desk come first: that is what most people look for.
  useEffect(() => {
    if (only && shown.some((k) => drawerOf(k) === 'parts' && !k.offer && !isElsewhere(k, tree))) setDrawer('parts');
  }, [goes]);

  // ---- Filling in

  const boxOf = (spot: Spot): DOMRect | undefined => {
    const box = finder.current!.box(spot);
    return (box?.querySelector(':scope > .tl > .tl-head') ?? box)?.getBoundingClientRect();
  };
  const openFill = (ask: Ask | undefined, isTouch = false, typed?: string): boolean => {
    const rect = ask && boxOf(ask.spot);
    if (!ask || !rect) return false;
    setFill({ ask, at: rect, typed, isTouch });
    return true;
  };
  const fillSteps = (steps: readonly Step[]): boolean => {
    const { sheet: on } = fill!.ask;
    if (!isFresh()) return true;
    const [first] = steps;
    return commit(first?.do === 'rename' ? rename(state, on.id, first, ways) : actAll(state, on.id, steps, ways));
  };

  // ---- Mistakes at their blocks

  const told = useMemo(() => tell(tree, checked), [tree, checked]);
  const now = useRef({ checked, editor });
  now.current = { checked, editor };
  const fix = useCallback<NonNullable<Look['fix']>>((f, which) => now.current.editor.current?.put(f.fixes[which]!.edit, now.current.checked.source), []);
  const pinMap = useRef<ReadonlyMap<string, string>>(new Map());
  const pins = pinWords(tree.text, place, lang);
  if (JSON.stringify([...pins]) !== JSON.stringify([...pinMap.current])) pinMap.current = pins;
  const look = useMemo((): Look => ({ lang, pins: pinMap.current, fix }), [lang, pinMap.current, fix]);

  // ---- After each drawing

  const placeWords = (sheet: Sheet, tile: Tile): string => {
    const stand = standOf(sheet, tile, lang);
    const short = stand.around && stand.around.length > 60 ? `${stand.around.slice(0, 60)}…` : stand.around;
    const around = short !== undefined ? text(stand.isValue ? TILES.inBlank : TILES.inBlock).replace('{}', short) : sheet.id === PROGRAM ? '' : text(TILES.aside);
    return [around, !stand.isValue && text(TILES.ofAll).replace('{n}', String(stand.number)).replace('{of}', String(stand.of))].filter(Boolean).join(', ');
  };
  /** The sentence of a place, and where it is: what a screen reader says and what stands below the blocks. */
  const words = (spot: Spot): string => {
    const to = atOf(spot);
    const sheet = sheets.find((s) => s.id === to.sheet);
    const tile = sheet && sites(sheet.tree).get(to.tile)?.tile;
    if (!tile) return '';
    const sentence = saidOf(sheet.tree, tile, lang);
    if (to.hollow) return text(TILES.hollowIn).replace('{}', sentence);
    if (to.field !== undefined) return `${fieldWords(sheet.tree, tile, to.field, lang) || text(TILES.blank)}, ${text(TILES.inBlank).replace('{}', sentence)}`;
    return [sentence, placeWords(sheet, tile), folded.has(spot) && text(TILES.foldedNow), stopped.includes(spot) && text(TILES.stopped), more && run && text(TILES.marked).replace('{}', String(run.count)), ...(to.sheet === PROGRAM ? (told.own.get(tile.id) ?? []).map((f) => text(f.text)) : [])].filter(Boolean).join(', ');
  };
  const stopped = useMemo(() => stops.flatMap((l) => tileOnLine(tree, l) ?? []).map((tile) => spotOf({ sheet: PROGRAM, tile })), [stops, tree]);
  const running = useMemo(() => (here === undefined ? undefined : tileOnLine(tree, here)), [here, tree]);
  const drawn = useRef<readonly unknown[]>([]);
  const named = useRef<HTMLElement>(undefined);
  useLayoutEffect(() => {
    const seen = [sheets, told, look, few];
    if (seen.some((s, i) => s !== drawn.current[i])) finder.current!.forget();
    drawn.current = seen;
    const marked = run && run.count > 1 && sheet ? tilesOfRun(sheet.tree, run).map((t) => spotOf({ sheet: sheet.id, tile: t.id })) : [];
    marks.current.paint(finder.current!, [
      ...(spot !== undefined ? [[spot, 'chosen'] as const] : []),
      ...marked.map((s) => [s, 'marked'] as const),
      ...(blamed?.tree === tree ? [[blamed.spot, 'blamed'] as const] : []),
      ...stopped.map((s) => [s, 'stop'] as const),
      ...[...folded].map((s) => [s, 'fold'] as const),
      ...(running !== undefined ? [[spotOf({ sheet: PROGRAM, tile: running }), 'here'] as const] : []),
    ]);
    const box = spot === undefined ? undefined : finder.current!.box(spot);
    if (named.current && named.current !== box) {
      named.current.removeAttribute('id');
      named.current.removeAttribute('aria-label');
      named.current.removeAttribute('aria-selected');
    }
    named.current = box;
    if (box) {
      box.id = 'tile-chosen';
      box.setAttribute('aria-label', words(spot!));
      box.setAttribute('aria-selected', 'true');
      area.current!.setAttribute('aria-activedescendant', box.id);
      if (bring.current) (box.querySelector(':scope > .tl > .tl-head') ?? box).scrollIntoView({ block: 'nearest', inline: 'nearest' });
    } else area.current!.removeAttribute('aria-activedescendant');
    bring.current = false;
  });
  useEffect(() => {
    const box = blamed && finder.current!.box(blamed.spot);
    if (box) (box.querySelector(':scope > .tl > .tl-head') ?? box).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [blamed]);
  // The step that the program has come to is in sight while it stands still.
  useEffect(() => {
    if (running !== undefined && !values) return;
    const box = running !== undefined && finder.current!.box(spotOf({ sheet: PROGRAM, tile: running }));
    if (box) (box.querySelector(':scope > .tl > .tl-head') ?? box).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [running]);
  // Undo and redo of the program take along what lay beside it.
  useLayoutEffect(() => {
    if (was.current !== tree && own.current?.text !== tree.text && was.current.speech === tree.speech) follow(key, was.current.text, tree.text);
    was.current = tree;
  }, [tree]);

  // ---- The text beside it

  const fromText = useRef(false);
  const span = isBeside && at?.sheet === PROGRAM && tile && run && !fromText.current ? { from: tile.shape === 'value' ? tile.from : tilesOfRun(tree, run)[0]!.from, to: tile.shape === 'value' ? tile.to : tilesOfRun(tree, run).at(-1)!.to } : undefined;
  useEffect(() => {
    editor.current?.light(span);
  }, [span?.from, span?.to, tree, isBeside]);
  useEffect(() => () => editor.current?.light(undefined), []);
  const cursor = useRef<number>(undefined);
  const chooseAt = (letter: number): void => {
    const id = tileAt(tree, letter)?.id;
    if (id !== undefined) choose(spotOf({ sheet: PROGRAM, tile: lineOfTile(id) }));
  };
  useEffect(() => {
    if (fromText.current && cursor.current !== undefined) chooseAt(cursor.current);
  }, [tree]);
  useImperativeHandle(handle, () => ({
    go: (letter) => {
      fromText.current = false;
      chooseAt(letter);
      focus();
    },
    cursor: (letter) => {
      fromText.current = true;
      cursor.current = letter;
      chooseAt(letter);
    },
  }));

  // ---- What the variables hold

  useEffect(() => {
    const boxes = () => ground.current!.querySelectorAll<HTMLElement>('.tl-live');
    const clear = () => {
      for (const b of boxes()) if (b.textContent) b.textContent = '';
    };
    if (!values) return clear();
    const show = () => {
      const now = new Map(values().map((v) => [v.name, liveWords(v.value)]));
      for (const b of boxes()) {
        const words = now.get(b.dataset.name!) ?? '';
        if (b.textContent !== words) b.textContent = words;
      }
    };
    show();
    const timer = setInterval(show, 200);
    return () => clearInterval(timer);
  }, [values, tree]);

  // ---- The size of the window and of the blocks

  useLayoutEffect(() => {
    const box = area.current!;
    const tell = () => box.style.setProperty('--view', `${lastWidth}px`);
    // The width of last time is right most of the time, and then nothing is laid out twice.
    tell();
    const watch = new ResizeObserver(() => {
      setNarrow(frame.current!.clientWidth < NARROW);
      if (lastWidth === box.clientWidth) return;
      lastWidth = box.clientWidth;
      tell();
    });
    watch.observe(frame.current!);
    watch.observe(box);
    return () => watch.disconnect();
  }, []);
  const scale = (to: number): void => {
    const next = zoomIn(to);
    setZoom(next);
    try {
      localStorage.setItem(ZOOM.key, String(next));
    } catch {
      // Storage can be full or switched off. Then it holds until the window is closed.
    }
  };
  const fit = (): void => {
    const [a, g] = [area.current!, ground.current!];
    const inner = [...g.querySelectorAll<HTMLElement>('.tiles-program > *, .tiles-beside')].map((e) => e.getBoundingClientRect());
    const from = g.getBoundingClientRect();
    const [wide, high] = [Math.max(...inner.map((r) => r.right)) - from.left, Math.max(...inner.map((r) => r.bottom)) - from.top];
    scale(Math.min((a.clientWidth - 24) / wide, (a.clientHeight - 24) / high, 1.2 / zoom) * zoom);
    a.scrollTo(0, 0);
  };

  // ---- The hand

  /** Waits for a hand to pull, or for a finger to rest. `lift`: takes it up. `tap`: it was only a press. */
  const press = (e: Press, lift: (e: Press, alone: boolean) => void, tap?: (isTouch: boolean) => void): void => {
    const [x, y, id, isTouch] = [e.clientX, e.clientY, e.pointerId, e.pointerType !== 'mouse'];
    dragged.current = false;
    e.persist();
    const go = (alone: boolean): void => {
      end();
      dragged.current = true;
      if (isTouch) navigator.vibrate?.(12);
      lift(e, alone);
    };
    const wait = isTouch ? setTimeout(() => go(false), PULL.rest) : undefined;
    const move = (m: PointerEvent): void => {
      if (m.pointerId !== id || Math.hypot(m.clientX - x, m.clientY - y) < (isTouch ? PULL.finger : PULL.mouse)) return;
      // A finger that moves at once wants to scroll.
      isTouch ? end() : go(m.shiftKey || m.ctrlKey || m.metaKey);
    };
    const up = (u: PointerEvent): void => {
      if (u.pointerId !== id) return;
      end();
      tap?.(isTouch);
    };
    const end = (): void => {
      clearTimeout(wait);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', end);
  };
  const [over, setOver] = useState<Goal>();
  const lift = (e: Press, alone: boolean, hand: (alone: boolean) => Hand, boxes: (hand: Hand) => readonly HTMLElement[]): void => {
    if (!isFresh()) return;
    setFill(undefined);
    lifted.current = carry({
      area: area.current!,
      bin: () => frame.current!.querySelector('.tiles-shelf:not(.sheet), .tiles-bin'),
      finder: finder.current!,
      sheets,
      hand,
      boxes,
      from: { x: e.clientX, y: e.clientY, alone },
      over: setOver,
      done: (hand, to) => {
        lifted.current = undefined;
        // The click that the same press brings comes right after this.
        setTimeout(() => (dragged.current = false), 0);
        if (!to) return;
        commit(drop(state, hand, to, ways), to === 'bin' ? TILES.done.removed : to === 'beside' ? TILES.done.aside : hand.own ? TILES.done.moved : TILES.done.added);
        focus();
      },
    });
  };
  const liftNew = (e: Press, hand: Hand, box: HTMLElement): void => {
    if (e.button) return;
    press(e, (e) => {
      const full = withPins(hand);
      if (isNarrow) setOpen(false);
      lift(e, false, () => full, () => [box]);
    });
  };
  const liftOld = (e: Press, alone: boolean, spot: Spot): void => {
    const to = atOf(spot);
    const on = sheets.find((s) => s.id === to.sheet)!;
    let site = sites(on.tree).get(to.tile)!;
    while (site.tile.shape === 'value' && TYPED.includes(site.tile.kind) && site.parent) site = sites(on.tree).get(site.parent.id)!;
    const id = site.tile.id;
    // Several that are chosen go together.
    const marked = run && run.count > 1 && at?.sheet === on.id && tilesOfRun(on.tree, run).some((t) => t.id === id) ? run : undefined;
    if (!marked) choose(spotOf({ sheet: on.id, tile: id }), 0, false);
    const gives = site.tile.shape === 'value' ? givesOf(on.tree, site.tile) : undefined;
    const runNow = (alone: boolean): Run => marked ?? { first: id, count: alone ? 1 : pulledWith(on.tree, id) };
    lift(
      e,
      alone,
      (alone) => handOfRun(on, runNow(alone), gives)!,
      (hand) => tilesOfRun(on.tree, hand.own!.run).flatMap((t) => finder.current!.box(spotOf({ sheet: on.id, tile: t.id })) ?? []),
    );
  };
  const pressArea = (e: Press): void => {
    const on = e.target as Element;
    if (e.button || on.closest('button, a')) return;
    fromText.current = false;
    editor.current?.flush();
    const spot = finder.current!.spot(on);
    focus();
    if (spot === undefined) return pan(e);
    const to = atOf(spot);
    const shift = e.shiftKey;
    const note = on.closest('.tl-above') ? 'above' : on.closest('.tl-behind') ? 'behind' : undefined;
    press(
      e,
      (e, alone) => !to.hollow && liftOld(e, alone, spot),
      (isTouch) => {
        if (shift && at?.sheet === to.sheet && sheet) {
          // From the one that is chosen up to this one.
          const site = sites(sheet.tree).get(lineOfTile(to.tile));
          const from = sites(sheet.tree).get(lineOfTile(at.tile));
          if (site?.mouth && site.mouth === from?.mouth) return choose(spotOf({ sheet: sheet.id, tile: from.tile.id }), site.index - from.index, false);
        }
        choose(spot, 0, false);
        const on = sheets.find((s) => s.id === to.sheet)!;
        if (to.hollow) return isNarrow ? openShelf() : undefined;
        const ask = note ? askNote(on, to.tile, note) : askAt(on, spot);
        if (ask) openFill(ask, isTouch);
        else if (to.field !== undefined) openShelf({ only: true });
      },
    );
  };
  /** Pulls the ground itself. */
  const pan = (e: Press): void => {
    const a = area.current!;
    const from = { x: e.clientX + a.scrollLeft, y: e.clientY + a.scrollTop };
    const [x, y] = [e.clientX, e.clientY];
    if (e.pointerType !== 'mouse') return choose(undefined, 0, false);
    const move = (m: PointerEvent): void => a.scrollTo(from.x - m.clientX, from.y - m.clientY);
    const up = (u: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (Math.hypot(u.clientX - x, u.clientY - y) < PULL.mouse) choose(undefined, 0, false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  useEffect(() => {
    // While a finger carries a block the page must not scroll with it.
    const still = (e: Event) => lifted.current && e.preventDefault();
    const f = frame.current!;
    f.addEventListener('touchmove', still, { passive: false });
    return () => {
      f.removeEventListener('touchmove', still);
      lifted.current?.end();
    };
  }, []);

  // ---- The keys

  const moveRun = (way: -1 | 1): void => {
    const hand = handNow();
    if (!hand || !sheet || !run || tile!.shape === 'value') return;
    const to = nextRow(sheet, run, hand.code, hand.shape, way);
    if (!to) return setSaid(text(TILES.noFurther));
    const count = run.count;
    if (!isFresh()) return;
    const next = act(state, sheet.id, { do: 'move', tile: run.first, count, at: to }, ways);
    if (commit(next, TILES.done.moved) && count > 1) setPick((now) => ({ ...now, more: count - 1 }));
  };
  const moveValue = (way: -1 | 1): void => {
    if (!sheet || tile?.shape !== 'value' || at?.field !== undefined) return;
    const to = nextPocket(sheet, tile.id, givesOf(sheet.tree, tile), way);
    if (to) step({ do: 'move', tile: tile.id, at: { tile: to.tile, field: to.field } }, TILES.done.moved);
    else setSaid(text(TILES.noFurther));
  };
  /** Whoever takes a block from the shelf or presses a button below has the keys there, and still means the blocks with undo. */
  const undoAround = (e: KeyboardEvent): void => {
    const small = e.key.toLowerCase();
    if (!(e.ctrlKey || e.metaKey) || (small !== 'z' && small !== 'y') || e.target === area.current || (e.target as Element).closest('input, textarea, .popup, dialog')) return;
    e.preventDefault();
    e.stopPropagation();
    undo(small === 'z' && !e.shiftKey);
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.target !== area.current) return;
    const mod = e.ctrlKey || e.metaKey;
    const go = (way: Parameters<typeof walk>[2]): void => {
      const next = walk(sheets.flatMap((s) => rowsOf(s, lang, folded)), spot, way);
      if (next !== undefined) choose(next);
    };
    fromText.current = false;
    const block = spot !== undefined && tile ? spotOf({ sheet: at!.sheet, tile: tile.id }) : undefined;
    const arrows: Record<string, 'up' | 'down' | 'left' | 'right'> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
    const way = arrows[e.key];
    const small = e.key.toLowerCase();
    if (way && e.altKey) way === 'up' || way === 'down' ? moveRun(way === 'up' ? -1 : 1) : moveValue(way === 'left' ? -1 : 1);
    else if (way && e.shiftKey && (way === 'up' || way === 'down')) {
      if (!line || !sheet) return;
      const site = sites(sheet.tree).get(line.id)!;
      const to = more + (way === 'up' ? -1 : 1);
      if (site.mouth?.tiles[site.index + to]) choose(spotOf({ sheet: sheet.id, tile: line.id }), to);
    } else if (way && !mod) go(way);
    else if (e.key === 'Home') go('first');
    else if (e.key === 'End') go('last');
    else if (e.key === 'Enter' && !mod) {
      const ask = e.shiftKey || !sheet || spot === undefined ? undefined : askAt(sheet, spot);
      if (ask && openFill(ask)) void 0;
      else openShelf(e.shiftKey ? { below: true } : at && !at.hollow && (at.field !== undefined || tile?.shape === 'value') ? { only: true } : {});
    } else if (e.key === 'Delete' || e.key === 'Backspace') removeRun();
    else if (e.key === 'F9' && at) stopAt(at.tile);
    else if (e.key === 'Escape' && (more || spot !== undefined)) more ? choose(spot) : choose(undefined);
    else if (mod && small === 'z') undo(!e.shiftKey);
    else if (mod && small === 'y') undo(false);
    else if (mod && small === 'd') run && at?.field === undefined && step({ do: 'copy', tile: run.first, count: run.count }, TILES.done.copied);
    else if (mod && small === 'a') {
      const site = line && sites(sheet!.tree).get(line.id);
      if (site?.mouth) choose(spotOf({ sheet: sheet!.id, tile: site.mouth.tiles[0]!.id }), site.mouth.tiles.length - 1, false);
    } else if (mod && (e.key === '+' || e.key === '=' || e.key === '-')) scale(zoom + (e.key === '-' ? -ZOOM.step : ZOOM.step));
    else if (mod || e.altKey) return;
    else if (/^[-+.\d]$/.test(e.key) && sheet && spot !== undefined && typesNumber(askAt(sheet, spot))) openFill(askAt(sheet, spot), false, e.key);
    else if ((e.key === '-' || e.key === '+') && block !== undefined && tile?.mouth) toggleFold(block, e.key === '-');
    else if (/^\p{L}$/u.test(e.key)) openShelf(at && !at.hollow && (at.field !== undefined || tile?.shape === 'value') ? { only: true } : {}, e.key);
    else if (e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
  };
  const copy = (e: ClipboardEvent, cut: boolean): void => {
    const code = handNow()?.code;
    if (code === undefined || e.target !== area.current) return;
    e.clipboardData.setData('text/plain', code);
    e.preventDefault();
    e.stopPropagation();
    cut ? removeRun() : setSaid(text(TILES.done.copied));
  };
  const pasteFrom = (e: ClipboardEvent): void => {
    if (e.target !== area.current) return;
    e.preventDefault();
    e.stopPropagation();
    const words = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n').trim();
    if (!words) return void notify(TILES.noPaste);
    if (words.length > 20000) return void notify(TILES.tooLong);
    const isValue = !!at && !at.hollow && tile?.shape === 'value' && !/[;\n]/.test(words);
    const hand: Hand = { code: words, shape: isValue ? 'value' : 'line' };
    if (isFresh()) commit(drop(state, hand, goal(hand), ways), TILES.done.added);
  };

  // ---- Drawing

  const noBlocks = !tree.top.tiles.length;
  const isEmpty = noBlocks || (tree.top.tiles.some((t) => t.shape === 'event') && tree.top.tiles.every((t) => t.shape === 'event' && !t.mouth?.tiles.some((x) => x.kind !== 'note')));
  const goesTo = (): string => {
    const named = (how: { tr: string; en: string }, on: Sheet, tile: Tile): string => {
      const words = saidOf(on.tree, tile, lang);
      return text(how).replace('{}', words.length > 48 ? `${words.slice(0, 48)}…` : words);
    };
    if (only) return named(TILES.goesBlank, sheet!, at!.field === undefined ? sites(sheet!.tree).get(tile!.id)!.parent! : tile!);
    const to = goal({ code: speech === 'arduino' ? 'delay(1);' : 'pass', shape: 'line' });
    if (to === 'beside' || !('into' in to.place)) return text(TILES.goesAside);
    const on = sheets.find((s) => s.id === to.sheet)!;
    const owner = sites(on.tree).get(to.place.into)?.tile;
    const above = (owner?.mouth?.tiles ?? on.tiles)[to.place.at - 1];
    if (owner && (!above || !line || owner === line)) return named(TILES.goesInto, on, owner);
    return above ? named(TILES.goesBelow, on, above) : text(TILES.goesTop);
  };
  const keep = (name: string | undefined): boolean => {
    setNaming(false);
    const hand = name === undefined ? undefined : handNow();
    if (!hand) return true;
    if (isFull()) return notify(TILES.keptFull), true;
    if (hand.code.length > 6000) return notify(TILES.tooLong), true;
    setMine([...mine, { id: newPiece(), name: name!, text: hand.code, ...(hand.shape === 'value' && { value: true as const }), ...(speech !== 'arduino' && { python: true as const }) }]);
    notify({ tr: TILES.kept.tr.replace('{}', name!), en: TILES.kept.en.replace('{}', name!) });
    setDrawer('mine');
    return true;
  };
  const isLineChosen = !!tile && at!.field === undefined && !at!.hollow;
  const showShelf = all.length > 0 && (!isNarrow || isOpen);
  return (
    <section ref={frame} className={`tiles ${isNarrow ? 'narrow' : ''}`} aria-label={text(TILES.area)} onKeyDownCapture={undoAround}>
      {showShelf && (
        <Shelf
          tree={tree}
          kinds={shown}
          look={look}
          mine={mine.filter((m) => !!m.python === (speech !== 'arduino') && (!only || m.value))}
          readMine={(m: Mine) => keptOf(tree, m)}
          partOf={partOf}
          drawer={drawer}
          query={query}
          onDrawer={setDrawer}
          onQuery={setQuery}
          goes={goesTo()}
          narrowed={!!only}
          onAll={() => setGoes({})}
          isSheet={isNarrow}
          onPick={pickNew}
          onLift={liftNew}
          onVariable={newVariable}
          onForget={(m) => {
            setMine(mine.filter((x) => x !== m));
            notify(TILES.done.removed, { label: T.undo, run: () => (setMine(mine), say(null)) });
          }}
          onClose={(back) => {
            setOpen(false);
            setGoes({});
            setQuery('');
            if (back) focus();
          }}
        />
      )}
      <div className="tiles-main">
        <div
          ref={area}
          className="tiles-area"
          tabIndex={0}
          role="tree"
          aria-label={text(TILES.area)}
          aria-multiselectable="true"
          style={{ fontSize: `${zoom * 15}px` }}
          onPointerDown={pressArea}
          onKeyDown={keys}
          onCopy={(e) => copy(e, false)}
          onCut={(e) => copy(e, true)}
          onPaste={pasteFrom}
          onContextMenu={(e) => e.preventDefault()}
          onClick={(e) => {
            const fold = (e.target as Element).closest('.tl-fold');
            const spot = fold && finder.current!.spot(fold);
            if (spot) toggleFold(spot);
          }}
        >
          <div ref={ground} className="tiles-ground">
            <div className="tiles-program" data-at={`${PROGRAM}|`}>
              {isEmpty && all.length > 0 && (
                <p className="tiles-first">
                  {text(noBlocks ? TILES.none : isNarrow ? TILES.firstNarrow : TILES.first)}
                  {noBlocks && <Button look="main" icon="plus" label={text(TILES.bring)} onClick={() => isFresh() && commit(begin(state, starter))} />}
                </p>
              )}
              {!all.length && <p className="tiles-first">{text(TILES.noSpeech)}</p>}
              <Lines tree={tree} tiles={tree.top.tiles} look={look} told={told} few={few} top />
            </div>
            {sheets.length > 1 && (
              <aside className="tiles-beside" aria-label={text(TILES.besideTitle)}>
                <h4>{text(TILES.besideTitle)}</h4>
                <p>{text(TILES.besideWords)}</p>
                {sheets.slice(1).map((s) => (
                  <div key={s.id} className="tiles-piece" data-at={`${s.id}|`}>
                    {s.tiles[0]!.shape === 'value' ? (
                      <div className="tl-at" data-at={s.tiles[0]!.id} role="treeitem">
                        <Alone tree={s.tree} tile={s.tiles[0]!} look={look} />
                      </div>
                    ) : (
                      <Lines tree={s.tree} tiles={s.tiles} look={look} told={NOTHING_TOLD} top />
                    )}
                  </div>
                ))}
              </aside>
            )}
          </div>
        </div>
        {naming && <NameField lang={lang} label={TILES.keepName} hint={undefined} onDone={(name) => (keep(name), focus())} />}
        <TilesBar
          isNarrow={isNarrow}
          words={spot === undefined ? '' : words(spot)}
          carried={over === 'beside' ? text(TILES.letGo) : undefined}
          zoom={zoom}
          onZoom={(by) => scale(zoom + by * ZOOM.step)}
          onFit={fit}
          onAdd={all.length ? () => openShelf() : undefined}
          act={
            isLineChosen
              ? {
                  double: () => step({ do: 'copy', tile: run!.first, count: run!.count }, TILES.done.copied),
                  remove: removeRun,
                  note: tile.shape !== 'value' ? () => openFill(askNote(sheet!, tile.id)) : undefined,
                  aside: at!.sheet === PROGRAM && tile.shape !== 'event' ? putAside : undefined,
                  fold: tile.mouth ? () => toggleFold(spot!) : undefined,
                  isFolded: folded.has(spot!),
                  stop: at!.sheet === PROGRAM && tile.shape !== 'value' ? () => stopAt(tile.id) : undefined,
                  isStop: stopped.includes(spot!),
                  show: at!.sheet === PROGRAM ? () => props.onText(tile.from) : undefined,
                  asText: () => openFill(askText(sheet!, tile.id)),
                  keep: () => setNaming(true),
                }
              : undefined
          }
        />
        <p className="tiles-said" role="status">
          {said}
        </p>
      </div>
      {/* On a phone there is no shelf to throw things back to. */}
      {isNarrow && (
        <div className="tiles-bin" aria-hidden="true">
          <Icon name="trash" />
          {text(TILES.bin)}
        </div>
      )}
      {fill && (
        <Fill
          key={`${fill.ask.spot}${fill.ask.step ? '+' : ''}`}
          ask={fill.ask}
          at={fill.at}
          lang={lang}
          typed={fill.typed}
          isTouch={fill.isTouch}
          pins={(can) => pinRows(tree.text, place, can)}
          holds={fill.ask.around && fill.ask.sheet.id === PROGRAM ? pinAt(tree.text, place, fill.ask.tile.from) : undefined}
          onSteps={fillSteps}
          onBlock={fill.ask.around ? () => (setFill(undefined), choose(spotOf({ sheet: fill.ask.sheet.id, tile: fill.ask.tile.id })), openShelf({ only: true })) : undefined}
          onForget={forget}
          onShow={onShow}
          onClose={(back) => {
            setFill(undefined);
            if (back) focus();
          }}
        />
      )}
    </section>
  );
}

/** The kinds that a tree was read with. */
const KINDS = new WeakMap<Tree, readonly Kind[]>();

/** What is chosen and folded in the next state of the program. */
function after(pick: Pick, tree: Tree, sheets: readonly Sheet[]): Pick {
  const changes = changesIn(pick.tree.text, tree.text);
  const at = pick.spot === undefined ? undefined : atOf(pick.spot);
  const id = at?.sheet === PROGRAM ? carried(pick.tree, tree, changes, at.tile) : undefined;
  const next = at?.sheet === PROGRAM && id === undefined ? leftOf(pick.tree, tree, changes, at.tile) : undefined;
  const spot = at && id !== undefined ? spotOf({ ...at, tile: id }) : next !== undefined ? spotOf({ sheet: PROGRAM, tile: next }) : pick.spot;
  return { tree, spot: settle(sheets, spot), more: changes.length ? 0 : pick.more, folded: foldsAfter(pick.tree, tree, changes, pick.folded) };
}

/** The blank that a new value would fill. */
function blankAt(sheet: Sheet, tile: Tile, field: string | undefined) {
  const site = sites(sheet.tree).get(tile.id)!;
  const [owner, name] = field !== undefined ? [tile, field] : [site.parent, site.field];
  return name === undefined ? undefined : sheet.tree.kinds.get(owner?.kind ?? '')?.blanks?.[name.split('.')[0]!];
}
const typesNumber = (ask: Ask | undefined): boolean => ask?.blank.is === 'typed' && ask.blank.as === 'number';

/** The mistakes of the text at the blocks that they belong to. */
function tell(tree: Tree, { source, findings }: Props['checked']): Told {
  if (!findings.length) return NOTHING_TOLD;
  const own = new Map<string, Finding[]>();
  const key = new Map<string, string>();
  // The program may have changed since they were found. What is in the letters that are new waits for the next look.
  const moved = difference(source, tree.text);
  for (const f of findings) {
    const at = !moved || f.from < moved.from ? f.from : f.from >= moved.to ? f.from + moved.insert.length - (moved.to - moved.from) : undefined;
    if (at === undefined) continue;
    const id = lineOfTile(tileAt(tree, at)?.id ?? tree.top.tiles.findLast((t) => t.from <= at)?.id ?? tree.top.tiles[0]?.id ?? '');
    if (!id) continue;
    own.set(id, [...(own.get(id) ?? []), f]);
    for (let i = id; i; i = i.includes('.') || i.includes('/') ? i.replace(/[./]\d+$/, '') : '') key.set(i, `${key.get(i) ?? ''}|${id.slice(i.length)} ${f.level} ${f.text.en} ${f.fixes.map((x) => x.label.en).join()}`);
  }
  return { own, key };
}
