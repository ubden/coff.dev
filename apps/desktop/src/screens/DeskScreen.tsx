import type { Desk, Target } from '@coff/canvas';
import { deskBox, freshId, pluggedHoles, snap, writeProject, type End, type Placed, type Project, type Turn } from '@coff/project';
import type { World } from '@coff/world3d';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Entry } from 'virtual:catalogue';
import { Button } from '../parts/Button.tsx';
import { DeskView } from '../parts/DeskView.tsx';
import { Icon } from '../parts/Icon.tsx';
import { duplicate, Inspector, removeTarget } from '../parts/Inspector.tsx';
import { Shelf } from '../parts/Shelf.tsx';
import { WorldView } from '../parts/WorldView.tsx';
import { SampleSource } from '../sample.ts';
import { app, edit, loadItem, redoStep, undoStep, useApp, useProjectReady, useText } from '../store.ts';
import { T } from '../texts.ts';

export function DeskScreen() {
  const text = useText();
  const project = useApp((s) => s.history.now);
  const items = useApp((s) => s.items);
  const id = useApp((s) => s.id);
  const canUndo = useApp((s) => s.history.past.length > 0);
  const canRedo = useApp((s) => s.history.future.length > 0);
  const ready = useProjectReady();
  const desk = useRef<Desk>(null);
  const world = useRef<World>(null);
  const [picked, setPicked] = useState<Target | null>(null);
  const [pointed, setPointed] = useState<End[]>([]);
  const [wiring, setWiring] = useState(false);
  const [solid, setSolid] = useState(false);
  const [sample, setSample] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; note: string } | null>(null);
  const [shelf, setShelf] = useState(() => window.innerWidth > 820);

  // Forget what is picked when it is gone, for example after an undo step.
  const alive = !picked || (picked.type === 'wire' ? project.wires.some((w) => w.id === picked.id) : project.items.some((i) => i.uid === picked.uid));
  const current = alive ? picked : null;
  useEffect(() => setPointed([]), [current, project]);
  useEffect(() => setPicked(null), [id]);

  const source = useMemo(() => (sample ? new SampleSource() : null), [sample]);
  useEffect(() => source?.show(project, items), [source, project, items]);

  const take = async (entry: Entry, at: { x: number; y: number } | null) => {
    const item = await loadItem(entry.id);
    const d = desk.current;
    if (!item || (!d && at)) return;
    const now = app().history.now;
    let middle: [number, number] = d?.middle ?? [0, 0];
    if (at) {
      const inside = document.elementFromPoint(at.x, at.y)?.closest('.drawing');
      if (!inside || !d) return;
      middle = d.toWorld(at.x, at.y);
    }
    const uid = freshId(now, 'i');
    let placed: Placed = { uid, item: entry.id, at: [middle[0] - item.size[0] / 2, middle[1] - item.size[1] / 2], rot: 0 };
    if (!at) placed = beside(placed, now);
    placed = { ...placed, at: snap(placed, item, now, new Map(app().items).set(entry.id, item)) };
    edit({ ...now, items: [...now.items, placed] });
    setPicked({ type: 'item', uid });
    if (!at || !now.items.length) requestAnimationFrame(() => desk.current?.fit());
  };

  const turn = () => {
    const placed = current && 'uid' in current && project.items.find((i) => i.uid === current.uid);
    if (placed) edit({ ...project, items: project.items.map((i) => (i === placed ? { ...i, rot: ((i.rot + 90) % 360) as Turn } : i)) });
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      const mod = e.ctrlKey || e.metaKey;
      const low = e.key.toLowerCase();
      const act = (f: () => void) => {
        e.preventDefault();
        f();
      };
      if (mod && low === 'z') return act(e.shiftKey ? redoStep : undoStep);
      if (mod && low === 'y') return act(redoStep);
      if (mod && low === 's') return act(() => saveFile(project, text(T.untitled)));
      if (e.key === 'Escape') return act(() => (desk.current?.cancel() ? undefined : setPicked(null)));
      if (!mod && low === 'f') return act(() => (solid ? world.current?.fit() : desk.current?.fit()));
      if (!current) return;
      if (e.key === 'Delete' || e.key === 'Backspace') return act(() => (current.type === 'pin' || removeTarget(project, current), setPicked(null)));
      if (current.type === 'wire') return;
      const placed = project.items.find((i) => i.uid === current.uid);
      const item = placed && items.get(placed.item);
      if (!placed || !item) return;
      if (mod && low === 'd') return act(() => setPicked({ type: 'item', uid: duplicate(project, placed, item) }));
      if (!mod && low === 'r') return act(turn);
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step) {
        const d = e.shiftKey ? 12.7 : 2.54;
        // Parts in a breadboard travel with it.
        const along = new Set(item.category === 'breadboard' ? project.items.filter((o) => items.get(o.item) && pluggedHoles(o, items.get(o.item)!, placed, item).length).map((o) => o.uid) : []);
        return act(() => edit({ ...project, items: project.items.map((i) => (i === placed || along.has(i.uid) ? { ...i, at: [i.at[0] + step[0]! * d, i.at[1] + step[1]! * d] } : i)) }, `move.${placed.uid}`));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  /** Next to what is on the desk already, so that nothing covers something else. */
  const beside = (placed: Placed, now: Project): Placed => {
    const boxes = now.items.flatMap((i) => {
      const item = items.get(i.item);
      return item ? [deskBox(i, item)] : [];
    });
    if (!boxes.length) return placed;
    const right = Math.max(...boxes.map((b) => b[0] + b[2]));
    const top = Math.min(...boxes.map((b) => b[1]));
    return { ...placed, at: [right + 20, top] };
  };

  const show = (target: Target | null, x: number, y: number) => {
    const placed = target && 'uid' in target ? project.items.find((i) => i.uid === target.uid) : undefined;
    const item = placed && items.get(placed.item);
    if (!item || !target || target.type === 'item' || target.type === 'wire') return setTip(null);
    if (target.type === 'pin') {
      const pin = item.pins.find((p) => p.id === target.pin);
      return setTip(pin && item.category !== 'breadboard' ? { x, y, title: pin.id, note: (pin.functions ?? []).slice(0, 3).join(' · ') } : null);
    }
    const shape = item.drawing.find((s) => s.id === target.id);
    setTip(shape?.title ? { x, y, title: text(shape.title), note: '' } : null);
  };

  return (
    <div className={`desk ${shelf ? '' : 'no-shelf'}`}>
      <div className="toolbar" role="toolbar">
        <Button look="plain" icon="panel" label={text(T.parts)} aria-pressed={shelf} onClick={() => setShelf(!shelf)} />
        <input className="title" aria-label={text(T.projectName)} placeholder={text(T.untitled)} value={project.name} onChange={(e) => edit({ ...project, name: e.target.value }, 'name')} />
        <Button look="plain" icon="undo" label={`${text(T.undo)} (Ctrl+Z)`} disabled={!canUndo} onClick={undoStep} />
        <Button look="plain" icon="redo" label={`${text(T.redo)} (Ctrl+Y)`} disabled={!canRedo} onClick={redoStep} />
        <Button look="plain" icon="save" label={`${text(T.save)} (Ctrl+S)`} disabled={!project.items.length} onClick={() => saveFile(project, text(T.untitled))} />
        <div className="switch" role="group">
          <button type="button" aria-pressed={!solid} onClick={() => setSolid(false)}>
            {text(T.flat)}
          </button>
          <button type="button" aria-pressed={solid} onClick={() => (setTip(null), setSolid(true))}>
            {text(T.solid)}
          </button>
        </div>
        <button type="button" className="toggle" aria-pressed={sample} title={text(T.sampleHint)} onClick={() => setSample(!sample)}>
          <Icon name="pulse" />
          {text(T.sample)}
        </button>
      </div>
      {shelf && <Shelf onTake={(e, at) => void take(e, at)} />}
      <div className="stage" onPointerLeave={() => setTip(null)}>
        {solid ? (
          <WorldView world={world} project={project} items={items} picked={current} live={source} onPick={setPicked} />
        ) : (
          <DeskView desk={desk} project={project} items={items} picked={current} pointed={pointed} live={source} fitKey={`${id}${ready}`} onPick={setPicked} onEdit={(p) => edit(p)} onHover={show} onWiring={(f) => setWiring(!!f)} />
        )}
        {!project.items.length && (
          <div className="empty">
            <strong>{text(T.emptyDesk)}</strong>
            {text(T.emptyDeskText)}
          </div>
        )}
        {sample && <p className="ribbon">{text(T.sampleNote)}</p>}
        {wiring && <p className="ribbon low">{text(T.wiringHint)}</p>}
        <div className="zoom">
          <Button look="plain" icon="plus" label={text(T.zoomIn)} onClick={() => (solid ? world.current?.zoomBy(1.35) : desk.current?.zoomBy(1.5))} />
          <Button look="plain" icon="minus" label={text(T.zoomOut)} onClick={() => (solid ? world.current?.zoomBy(1 / 1.35) : desk.current?.zoomBy(1 / 1.5))} />
          <Button look="plain" icon="fit" label={`${text(T.fit)} (F)`} onClick={() => (solid ? world.current?.fit() : desk.current?.fit())} />
        </div>
        {tip && !solid && !wiring && (
          <div className="tip" style={{ left: tip.x, top: tip.y }}>
            <strong>{tip.title}</strong>
            {tip.note && <span>{tip.note}</span>}
          </div>
        )}
      </div>
      <Inspector project={project} items={items} picked={current} onPick={setPicked} onPoint={setPointed} onWire={(e) => (setSolid(false), requestAnimationFrame(() => desk.current?.startWire(e)))} />
    </div>
  );
}

function saveFile(project: Project, fallback: string): void {
  const name = project.name || fallback;
  const url = URL.createObjectURL(new Blob([writeProject({ ...project, name })], { type: 'application/json' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[\\/:*?"<>|]+/g, ' ').trim()}.coff` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
