import type { Text } from '@coff/catalog';
import { C } from './texts-chat.ts';
import { CODE } from './texts-code.ts';
import { FILES } from './texts-files.ts';
import { FILM } from './texts-films.ts';
import { GHOST } from './texts-ghost.ts';
import { LINK } from './texts-link.ts';
import { LOAD } from './texts-load.ts';
import { M } from './texts-menu.ts';
import { MODELS } from './texts-models.ts';
import { N } from './texts-network.ts';
import { R } from './texts-robot.ts';
import { S } from './texts-scene.ts';
import { SHARE } from './texts-share.ts';
import { SWAP } from './texts-swap.ts';
import { T } from './texts.ts';
import { TILES } from './tiles/texts-tiles.ts';

/** One command of the app, as the menu and the search show it. What it does comes from the part of the app that can do it. */
export interface Entry {
  id: string;
  label: Text;
  /** `Mod` is Ctrl or Command. */
  key?: string;
  /** Said while no part of the app offers it. */
  not: Text;
}

export interface Menu {
  id: string;
  label: Text;
  /** With a line between them. */
  groups: readonly (readonly Entry[])[];
}

const one = (not: Text) => (id: string, label: Text, key?: string): Entry => ({ id, label, not, ...(key && { key }) });
const desk = one(M.noDesk);
const code = one(M.noCode);

/** Every command once, in the order that people know from other programs. */
export const MENUS: readonly Menu[] = [
  {
    id: 'file',
    label: M.file,
    groups: [
      [desk('file.new', M.new), desk('file.open', M.open, 'Mod+O'), desk('file.address', SHARE.fromAddress), desk('file.recent', M.recent)],
      [desk('file.example', M.example), desk('file.kits', M.kits)],
      [desk('file.save', T.save, 'Mod+S'), desk('file.sheet', T.takeOut, 'Mod+P')],
    ],
  },
  {
    id: 'edit',
    label: M.edit,
    groups: [
      [desk('edit.undo', T.undo, 'Mod+Z'), desk('edit.redo', T.redo, 'Mod+Y'), desk('edit.steps', M.steps)],
      [desk('edit.cut', M.cut, 'Mod+X'), desk('edit.copy', M.copy, 'Mod+C'), desk('edit.paste', M.paste_, 'Mod+V'), desk('edit.twice', T.copy, 'Mod+D')],
      [desk('edit.all', M.all, 'Mod+A'), desk('edit.turn', T.turn, 'R'), desk('edit.remove', T.remove, 'Delete')],
    ],
  },
  {
    id: 'view',
    label: M.view,
    groups: [
      [desk('layout.circuit', M.layoutCircuit), desk('layout.program', M.layoutProgram), desk('layout.both', M.layoutBoth), desk('layout.measure', M.layoutMeasure), desk('layout.big', M.big, 'B')],
      [desk('view.flat', T.flat), desk('view.solid', T.solid), desk('view.robot', R.robot), desk('view.scene', S.scene)],
      [desk('view.parts', M.partsPanel), desk('view.info', M.infoPanel), desk('view.usual', M.usual)],
      [desk('view.fit', T.fit, 'F'), desk('view.in', T.zoomIn), desk('view.out', T.zoomOut)],
      [desk('view.look', T.lookLight), desk('view.lang', M.language), desk('view.full', M.full, 'F11')],
    ],
  },
  {
    id: 'circuit',
    label: M.circuit,
    groups: [
      [desk('circuit.power', T.powerOn, 'E')],
      [desk('circuit.tidy', M.tidy), desk('circuit.lay', M.lay), desk('circuit.hang', M.hang)],
      [desk('circuit.swap', SWAP.title), desk('circuit.chip', M.chip), desk('circuit.model', MODELS.make)],
    ],
  },
  {
    id: 'program',
    label: M.program,
    groups: [
      [desk('program.open', M.openProgram, 'P')],
      [code('program.run', T.programRun, 'Mod+Enter'), code('program.stop', T.programStop), code('program.pause', M.pause), code('program.step', T.programStep)],
      [desk('program.all', M.runAll), desk('program.none', M.stopAll)],
      [code('program.file', M.newFile), code('program.tree', M.tree), code('program.split', M.split), code('program.libraries', FILES.libraries), code('program.blocks', CODE.blocks)],
      [code('program.tiles', TILES.asTiles), code('program.text', TILES.asCode), code('program.beside', TILES.asBoth)],
      [code('program.next', GHOST.menu, 'Alt+Enter'), code('program.search', CODE.search, 'Mod+F'), code('program.find', FILES.findAll), code('program.copy', T.copyCode), code('program.options', M.options)],
    ],
  },
  {
    id: 'tools',
    label: M.tools,
    groups: [
      [desk('tools.meter', T.meter, 'M'), desk('tools.film', FILM.toggle), desk('tools.net', N.title), desk('tools.link', LINK.title), desk('tools.load', LOAD.title), desk('tools.sound', T.soundOff)],
      [desk('tools.chat', C.title, 'A'), desk('tools.assistant', M.assistant)],
      [desk('tools.calc', M.calc)],
    ],
  },
  {
    id: 'help',
    label: M.help,
    groups: [
      [desk('help.search', M.search, 'Mod+K'), desk('help.keys', M.keys)],
      [desk('help.parts', M.catalogue), desk('help.faults', T.faults)],
      [desk('help.report', M.report), desk('help.about', T.about)],
    ],
  },
];

export const ENTRIES: readonly Entry[] = MENUS.flatMap((m) => m.groups.flat());
