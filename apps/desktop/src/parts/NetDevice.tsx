import type { Text } from '@coff/catalog';
import { zip } from '@coff/project';
import { useEffect, useId, useRef, useState } from 'react';
import python from '../../../../firmware/coff-link-pi/coff_link.py?raw';
import { connectDevice, isBoard, leaveDevice, useHome, watchDevice, type DeviceTrouble } from '../home.ts';
import type { HomeDevice, Thing } from '../home-devices.ts';
import { libraryFiles } from '../link.ts';
import { handOver } from '../save.ts';
import { installed } from '../shell.ts';
import { useApp, useText } from '../store.ts';
import { DEVICE_WHY, DEVICES, N, type DeviceKind } from '../texts-network.ts';
import { Button, CopyButton } from './Button.tsx';
import { Icon } from './Icon.tsx';
import { usePercent } from './numbers.ts';

const WHY: Record<DeviceTrouble, Text> = { ...DEVICE_WHY, address: N.devAddressBad, short: N.devPasswordShort };
const KINDS = Object.keys(DEVICES) as DeviceKind[];

const lines = (turkish: boolean): string => `#include <CoffLinkWiFi.h>

void setup() {
  Serial.begin(115200);
  WiFi.begin("${turkish ? 'ağının adı' : 'name of your network'}", "${turkish ? 'ağının parolası' : 'its password'}");
  while (WiFi.status() != WL_CONNECTED) delay(100);
  CoffLinkWiFi.begin(""); // ${turkish ? 'bir parola seç: en az 8 harf' : 'choose a password: at least 8 letters'}
}

void loop() {
  CoffLinkWiFi.update();
}
`;

/** A device that the person has at home: its pins go into the drawing, or its lights and values stand here. */
export function NetDevice() {
  const text = useText();
  const turkish = useApp((s) => s.lang) === 'tr';
  const home = useHome();
  const [kind, setKind] = useState(home.kind);
  const [address, setAddress] = useState(home.address);
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const bad = useId();
  if (!installed())
    return (
      <div className="net-body">
        <p className="quiet">{text(N.devShell)}</p>
      </div>
    );
  if (home.device) return <Home device={home.device} kind={home.kind} address={home.address} />;
  const opening = home.phase === 'opening';
  const board = isBoard(kind);
  const ifAny = (what: Text) => text(N.devIfAny).replace('{what}', text(what));
  return (
    <div className="net-body net-device">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void connectDevice(kind, address, { user, password }, turkish);
        }}
      >
        <label>
          {text(N.devWhat)}
          <select value={kind} onChange={(e) => (setKind(KINDS.find((k) => k === e.target.value)!), setPassword(''))}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {text(DEVICES[k])}
              </option>
            ))}
          </select>
        </label>
        <label>
          {text(N.devAddress)}
          <input value={address} placeholder="192.168.1.20" spellCheck={false} autoCapitalize="off" autoComplete="off" required aria-invalid={home.trouble === 'address'} aria-describedby={home.trouble ? bad : undefined} onChange={(e) => setAddress(e.target.value)} />
        </label>
        {kind === 'esphome' && (
          <label>
            {ifAny(N.devUser)}
            <input value={user} spellCheck={false} autoCapitalize="off" autoComplete="off" onChange={(e) => setUser(e.target.value)} />
          </label>
        )}
        {kind !== 'wled' && (
          <label>
            {board ? text(N.devPassword) : ifAny(N.devPassword)}
            <input type="password" value={password} autoComplete="off" required={board} onChange={(e) => setPassword(e.target.value)} />
          </label>
        )}
        <button type="submit" className="button main" disabled={opening}>
          <Icon name="plug" />
          {text(opening ? N.devConnecting : N.devConnect)}
        </button>
      </form>
      {home.trouble && (
        <p id={bad} className="note caution" role="alert">
          <Icon name="warn" />
          <span>{text(WHY[home.trouble])}</span>
        </p>
      )}
      {board ? (
        <div className="net-how">
          <p>{text(kind === 'pi' ? N.devPi : N.devBoard)}</p>
          {kind === 'pi' ? (
            <Button icon="save" label={text(N.devSavePython)} onClick={() => handOver(new Blob([python], { type: 'text/x-python' }), 'coff_link.py')} />
          ) : (
            <>
              <Button icon="save" label={text(N.devSaveLibrary)} onClick={() => handOver(new Blob([zip(libraryFiles())], { type: 'application/zip' }), 'CoffLink.zip')} />
              <CopyButton label={text(N.copyLines)} words={() => lines(turkish)} />
            </>
          )}
          <p className="quiet">{text(N.devPins)}</p>
        </div>
      ) : (
        <p className="quiet">{text(N.devHome)}</p>
      )}
      <p className="quiet">
        {text(N.devNothing)} {text(N.devUntried)}
      </p>
    </div>
  );
}

