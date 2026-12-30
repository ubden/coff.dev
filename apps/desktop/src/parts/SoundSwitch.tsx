import { useEffect } from 'react';
import type { Run } from '../run.ts';
import { Loudspeaker } from '../sound.ts';
import { setSound, useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';

const speaker = new Loudspeaker();

/** Lets the circuit be heard, and switches its sound off. There is nothing to see while it has no buzzer or speaker. */
export function SoundSwitch({ run }: { run: Run | null }) {
  const text = useText();
  const sound = useApp((s) => s.sound);
  useEffect(() => {
    if (!run) return;
    // A page nobody sees stands still, and a tone would go on for ever.
    const connect = () => {
      run.onSound = sound && !document.hidden ? (now) => speaker.play(now) : undefined;
      if (run.onSound) speaker.play(run.sounds);
      else speaker.silence();
    };
    connect();
    document.addEventListener('visibilitychange', connect);
    return () => {
      document.removeEventListener('visibilitychange', connect);
      run.onSound = undefined;
      speaker.silence();
    };
  }, [run, sound]);
  return run?.hasSound ? <Button look="plain" icon={sound ? 'sound' : 'mute'} label={text(sound ? T.soundOff : T.soundOn)} onClick={() => setSound(!sound)} /> : null;
}
