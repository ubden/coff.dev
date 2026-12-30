/** What is known about a pin right now. */
export interface PinState {
  /** Digital level: lit or dark. */
  on?: boolean;
  volts?: number;
}

/**
 * Where live values come from. The desk only knows this interface, so a simulation, a board on USB and
 * a device in the network look the same. `sample` values are made up to show how the screen looks and
 * have to be labelled as such.
 */
export interface PinSource {
  readonly kind: 'sample' | 'simulation' | 'usb' | 'network';
  read(uid: string, pin: string): PinState | undefined;
  /** Calls back after values changed. Returns a function that ends it. */
  subscribe(changed: () => void): () => void;
}
