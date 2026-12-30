import type { Desk, Target } from '@coff/canvas';
import { beside, freshId, moveItem, snap, turnItem, withoutItem, writeProject, type End, type Placed } from '@coff/project';
import type { World } from '@coff/world3d';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Entry } from 'virtual:catalogue';
import { fileName, handOver } from '../files.ts';
import { Button } from '../parts/Button.tsx';
import { DeskView } from '../parts/DeskView.tsx';
import { Icon } from '../parts/Icon.tsx';
import { duplicate, Inspector } from '../parts/Inspector.tsx';
import { SheetDialog } from '../parts/SheetDialog.tsx';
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
  /** Pin a wire should start at once the drawing is there. */
  const [wireFrom, setWireFrom] = useState<End | null>(null);
  const [solid, setSolid] = useState(false);
  const [sample, setSample] = useState(false);
  const [tip, setTip] = useState<{ x: number; y: number; title: string; note: string } | null>(null);
  const [sheet, setSheet] = useState(false);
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
    if (!item) return;
    if (at && !document.elementFromPoint(at.x, at.y)?.closest('.drawing')) return;
    const d = desk.current;
    // In 3D there is no place under the pointer, so the item goes next to the others.
    if (!d) at = null;
    const { history, items } = app();
    const now = history.now;
    const middle = at && d ? d.toWorld(at.x, at.y) : (d?.middle ?? [0, 0]);
    const uid = freshId(now, 'i');
    let placed: Placed = { uid, item: entry.id, at: [middle[0] - item.size[0] / 2, middle[1] - item.size[1] / 2], rot: 0 };
    if (!at) placed = beside(placed, now, items);
    placed = { ...placed, at: snap(placed, item, now, items) };
    edit({ ...now, items: [...now.items, placed] });
    setPicked({ type: 'item', uid });
    if (!at || !now.items.length) requestAnimationFrame(() => (desk.current ?? world.current)?.fit());
  };

  const pick = (t: Target | null) => {
    // While a wire is being drawn, a pin picked in a list ends it as a click in the drawing would.
    if (wiring && t?.type === 'pin' && desk.current?.finishWire([t.uid, t.pin])) return;
    setPicked(t);
  };

  const save = () => {
    // A number that is still being typed counts too.
    (document.activeElement as HTMLElement | null)?.blur();
    const now = app().history.now;
    if (!now.items.length) return;
    const name = now.name || text(T.untitled);
    handOver(new Blob([writeProject({ ...now, name })], { type: 'application/json' }), `${fileName(name)}.coff`);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const low = e.key.toLowerCase();
      const act = (f: () => void) => {
        e.preventDefault();
        f();
      };
      if (mod && low === 's') return act(save);
      if ((e.target as HTMLElement).closest('input, textarea, select, dialog')) return;
      if (mod && low === 'z') return act(e.shiftKey ? redoStep : undoStep);
      if (mod && low === 'y') return act(redoStep);
      if (e.key === 'Escape') return act(() => (desk.current?.cancel() ? undefined : setPicked(null)));
      if (!mod && low === 'f') return act(() => (solid ? world.current?.fit() : desk.current?.fit()));
      if (!current) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (current.type === 'item') return act(() => (edit(withoutItem(project, current.uid)), setPicked(null)));
        if (current.type === 'wire') return act(() => (edit({ ...project, wires: project.wires.filter((w) => w.id !== current.id) }), setPicked(null)));
        return act(() => setPicked(null));
      }
      if (current.type === 'wire') return;
      const placed = project.items.find((i) => i.uid === current.uid);
      const item = placed && items.get(placed.item);
      if (!placed || !item) return;
      if (mod && low === 'd') return act(() => setPicked({ type: 'item', uid: duplicate(project, placed, item) }));
      if (!mod && low === 'r') return act(() => edit(turnItem(project, items, placed.uid)));
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step) {
        const d = e.shiftKey ? 12.7 : 2.54;
        return act(() => edit(moveItem(project, items, placed.uid, [step[0]! * d, step[1]! * d]), `move.${placed.uid}`));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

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
        <Button look="plain" icon="save" label={`${text(T.save)} (Ctrl+S)`} disabled={!project.items.length} onClick={save} />
        <Button look="plain" icon="picture" label={text(T.takeOut)} disabled={!project.items.length} onClick={() => setSheet(true)} />
        <div className="switch" role="group">
          <button type="button" aria-pressed={!solid} onClick={() => setSolid(false)}>
            {text(T.flat)}
          </button>
          <button type="button" aria-pressed={solid} onClick={() => (setTip(null), setWiring(false), setSolid(true))}>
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
          <DeskView desk={desk} project={project} items={items} picked={current} pointed={pointed} live={source} fitKey={`${id}${ready}`} onPick={setPicked} onEdit={(p) => edit(p)} onHover={show} onWiring={(f) => setWiring(!!f)} wireFrom={wireFrom} onWireStarted={() => setWireFrom(null)} />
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
      {sheet && <SheetDialog project={project} items={items} onClose={() => setSheet(false)} />}
      <Inspector project={project} items={items} picked={current} onPick={pick} onPoint={setPointed} onWire={(e) => (setSolid(false), setWireFrom(e))} />
    </div>
  );
}
