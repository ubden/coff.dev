import type { Machine } from '../machine.ts';
import { Ref } from '../machine.ts';
import { clockOf, insideOf } from './chips.ts';
import { ERRORS, handle, isChip, log, perChip, refuse } from './help.ts';
import type { Operator, Wave } from './motor.ts';

/** What the parts of MCPWM share: the one or two groups of the chip, each with a clock that is divided once for everything in it. */

export const TAG = 'mcpwm';
const { ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;

export interface Group {
  waves: Set<Wave>;
  opers: Set<Operator>;
  /** The clock that notes edges. */
  catches: object | undefined;
  divider: number;
}
const groups = perChip(() => new Map<number, Group>());
export function groupOf(m: Machine, id: number): Group | undefined {
  if (!(id >= 0 && id < insideOf(m).motors)) return undefined;
  const all = groups(m);
  let g = all.get(id);
  if (!g) all.set(id, (g = { waves: new Set(), opers: new Set(), catches: undefined, divider: 0 }));
  return g;
}
export const noGroup = (m: Machine, where: string, id: number): number => refuse(m, TAG, where, `invalid group ID:${id}`, WRONG, `group_id ${id} bu çipte yok: en çok ${insideOf(m).motors - 1} olabilir.`, `This chip has no group_id ${id}: it can be ${insideOf(m).motors - 1} at most.`);

/** Counts in a second that come nearest to `hertz`. Undefined: it has refused. It may move the clock of the whole group while nothing else uses it. */
export function divide(m: Machine, g: Group, source: number, hertz: number, most: number, where: string): number | undefined {
  const base = clockOf(m, source || 4, isChip(m, 'esp32h2') ? 96e6 : 160e6);
  const no = (line: string, text: string, code: number, tr: string, en: string): undefined => {
    log(m, 1, TAG, line);
    refuse(m, TAG, where, text, code, tr, en);
  };
  if (!base) return no('mcpwm_select_periph_clock(185): invalid clock source', 'set group clock failed', WRONG, '.clk_src için adı DEFAULT ile biten değeri yaz.', 'Give .clk_src the value whose name ends in DEFAULT.');
  if (!hertz) return no('mcpwm_set_prescale(212): invalid argument', 'set prescale failed', WRONG, 'resolution_hz yok: bir saniyede kaç kez sayacağını yaz, örneğin 1000000.', 'There is no resolution_hz: write how often it counts in a second, for example 1000000.');
  let whole = g.divider || 2;
  let own = Math.floor(Math.floor(base / whole) / hertz);
  if (own < 1 || own > most) {
    let best: [number, number] | undefined;
    for (let w = 1; w <= 256; w++) {
      const pace = Math.floor(base / w);
      const o = Math.floor(pace / hertz);
      if (o < 1 || o > most) continue;
      best ??= [w, o];
      if (pace !== hertz * o) continue;
      best = [w, o];
      break;
    }
    if (!best) return no('mcpwm_set_prescale(253): set group prescale failed, group clock cannot match the resolution', 'set prescale failed', STATE, `resolution_hz ${hertz} olamaz: ${Math.ceil(base / 256 / most)} ile ${base} arasında bir sayı yaz.`, `resolution_hz cannot be ${hertz}: write a number between ${Math.ceil(base / 256 / most)} and ${base}.`);
    if (g.divider && g.divider !== best[0]) return no(`mcpwm_set_prescale(270): group prescale conflict, already is ${g.divider} but attempt to ${best[0]}`, 'set prescale failed', STATE, 'Bu grubun saatini başka bir zamanlayıcı ayarladı. resolution_hz için ona yakın bir sayı seç ya da öbür grubu kullan.', 'Another timer has set the clock of this group already. Choose a resolution_hz closer to it, or use the other group.');
    [whole, own] = best;
  }
  g.divider = whole;
  return Math.floor(Math.floor(base / whole) / own);
}

/** Puts a new thing where the program wants its handle, and gives that handle back. */
export const give = (to: Ref, thing: object): Ref => ((to.at[to.i] = handle(thing)), to.at[to.i] as Ref);
