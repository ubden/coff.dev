import type { Photo } from '@coff/sketch';
import { useEffect, useRef, useState } from 'react';
import type { Run } from '../run.ts';
import { useText } from '../store.ts';
import { T } from '../texts.ts';

/** Large enough for the usual sizes of a small camera. */
const [WIDTH, HEIGHT] = [640, 480];

/** The middle of a picture or of a running video, in the shape of a camera picture. */
function seen(from: CanvasImageSource, width: number, height: number): Photo | undefined {
  if (!width || !height) return undefined;
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const scale = Math.max(WIDTH / width, HEIGHT / height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.drawImage(from, (WIDTH - width * scale) / 2, (HEIGHT - height * scale) / 2, width * scale, height * scale);
  const { data } = ctx.getImageData(0, 0, WIDTH, HEIGHT);
  const rgb = new Uint8Array(WIDTH * HEIGHT * 3);
  for (let i = 0, n = 0; i < data.length; i += 4) {
    rgb[n++] = data[i]!;
    rgb[n++] = data[i + 1]!;
    rgb[n++] = data[i + 2]!;
  }
  return { width: WIDTH, height: HEIGHT, rgb };
}

/** The person holds something before the camera of a board: their own camera, or a picture. Nothing of it leaves the computer. */
export function OwnView({ run, uid, view }: { run: Run; uid: string; view: number }) {
  const text = useText();
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [still, setStill] = useState<Photo | null>(null);
  const [failed, setFailed] = useState<keyof typeof T | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const on = stream || still;

  // A button for another view takes it away again.
  useEffect(() => (setStream(null), setStill(null)), [view, uid]);
  useEffect(() => () => stream?.getTracks().forEach((track) => track.stop()), [stream]);
  useEffect(() => {
    if (!on) return;
    const video = stream && Object.assign(document.createElement('video'), { srcObject: stream, muted: true, playsInline: true });
    void video?.play().catch(() => undefined);
    // Again and again, because a program that starts anew has not seen it yet.
    const give = () => {
      const picture = video ? seen(video, video.videoWidth, video.videoHeight) : still!;
      if (picture) run.show(uid, picture);
    };
    give();
    const timer = setInterval(give, 200);
    return () => clearInterval(timer);
  }, [on, run, uid]);

  const film = () =>
    navigator.mediaDevices?.getUserMedia({ video: { width: WIDTH, height: HEIGHT }, audio: false }).then(
      (s) => (setStream(s), setStill(null), setFailed(null)),
      () => setFailed('ownNone'),
    ) ?? setFailed('ownNone');
  const open = (f: File | undefined) => {
    if (!f) return;
    createImageBitmap(f).then(
      (b) => (setStill(seen(b, b.width, b.height) ?? null), b.close(), setStream(null), setFailed(null)),
      () => setFailed('ownBroken'),
    );
  };
  const away = () => (setStream(null), setStill(null), run.show(uid, undefined));

  return (
    <div className="before">
      <div className="remote">
        <button type="button" className={`press ${stream ? 'down' : ''}`} aria-pressed={!!stream} onClick={() => (stream ? away() : void film())}>
          {text(T.ownCamera)}
        </button>
        <button type="button" className={`press ${still ? 'down' : ''}`} aria-pressed={!!still} onClick={() => (still ? away() : file.current?.click())}>
          {text(T.ownPicture)}
        </button>
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => (open(e.target.files?.[0]), (e.target.value = ''))} />
      </div>
      {on && <p className="quiet">{text(T.ownStays)}</p>}
      {failed && (
        <p className="quiet" role="alert">
          {text(T[failed] as { tr: string; en: string })}
        </p>
      )}
    </div>
  );
}
