import type { DeskEvents, Target } from '@coff/canvas';
import type { Items, PinSource, Project } from '@coff/project';
import type { World } from '@coff/world3d';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useSaving } from '../saving.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';

interface Props {
  project: Project;
  items: Items;
  /** Boards whose plug is out, with commas between them. */
  pulled: string;
  picked: Target | null;
  flashed: readonly Target[];
  live: PinSource | null;
  world?: RefObject<World | null>;
  onPick: (t: Target | null) => void;
  onHold: NonNullable<DeskEvents['hold']>;
}

/** React shell around the 3D scene. three.js is only loaded when somebody opens it. */
export function WorldView(props: Props) {
  const { project, items, pulled, picked, flashed, live } = props;
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [world, setWorld] = useState<World | null>(null);
  const [failed, setFailed] = useState(false);
  const look = useApp((s) => s.look);
  const text = useText();

  useEffect(() => {
    let gone = false;
    let made: World | null = null;
    Promise.all([import('@coff/world3d'), document.fonts.ready]).then(([{ World }]) => {
      if (gone) return;
      made = new World(host.current!, (t) => latest.current.onPick(t), (...what) => latest.current.onHold(...what));
      if (latest.current.world) latest.current.world.current = made;
      setWorld(made);
    }).catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      made?.destroy();
      if (latest.current.world) latest.current.world.current = null;
    };
  }, []);

  useEffect(() => world?.setLook(look), [world, look]);
  useEffect(() => world?.show(project, items, true, pulled), [world, project, items, pulled]);
  useEffect(() => world?.setLive(live), [world, live]);
  useEffect(() => world?.pick(picked), [world, picked]);
  useEffect(() => world?.flash(flashed), [world, flashed]);
  useSaving(world, !!live);

  return (
    <div className="drawing" ref={host}>
      {!world && <p className="empty">{text(failed ? T.noGraphics : T.loading)}</p>}
    </div>
  );
}
