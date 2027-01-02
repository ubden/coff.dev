import type { Target } from '@coff/canvas';
import type { Text } from '@coff/catalog';
import { laid, tidied, type Items, type Project } from '@coff/project';
import { askChip } from './own-chips.ts';
import { openModel } from './own-models.ts';
import { allTogether, boardsOf } from './boards-alone.ts';
import { openFilms } from './films.ts';
import { MOD } from './files.ts';
import { useOffers, type Offer } from './menu.ts';
import { chatReady } from './assistant/chat-desk.ts';
import { openBoard } from './board/door.ts';
import { openNetwork } from './ways.ts';
import { toggleChat } from './parts/ChatToggle.tsx';
import { setPanels, USUAL_PANELS, type Panels } from './panels.ts';
import type { Run } from './run.ts';
import { edit, say, setSound } from './store.ts';
import { M } from './texts-menu.ts';
import { T } from './texts.ts';

export type Side = 'parts' | 'program' | null;
export type View = 'flat' | 'solid' | 'robot' | 'scene';

/** What the menu has to know of the desk, and what it does there. */
export interface DeskNow {
  project: Project;
  items: Items;
  run: Run | null;
  picked: Target | null;
  /** What undo and redo will do, in words. */
  undo: Text | undefined;
  redo: Text | undefined;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onSheet: () => void;
  onAll: () => void;
  onTurn: () => void;
  onTwice: () => void;
  onRemove: () => void;
  onSwap: () => void;
  view: View;
  /** It is a robot, or can be one. */
  robot: boolean;
  onView: (view: View) => void;
  onFit: () => void;
  onZoom: (by: number) => void;
  side: Side;
  only: boolean;
  /** There is room for the program or for the drawing only. */
  tabs: boolean;
  front: 'code' | 'drawing';
  onPlace: (side: Side, only: boolean, front: 'code' | 'drawing') => void;
  panels: Panels;
  metering: boolean;
  onMeter: (on: boolean) => void;
  filming: boolean;
  networking: boolean;
  power: boolean;
  onPower: (on: boolean) => void;
  /** All boards together, from the start. */
  onRunAll: () => void;
  linked: boolean;
  onLink: () => void;
  sound: boolean;
}

/** Lets the browser do what its own keys do, so that the editor and the desk hear about it in the way they know. */
const clip = (what: 'cut' | 'copy') => (): void => void document.execCommand(what);

