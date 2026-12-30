import { useEffect, useMemo, useRef, useState } from 'react';
import { from565, pack565, packMono, toCode, toMono, type Picture } from '../bitmap.ts';
import { handOver } from '../files.ts';
import { useText } from '../store.ts';
import { T, TOOL } from '../texts.ts';
import { Button } from './Button.tsx';
import { NumberField } from './NumberField.tsx';
import { useNumber } from './Pins.tsx';

const SCREENS = [
  { id: 'oled', name: 'OLED 128 x 64 (SSD1306)', width: 128, height: 64, color: false },
  { id: 'oled-32', name: 'OLED 128 x 32 (SSD1306)', width: 128, height: 32, color: false },
  { id: 'tft-160', name: 'TFT 128 x 160 (ST7735)', width: 128, height: 160, color: true },
  { id: 'tft-240', name: 'TFT 240 x 240 (ST7789)', width: 240, height: 240, color: true },
  { id: 'tft-320', name: 'TFT 240 x 320 (ILI9341)', width: 240, height: 320, color: true },
] as const;

/** Lines of the program that are shown; the file has all of them. */
const SHOWN = 12;

/** Turns a picture into an array for the program of a display. */
export function PictureTool() {
  const text = useText();
  const number = useNumber();
  const [picture, setPicture] = useState<ImageBitmap | null>(null);
  const [failed, setFailed] = useState(false);
  const [screen, setScreen] = useState<(typeof SCREENS)[number]>(SCREENS[0]);
  const [size, setSize] = useState({ width: 128, height: 64 });
  const [fill, setFill] = useState(false);
  const [options, setOptions] = useState({ threshold: 128, dither: true, invert: false });
  const [copied, setCopied] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const { width, height } = size;
  const made = useMemo(() => {
    const p = scaled(picture, width, height, fill);
    if (screen.color) {
      const colors = pack565(p);
      return { code: toCode(colors, 'picture', width, height), bytes: colors.byteLength, show: (i: number) => from565(colors[i]!) };
    }
    const points = toMono(p, options);
    const bytes = packMono(points, width);
    return { code: toCode(bytes, 'picture', width, height), bytes: bytes.length, show: (i: number): [number, number, number] => (points[i] ? [214, 238, 255] : [6, 10, 14]) };
  }, [picture, width, height, fill, screen.color, options]);

  useEffect(() => {
    const ctx = canvas.current!.getContext('2d')!;
    const out = ctx.createImageData(width, height);
    for (let i = 0; i < width * height; i++) out.data.set([...made.show(i), 255], i * 4);
    ctx.putImageData(out, 0, 0);
  }, [made]);
  useEffect(() => () => picture?.close(), [picture]);

  const open = (f: File | undefined) => {
    if (!f) return;
    createImageBitmap(f).then(
      (b) => (setPicture(b), setFailed(false)),
      () => setFailed(true),
    );
  };
  const use = screen.color ? `tft.drawRGBBitmap(0, 0, picture, ${width}, ${height});` : `display.drawBitmap(0, 0, picture, ${width}, ${height}, SSD1306_WHITE);`;
  const lines = made.code.split('\n');

  return (
    <>
      <p className="lead">{text(TOOL.pictureNote)}</p>
      <div className="sum" onDragOver={(e) => e.preventDefault()} onDrop={(e) => (e.preventDefault(), open(e.dataTransfer.files[0]))}>
        <div className="fields">
          <Button look="main" icon="open" label={text(TOOL.pictureOpen)} onClick={() => file.current?.click()} />
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => (open(e.target.files?.[0]), (e.target.value = ''))} />
          {failed && <p className="note caution">{text(TOOL.pictureBad)}</p>}
          <label>
            <span>{text(TOOL.screen)}</span>
            <select
              value={screen.id}
              onChange={(e) => {
                const s = SCREENS.find((x) => x.id === e.target.value)!;
                setScreen(s);
                setSize({ width: s.width, height: s.height });
              }}
            >
              {SCREENS.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <div className="pair">
            <NumberField label={text(TOOL.width)} value={width} min={1} max={480} whole onChange={(v) => setSize({ ...size, width: v })} />
            <NumberField label={text(TOOL.height)} value={height} min={1} max={480} whole onChange={(v) => setSize({ ...size, height: v })} />
          </div>
          <Check label={text(TOOL.pictureFill)} on={fill} set={setFill} />
          {!screen.color && (
            <>
              <Check label={text(TOOL.pictureDither)} on={options.dither} set={(dither) => setOptions({ ...options, dither })} />
              <Check label={text(TOOL.pictureInvert)} on={options.invert} set={(invert) => setOptions({ ...options, invert })} />
              <label>
                <span>{text(TOOL.pictureThreshold)}</span>
                <input type="range" min={1} max={255} value={options.threshold} onChange={(e) => setOptions({ ...options, threshold: e.target.valueAsNumber })} />
              </label>
            </>
          )}
        </div>
        <div className="answer">
          <canvas ref={canvas} width={width} height={height} className="pixels" style={{ aspectRatio: `${width} / ${height}` }} role="img" aria-label={text(TOOL.picturePreview)} />
          <p>
            <strong>{`${number(made.bytes)} ${text(TOOL.bytes)}`}</strong> {text(made.bytes > 30_000 ? TOOL.pictureBig : TOOL.pictureFits)}
          </p>
        </div>
      </div>
      <pre className="code">
        <code>
          {lines.slice(0, SHOWN).join('\n')}
          {lines.length > SHOWN && `\n  … ${number(lines.length - SHOWN)} ${text(TOOL.moreLines)}`}
          {`\n\n// ${text(TOOL.pictureUse)}\n${use}`}
        </code>
      </pre>
      <div className="actions">
        <Button
          icon="copy"
          label={text(copied ? T.copied : TOOL.pictureCopy)}
          onClick={() =>
            void navigator.clipboard.writeText(made.code).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            })
          }
        />
        <Button icon="save" label="picture.h" onClick={() => handOver(new Blob([`#pragma once\n#include <Arduino.h>\n\n${made.code}`], { type: 'text/plain' }), 'picture.h')} />
      </div>
    </>
  );
}

function Check({ label, on, set }: { label: string; on: boolean; set: (on: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
}

/** The picture in the size of the screen, or a sample while there is none. */
function scaled(picture: ImageBitmap | null, width: number, height: number, fill: boolean): Picture {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  if (picture) {
    const k = (fill ? Math.max : Math.min)(width / picture.width, height / picture.height);
    const [w, h] = [picture.width * k, picture.height * k];
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, (width - w) / 2, (height - h) / 2, w, h);
  } else {
    // A contact with a live middle, the sign of the program.
    const r = Math.min(width, height) * 0.36;
    ctx.translate(width / 2, height / 2);
    ctx.lineWidth = r * 0.32;
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, 7);
    ctx.stroke();
    ctx.fillStyle = '#2fd86f';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.48, 0, 7);
    ctx.fill();
  }
  return { width, height, data: ctx.getImageData(0, 0, width, height).data };
}
