import '../style-motion.css';
import { useEffect, useRef, useState } from 'react';
import { fileName } from '../files.ts';
import { handOver } from '../save.ts';
import { canFilm, pictureOf, SceneFilm, type Filmed } from '../scene-film.ts';
import { say, useText } from '../store.ts';
import { M } from '../texts-motion.ts';
import { Button } from './Button.tsx';

interface Props {
  scene: Filmed;
  /** For the files that are saved. */
  name: string;
  /** The circuit stands beside the scene. Undefined where there is no room for it. */
  beside?: boolean | undefined;
  onBeside?: ((on: boolean) => void) | undefined;
}

/** What one can do with the scene itself: fill the screen with it, save a picture or a film of it, see the circuit beside it. */
export function SceneTools({ scene, name, beside, onBeside }: Props) {
  const text = useText();
  const [seconds, setSeconds] = useState<number>();
  const film = useRef<SceneFilm | null>(null);
  const node = useRef<HTMLDivElement>(null);
  const [whole, setWhole] = useWhole(() => node.current?.closest<HTMLElement>('.stage, .item-drawing') ?? null);
  useEffect(() => () => film.current?.stop(), [scene]);

  const file = `${fileName(name) || text(M.sceneName)}`;
  const shoot = () => void pictureOf(scene).then((picture) => picture && handOver(picture, `${file}.png`));
  const record = () => {
    if (film.current) return film.current.stop();
    if (!canFilm()) return say(M.noFilm);
    setSeconds(0);
    const made = (film.current = new SceneFilm(scene, setSeconds));
    void made.done.then((got) => {
      film.current = null;
      setSeconds(undefined);
      if (got) handOver(got.film, `${file}.${got.ending}`);
      else say(M.noFilm);
    });
  };
  return (
    <div className="scene-tools" ref={node}>
      {seconds !== undefined && <span className="filming-now" role="status">{text(M.filming).replace('{}', String(seconds))}</span>}
      <div className="tools-box">
        {onBeside && <Button look="plain" icon="panel" label={text(M.beside)} aria-pressed={!!beside} onClick={() => onBeside(!beside)} />}
        <Button look="plain" icon="picture" label={text(M.picture)} onClick={shoot} />
        <Button look="plain" icon={seconds === undefined ? 'film' : 'stop'} label={text(seconds === undefined ? M.film : M.filmStop)} aria-pressed={seconds !== undefined} onClick={record} />
        <Button look="plain" icon={whole ? 'narrow' : 'wide'} label={text(whole ? M.leaveWhole : M.whole)} aria-pressed={whole} onClick={() => setWhole(!whole)} />
      </div>
    </div>
  );
}

/** Lets something cover the whole window, and the whole screen where the browser allows that. Escape brings it back. */
function useWhole(find: () => HTMLElement | null): [boolean, (on: boolean) => void] {
  const [whole, setWhole] = useState(false);
  useEffect(() => {
    if (!whole) return;
    const it = find();
    it?.classList.add('whole');
    void document.documentElement.requestFullscreen?.().catch(() => undefined);
    const leave = () => document.fullscreenElement || setWhole(false);
    // Without a real full screen nobody else listens to this key.
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setWhole(false);
    };
    document.addEventListener('fullscreenchange', leave);
    window.addEventListener('keydown', key, true);
    return () => {
      it?.classList.remove('whole');
      document.removeEventListener('fullscreenchange', leave);
      window.removeEventListener('keydown', key, true);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, [whole]);
  return [whole, setWhole];
}
