import { Desk, type DeskEvents, type Probe, type Target } from '@coff/canvas';
import type { End, Items, PinSource, Project } from '@coff/project';
import { useEffect, useRef, useState, type Ref } from 'react';
import { useEasing } from '../saving.ts';
import { useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { MiniMap } from './MiniMap.tsx';

interface Props {
  project: Project;
  items: Items;
  picked: Target | null;
  pointed?: End[];
  /** What a sentence speaks about. */
  flashed?: readonly Target[];
  live?: PinSource | null;
  /** Leads of the meter. */
  probes?: Probe[];
  locked?: boolean;
  /** Also shows what the boards have their power from. */
  cables?: boolean;
  /** Boards whose plug is out, with commas between them. */
  pulled?: string;
  /** Shows where on the desk one is, while not everything is on the screen. */
  map?: boolean;
  /** Changes when the view should show everything again. */
  fitKey?: string;
  /** Pixels at the upper edge where buttons lie over the drawing. */
  top?: number;
  desk?: Ref<Desk | null>;
  /** Starts a wire at this pin as soon as the drawing is there. */
  wireFrom?: End | null;
  onWireStarted?: () => void;
  onPick?: (t: Target | null) => void;
  onEdit?: (p: Project) => void;
  onHover?: DeskEvents['hover'];
  onWiring?: DeskEvents['wiring'];
  /** Has to be there from the start. */
  onJoin?: NonNullable<DeskEvents['join']>;
  /** Has to be there from the start. */
  onHold?: NonNullable<DeskEvents['hold']>;
}

const NONE: End[] = [];
const NO_TARGETS: Target[] = [];
const NO_PROBES: Probe[] = [];

/** React shell around the drawing. */
export function DeskView(props: Props) {
  const { project, items, picked, pointed = NONE, flashed = NO_TARGETS, live = null, probes = NO_PROBES, locked = false, cables = false, pulled = '', fitKey = '', wireFrom = null } = props;
  const host = useRef<HTMLDivElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [desk, setDesk] = useState<Desk | null>(null);
  const [failed, setFailed] = useState(false);
  const [losses, setLosses] = useState(0);
  const lang = useApp((s) => s.lang);
  const look = useApp((s) => s.look);
  const text = useText();

  useEffect(() => {
    let gone = false;
    let made: Desk | null = null;
    Desk.create(
      host.current!,
      {
        pick: (t) => latest.current.onPick?.(t),
        edit: (p) => latest.current.onEdit?.(p),
        hover: (...what) => latest.current.onHover?.(...what),
        wiring: (e) => latest.current.onWiring?.(e),
        ...(props.onJoin && { join: (...what) => latest.current.onJoin!(...what) }),
        ...(props.onHold && { hold: (...what) => latest.current.onHold!(...what) }),
        lost: () => {
          setDesk(null);
          setLosses((n) => n + 1);
        },
      },
      // A card that fails again and again is left alone.
      losses > 1,
    ).then(
      (d) => {
        if (gone) return d.destroy();
        made = d;
        setDesk(d);
        hand(latest.current.desk, d);
      },
      () => !gone && setFailed(true),
    );
    return () => {
      gone = true;
      made?.destroy();
      hand(latest.current.desk, null);
    };
  }, [losses]);

  useEffect(() => desk?.setLang(lang), [desk, lang]);
  useEffect(() => desk?.setLook(look), [desk, look]);
  useEffect(() => desk?.setLocked(locked), [desk, locked]);
  useEffect(() => desk?.show(project, items, cables, pulled), [desk, project, items, cables, pulled]);
  useEffect(() => desk?.setLive(live), [desk, live, lang]);
  useEasing(desk, !!live);
  useEffect(() => desk?.pick(picked), [desk, picked]);
  useEffect(() => desk?.point(pointed), [desk, pointed]);
  useEffect(() => desk?.flash(flashed), [desk, flashed]);
  useEffect(() => desk?.probe(probes), [desk, probes]);
  useEffect(() => desk?.fit(undefined, true, props.top), [desk, fitKey]);
  useEffect(() => {
    if (!desk || !wireFrom) return;
    desk.startWire(wireFrom);
    latest.current.onWireStarted?.();
  }, [desk, wireFrom]);

  return (
    <>
      <div className="drawing" ref={host} role="img" aria-label={text(T.drawing)}>
        {failed && <p className="empty">{text(T.noGraphics)}</p>}
      </div>
      {props.map && desk && <MiniMap desk={desk} project={project} items={items} />}
    </>
  );
}

function hand(ref: Ref<Desk | null> | undefined, value: Desk | null): void {
  if (typeof ref === 'function') ref(value);
  else if (ref) ref.current = value;
}
