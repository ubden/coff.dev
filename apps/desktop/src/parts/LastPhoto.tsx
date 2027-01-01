import type { Photo } from '@coff/sketch';
import { useEffect, useRef } from 'react';
import { useText } from '../store.ts';
import { T } from '../texts.ts';

/** The picture that the program took last with the camera of its board, small enough for the panel. */
export function LastPhoto({ photo }: { photo: Photo | undefined }) {
  const text = useText();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const at = canvas.current;
    if (!photo || !at) return;
    // Large pictures have more dots than the panel has room for.
    const every = Math.ceil(photo.width / 480);
    const [width, height] = [Math.floor(photo.width / every), Math.floor(photo.height / every)];
    const dots = new ImageData(width, height);
    for (let y = 0, i = 0; y < height; y++)
      for (let x = 0; x < width; x++, i += 4) {
        const from = (y * every * photo.width + x * every) * 3;
        dots.data.set([photo.rgb[from]!, photo.rgb[from + 1]!, photo.rgb[from + 2]!, 255], i);
      }
    [at.width, at.height] = [width, height];
    at.getContext('2d')!.putImageData(dots, 0, 0);
  }, [photo]);
  if (!photo) return <p className="quiet">{text(T.noPhoto)}</p>;
  return (
    <figure className="photo">
      <canvas ref={canvas} role="img" aria-label={text(T.lastPhoto)} />
      <figcaption>
        {text(T.lastPhoto)}
        <b>
          {photo.width} × {photo.height}
        </b>
      </figcaption>
    </figure>
  );
}