/** Lights, switches and values of one device. */
function Home({ device, kind, address }: { device: HomeDevice; kind: DeviceKind; address: string }) {
  const text = useText();
  useEffect(() => watchDevice(device), [device]);
  const { seen, trouble } = device;
  const values = seen?.things.filter((t) => t.kind === 'value') ?? [];
  return (
    <div className="net-body">
      <div className="net-way">
        <p>
          <strong>{seen?.name ?? text(DEVICES[kind])}</strong> <span className="quiet">{[address, seen?.version].filter(Boolean).join(' · ')}</span>
        </p>
        <Button icon="close" label={text(N.devLeave)} onClick={leaveDevice} />
      </div>
      {trouble && (
        <p className="note caution" role="alert">
          <Icon name="warn" />
          <span>{text(WHY[trouble])}</span>
        </p>
      )}
      {!seen && !trouble && <p className="quiet">{text(N.devAsking)}</p>}
      {seen && !seen.things.length && <p className="quiet">{text(N.devEmpty)}</p>}
      {seen && (
        <ul className="net-things">
          {seen.things
            .filter((t) => t.kind !== 'value')
            .map((t) => (
              <Switched key={t.id} device={device} thing={t} />
            ))}
        </ul>
      )}
      {values.length > 0 && (
        <dl className="net-values">
          {values.map((t) => (
            <div key={t.id}>
              <dt>{t.name}</dt>
              <dd>{t.said}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function Switched({ device, thing }: { device: HomeDevice; thing: Thing }) {
  const text = useText();
  const percent = usePercent();
  const [trouble, setTrouble] = useState(false);
  /** What was chosen and is not confirmed yet. */
  const [level, setLevel] = useState<number | null>(null);
  /** What is on its way. Letting go and leaving the slider are one wish, not two. */
  const sent = useRef<number | null>(null);
  const send = (what: Promise<void>) => what.then(() => setTrouble(false), () => setTrouble(true));
  const on = thing.on ?? false;
  const now = level ?? thing.level;
  const done = () => {
    if (level === null || level === sent.current) return;
    sent.current = level;
    void send(device.dim(thing, level)).finally(() => {
      if (sent.current === level) sent.current = null;
      // Somebody may have moved on in the meantime.
      setLevel((l) => (l === level ? null : l));
    });
  };
  return (
    <li>
      <button type="button" role="switch" aria-checked={on} className="net-switch" onClick={() => void send(device.turn(thing, !on))}>
        <i style={thing.colour && on ? { background: `rgb(${thing.colour.join(' ')})` } : undefined} />
        <b>{thing.name}</b>
        <span>{thing.said ?? text(on ? N.devOn : N.devOff)}</span>
      </button>
      {now !== undefined && (
        <label>
          <input type="range" min={1} max={100} value={Math.max(1, Math.round(now * 100))} aria-label={text(N.devLevel).replace('{name}', thing.name)} onChange={(e) => setLevel(Number(e.target.value) / 100)} onPointerUp={done} onKeyUp={done} onBlur={done} />
          <output>{percent(Math.round(now * 100) / 100)}</output>
        </label>
      )}
      {trouble && <span className="bad">{text(DEVICE_WHY.failed)}</span>}
    </li>
  );
}
