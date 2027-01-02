import type { Aboard, Item, Pin } from './types.ts';
import { isDevice } from './works.ts';

/** What a leg with one of these names is for. With "T_" in front it belongs to the touch chip of a display. */
const ROLES: Record<string, string> = { SDA: 'I2C SDA', SCL: 'I2C SCL', SCK: 'SPI SCK', MOSI: 'SPI MOSI', MISO: 'SPI MISO', CS: 'SPI CS' };

/** A chip on a board as if it were a part of its own, with legs that lead to pins of the board. */
export interface OnBoard extends Aboard {
  item: Item;
}

const known = new WeakMap<Item, OnBoard[]>();

/** The chips on a board that its program talks to. Each one looks like a part with the pins VCC, GND and its own legs. */
export function chipsAboard(board: Item): readonly OnBoard[] {
  let list = known.get(board);
  if (!list) known.set(board, (list = (board.aboard ?? []).map((chip) => ({ ...chip, item: itemOf(board, chip) }))));
  return list;
}

/** Those that belong to the circuit: what they switch goes to the screws of the board. */
export const driversAboard = (board: Item): readonly OnBoard[] => (board.aboard ? chipsAboard(board).filter((c) => !isDevice(c.works)) : []);

function itemOf(board: Item, chip: Aboard): Item {
  const pin = (id: string, kind: Pin['kind'], functions?: string[]): Pin => ({ id, kind, at: [0, 0], ...(functions && { functions }) });
  const screen = board.drawing.find((s) => (s.use === 'screen' || s.use === 'light-field') && s.id === chip.screen);
  const [wide, tall] = (screen as { pixels?: [number, number] } | undefined)?.pixels ?? [0, 0];
  const lies = chip.turned === 90 || chip.turned === 270;
  return {
    format: board.format,
    id: board.id,
    kind: 'part',
    brand: board.brand,
    name: chip.title.en,
    title: chip.title,
    category: 'display',
    summary: chip.title,
    size: board.size,
    pins: [
      pin('VCC', 'supply'),
      pin('GND', 'ground'),
      ...Object.keys(chip.legs).map((id) => {
        const role = ROLES[id.replace(/^T_/, '')];
        return pin(id, 'io', role ? [role] : undefined);
      }),
    ],
    drawing: screen ? [{ ...screen, rot: 0, pixels: lies ? [tall, wide] : [wide, tall] } as Item['drawing'][number]] : [],
    limits: {},
    works: chip.works,
    ...(chip.i2c && { i2c: chip.i2c }),
    sources: board.sources,
    drawingSource: board.drawingSource,
    review: board.review,
  };
}
