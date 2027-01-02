import { useSyncExternalStore } from 'react';
import { addressOf, homeDevice, Reach, type HomeDevice, type HomeKind, type HomeTrouble, type Login } from './home-devices.ts';
import { link } from './link.ts';
import { AIR_PORT, AirError, fitsPassword, WifiTransport, type AirTrouble } from './link-wifi.ts';
import type { DeviceKind } from './texts-network.ts';
import { wires } from './wires.ts';

/** The one device of the person that the window of the network shows. It is only asked as long as somebody looks. */

export type DeviceTrouble = HomeTrouble | AirTrouble | 'cancelled' | 'address' | 'short';
interface State {
  phase: 'off' | 'opening' | 'on';
  kind: DeviceKind;
  /** As it was typed. */
  address: string;
  device: HomeDevice | null;
  trouble: DeviceTrouble | null;
  /** Another number after each answer. */
  version: number;
}

const KEPT = 'coff.device';
function kept(): Pick<State, 'kind' | 'address'> {
  const usual = { kind: 'board', address: '' } as const;
  try {
    const got = JSON.parse(localStorage.getItem(KEPT) ?? '{}') as Record<string, unknown>;
    const kind = (['board', 'pi', 'wled', 'tasmota', 'esphome'] as const).find((k) => k === got.kind);
    return kind && typeof got.address === 'string' ? { kind, address: got.address.slice(0, 300) } : usual;
  } catch {
    return usual;
  }
}

let state: State = { phase: 'off', ...kept(), device: null, trouble: null, version: 0 };
const listeners = new Set<() => void>();
const set = (next: Partial<State>): void => {
  state = { ...state, ...next, version: state.version + 1 };
  for (const l of listeners) l();
};
export const useHome = (): State =>
  useSyncExternalStore(
    (l) => (listeners.add(l), () => listeners.delete(l)),
    () => state,
  );

export const isBoard = (kind: DeviceKind): kind is 'board' | 'pi' => kind === 'board' || kind === 'pi';
const usualPort = (kind: DeviceKind): number => (isBoard(kind) ? AIR_PORT : 80);
const why = (e: unknown): DeviceTrouble => (e instanceof AirError ? e.why : 'failed');

let turn = 0;
export function leaveDevice(): void {
  turn++;
  state.device?.stop();
  if (state.phase !== 'off' || state.trouble) set({ phase: 'off', device: null, trouble: null });
}

/** Goes to the address that the person has typed, after the system has asked about it. */
export async function connectDevice(kind: DeviceKind, typed: string, login: Login, turkish: boolean): Promise<void> {
  const lines = wires();
  if (!lines || state.phase === 'opening') return;
  leaveDevice();
  const mine = ++turn;
  set({ kind, address: typed });
  const to = addressOf(typed, usualPort(kind));
  if (!to) return set({ trouble: 'address' });
  if (isBoard(kind) && !fitsPassword(login.password)) return set({ trouble: 'short' });
  set({ phase: 'opening' });
  try {
    // The password stays out of this.
    localStorage.setItem(KEPT, JSON.stringify({ kind, address: typed }));
  } catch {
    // Then it has to be typed again next time.
  }
  const yes = await lines.allow(to.host, to.port, turkish).catch(() => false);
  if (mine !== turn) return;
  if (!yes) return set({ phase: 'off', trouble: 'cancelled' });
  if (!isBoard(kind)) return set({ phase: 'on', device: homeDevice(kind satisfies HomeKind, new Reach(lines, to.host, to.port), login) });
  try {
    const line = await WifiTransport.call(lines, to.host, to.port, login.password);
    if (mine !== turn) return void line.close();
    set({ phase: 'off' });
    // From here on it is a board on a line, like one on the USB cable.
    await link.connect(line);
  } catch (e) {
    if (mine === turn) set({ phase: 'off', trouble: why(e) });
  }
}

/** Asks the device as long as this is not called back. */
export function watchDevice(device: HomeDevice): () => void {
  device.start(() => set({}));
  return () => device.stop();
}
