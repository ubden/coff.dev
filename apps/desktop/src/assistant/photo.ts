import type { Photo } from '@coff/assistant';

/** How good the picture is kept. Labels and color rings stay readable. */
const QUALITY = 0.86;

/** Width and height with a longest side. A small picture stays as it is. */
export function sizeFor(width: number, height: number, side: number): [width: number, height: number] {
  const scale = Math.min(1, side / Math.max(width, height, 1));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}

/** The pictures among files that were picked, pasted or dropped. */
export const picturesIn = (files: Iterable<File> | null | undefined): File[] => [...(files ?? [])].filter((f) => f.type.startsWith('image/'));

/**
 * Draws a picture anew. What comes out holds only its dots: the place, the time and the name of the camera are gone.
 * Throws when it cannot be read.
 */
export async function photoOf(file: Blob, side: number): Promise<Photo> {
  const picture = await createImageBitmap(file);
  const [width, height] = sizeFor(picture.width, picture.height, side);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  const pen = canvas.getContext('2d')!;
  // A drawing without a background would turn black.
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, width, height);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, 0, 0, width, height);
  picture.close();
  const [head = '', data = ''] = canvas.toDataURL('image/jpeg', QUALITY).split(',');
  if (!head.startsWith('data:image/jpeg') || !data) throw new Error('the picture could not be written');
  return { type: 'image/jpeg', data };
}

export const addressOf = ({ type, data }: Photo): string => `data:${type};base64,${data}`;
