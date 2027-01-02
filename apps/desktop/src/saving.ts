import type { Saving } from '@coff/world3d';
import { useEffect } from 'react';
import { say } from './store.ts';
import { Thrift } from './thrift.ts';
import { M } from './texts-motion.ts';

/** How much is left out on this computer. The next scene starts with it. */
let saving: Saving = 0;
/** The person wants everything back, however slow it is. */
let all = false;
/** It has been said that there is no graphics card. */
let told = false;

const fill = (words: { en: string; tr: string }, rate: number) => ({ en: words.en.replace('{}', String(Math.round(rate))), tr: words.tr.replace('{}', String(Math.round(rate))) });

/** Makes the scene easier by itself when this computer draws it too slowly, and says so. */
export function useSaving(any: { setSaving(saving: Saving): void; readonly soft?: boolean } | null, moves: boolean): void {
  // Without a graphics card the scene finds out by itself how much it can draw.
  const scene = any?.soft ? null : any;
  useEffect(() => {
    if (!any?.soft || told) return;
    told = true;
    say(M.soft);
  }, [any]);
  useEffect(() => scene?.setSaving(saving), [scene]);
  useEffect(() => {
    if (!scene || !moves || all) return;
    const thrift = new Thrift((rate) => {
      if (saving === 2) return thrift.watch(false);
      saving = (saving + 1) as Saving;
      scene.setSaving(saving);
      say(fill(saving === 1 ? M.slow : M.slower, rate), {
        label: M.slowBack,
        run: () => {
          [saving, all] = [0, true];
          thrift.watch(false);
          scene.setSaving(0);
          say(null);
        },
      });
    });
    thrift.watch(true);
    return () => thrift.watch(false);
  }, [scene, moves]);
}