async function paste(): Promise<void> {
  try {
    const words = await navigator.clipboard.readText();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', words);
    (document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  } catch {
    // Not every browser gives the clipboard away, and nobody has to allow it.
    say({ tr: M.paste.tr.replace('{}', MOD), en: M.paste.en.replace('{}', MOD) });
  }
}

/** Offers in the menu what the desk can do. */
export function useDeskMenu(d: DeskNow): void {
  const { project, items, run, picked, panels } = d;
  const empty = !project.items.length && M.empty;
  const noWires = !project.wires.length && M.noWires;
  const parts = picked?.type === 'item' || picked?.type === 'items' || picked?.type === 'pin' || picked?.type === 'symbol';
  const noPart = !parts && M.noPart;
  const boards = boardsOf(project, items);
  const noBoard = !boards.length && M.noBoard;
  const swaps = project.items.some((p) => items.get(p.item)?.kind === 'board');
  const named = (name: Text, words: Text | undefined): Partial<Offer> => (words ? { label: { tr: `${name.tr}: ${words.tr}`, en: `${name.en}: ${words.en}` } } : {});
  useOffers('desk', {
    'file.save': { run: d.onSave, not: empty },
    'file.sheet': { run: d.onSheet, not: empty },
    'edit.undo': { run: d.onUndo, not: !d.undo && M.noUndo, ...named(T.undo, d.undo) },
    'edit.redo': { run: d.onRedo, not: !d.redo && M.noRedo, ...named(T.redo, d.redo) },
    'edit.steps': { run: () => document.querySelector<HTMLElement>('.toolbar .steps-button button')?.click(), not: !d.undo && !d.redo && M.stepsNone },
    'edit.cut': { run: clip('cut'), not: noPart },
    'edit.copy': { run: clip('copy'), not: noPart },
    'edit.paste': { run: () => void paste() },
    'edit.twice': { run: d.onTwice, not: noPart },
    'edit.all': { run: d.onAll, not: empty },
    'edit.turn': { run: d.onTurn, not: noPart },
    'edit.remove': { run: d.onRemove, not: (!picked || picked.type === 'pin') && M.noPick },
    'layout.circuit': { run: () => (d.onMeter(false), setPanels({ values: true }), d.onPlace('parts', false, 'drawing')), on: d.side === 'parts' && !d.metering },
    'layout.program': { run: () => d.onPlace('program', true, 'code'), on: d.side === 'program' && (d.tabs ? d.front === 'code' : d.only) },
    'layout.both': { run: () => d.onPlace('program', false, 'drawing'), on: d.side === 'program' && !d.only, not: d.tabs && M.noPlace },
    'layout.measure': { run: () => (setPanels({ values: true }), d.onPlace(null, false, 'drawing'), d.onMeter(true)), on: d.side === null && d.metering, not: d.linked ? M.isLinked : empty },
    'layout.big': { run: () => setPanels({ big: !panels.big }), on: panels.big },
    'view.flat': { run: () => d.onView('flat'), on: d.view === 'flat' },
    'view.solid': { run: () => d.onView('solid'), on: d.view === 'solid' },
    'view.robot': { run: () => d.onView('robot'), on: d.view === 'robot', not: !d.robot && M.noRobot },
    'view.scene': { run: () => d.onView('scene'), on: d.view === 'scene', not: empty },
    'view.parts': { run: () => d.onPlace(d.side === 'parts' ? null : 'parts', false, d.front), on: d.side === 'parts' },
    'view.info': { run: () => setPanels({ values: !panels.values }), on: panels.values },
    'view.usual': { run: () => setPanels({ ...USUAL_PANELS, big: panels.big }) },
    'view.fit': { run: d.onFit },
    'view.in': { run: () => d.onZoom(1.4) },
    'view.out': { run: () => d.onZoom(1 / 1.4) },
    'circuit.power': { run: () => d.onPower(!d.power), on: d.power, not: d.linked && M.isLinked },
    'circuit.tidy': { run: () => (project.way === 'square' && project.wires.every((w) => !w.bends && !w.way) ? say(M.tidyAlready) : edit(tidied(project))), not: noWires },
    'circuit.lay': { run: () => edit(laid(project, 'square')), on: project.way === 'square' },
    'circuit.hang': { run: () => edit(laid(project, 'curve')), on: project.way !== 'square' },
    'circuit.swap': { run: d.onSwap, not: !swaps && M.noBoard },
    'circuit.chip': { run: () => askChip(true) },
    'circuit.model': { run: () => openModel() },
    'program.open': { run: () => d.onPlace(d.side === 'program' ? 'parts' : 'program', false, 'code'), on: d.side === 'program' },
    'program.all': { run: d.onRunAll, not: d.linked ? M.isLinked : noBoard },
    'program.none': { run: () => run?.alone(boards, { stopped: true }), not: noBoard || (!run && M.notNow) },
    'tools.meter': { run: () => d.onMeter(!d.metering), on: d.metering, not: d.linked && M.isLinked },
    'tools.film': { run: () => openFilms(!d.filming), on: d.filming, not: d.linked && M.isLinked },
    'tools.net': { run: () => openNetwork(!d.networking), on: d.networking, not: d.linked && M.isLinked },
    'tools.load': { run: () => openBoard() },
    'tools.link': { run: d.onLink, on: d.linked },
    'tools.sound': { run: () => setSound(!d.sound), label: d.sound ? T.soundOff : T.soundOn, not: !run?.hasSound && M.noSound },
    'tools.chat': { run: toggleChat, not: !chatReady() && M.noChat },
  });
}

/** Starts all boards anew, each with its plug in. */
export function runTogether(run: Run | null, project: Project, items: Items): void {
  if (!run) return;
  run.onHands?.(allTogether);
  run.setPaused(false);
  for (const uid of boardsOf(project, items)) run.reset(uid);
}
