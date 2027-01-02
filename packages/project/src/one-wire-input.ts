import { titleOf, type Text } from '@coff/catalog';
import type { Circuit } from './circuit.ts';
import type { End } from './project.ts';

/**
 * Inputs that are the small light of an optocoupler need two wires: in at one pin and out at the other. Coming from other
 * modules people join the signal alone, and then nothing switches although everything else is right.
 */
export function oneWireInputs(circuit: Circuit): { pins: End[]; text: Text }[] {
  return circuit.all.flatMap(({ placed, item }) => {
    const { works } = item;
    const wired = (id: string): boolean => !!circuit.at(placed, id)?.real.some((c) => c.placed.uid !== placed.uid);
    const label = (id: string): string => item.pins.find((p) => p.id === id)?.label ?? id;
    const me: Text = placed.name === undefined ? titleOf(item) : { tr: placed.name, en: placed.name };
    const told = new Set<string>();
    return Object.entries(works?.lights ?? {}).flatMap(([pin, [back]]) => {
      const kind = item.pins.find((p) => p.id === back)?.kind;
      const [here, there] = [wired(pin), wired(back)];
      // Ground and plus are wired for other reasons too: an input that nobody uses says nothing there.
      if (here === there || (!here && (kind === 'ground' || kind === 'supply')) || told.has(back)) return [];
      told.add(back);
      const [on, off] = here ? [label(pin), label(back)] : [label(back), label(pin)];
      // A low level switches these on, so their light hangs on the plus of the board.
      const to: Text = works!.inverts?.includes(pin) ? { tr: `${off} pinini kartın artısına bağla.`, en: `Connect ${off} to the plus of the board.` } : here ? { tr: `${off} pinini sinyali veren kartın GND'sine bağla.`, en: `Connect ${off} to GND of the board that gives the signal.` } : { tr: `Sinyali ${off} pinine ver.`, en: `Give the signal to ${off}.` };
      return [
        {
          pins: [[placed.uid, back], [placed.uid, pin]] as End[],
          text: {
            tr: `${me.tr} için ${on} bağlı, ${off} ise boşta. Bu girişin içinde küçük bir ışık var ve akımın bir uçtan girip öbüründen çıkması gerekir, yoksa anahtar hiç açılmaz. ${to.tr}`,
            en: `${on} of ${me.en} is connected, but ${off} is not. There is a small light in this input: the current has to go in at one end and out at the other, or the switch never closes. ${to.en}`,
          },
        },
      ];
    });
  });
}
