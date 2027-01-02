import { itemLights } from '@coff/catalog';
import type { Bench } from '@coff/project';
import type { Shines } from '@coff/robot';
import type { Rig } from '@coff/sketch';

/** The lights that a chip switches, as the place around them sees them: all of a strip together. The circuit alone does not know them. */
export function shinesOf(bench: () => Bench, rig: () => Rig): Shines {
  const known = new Map<string, readonly string[]>();
  let items: unknown;
  return (uid) => {
    const { wiring } = rig();
    if (!wiring.has(uid)) return undefined;
    const { project } = bench();
    if (project.items !== items) known.clear();
    items = project.items;
    let names = known.get(uid);
    if (!names) {
      const placed = project.items.find((i) => i.uid === uid);
      const item = placed && bench().items.get(placed.item);
      names = item ? itemLights(item, placed.props).flatMap(({ signal }) => (signal ? [signal.slice(signal.indexOf(':') + 1)] : [])) : [];
      known.set(uid, names);
    }
    const device = wiring.device(uid);
    let [most, all, r, g, b] = [0, 0, 0, 0, 0];
    let chip = false;
    for (const name of names) {
      const light = device?.light(name);
      if (!light) continue;
      chip = true;
      const color = light.color ?? 0xffffff;
      most = Math.max(most, light.level);
      all += light.level;
      r += light.level * (color >> 16);
      g += light.level * ((color >> 8) & 255);
      b += light.level * (color & 255);
    }
    if (!chip) return device || !names.length ? undefined : { level: 0, color: 0xffffff };
    if (!all) return { level: 0, color: 0xffffff };
    // As bright as the brightest of them: a few pixels of a long strip already light up a model.
    const full = 255 / Math.max(r, g, b);
    return { level: Math.min(1, most), color: (Math.round(r * full) << 16) | (Math.round(g * full) << 8) | Math.round(b * full) };
  };
}
