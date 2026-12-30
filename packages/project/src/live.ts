/** What is known about a pin right now. */
export interface PinState {
  /** Digital level: lit or dark. */
  on?: boolean;
  /** Brightness of a light, 0 to 1. Left out: full. */
  level?: number;
  /** Color of a light that can have any, as 0xrrggbb. */
  color?: number;
  volts?: number;
}

/** What a display shows. */
export interface Picture {
  readonly width: number;
  readonly height: number;
  /** Another number for another picture. */
  readonly version: number;
  /** Red, green, blue and how much it covers, 0 to 255 each. */
  readonly pixels: Uint8ClampedArray;
}

/**
 * Where live values come from. The desk only knows this interface, so a simulation, a board on USB and
 * a device in the network look the same. `sample` values are made up to show how the screen looks and
 * have to be labelled as such.
 */
export interface PinSource {
  readonly kind: 'sample' | 'simulation' | 'usb' | 'network';
  read(uid: string, pin: string): PinState | undefined;
  /** The picture on a display that is on. */
  screen?(uid: string): Picture | undefined;
  /** How far the piece of a motor or a knob has turned that turns, in degrees clockwise. */
  turn?(uid: string): number | undefined;
  /** How far a stick is pushed to the right and down, -1 to 1 each. */
  lean?(uid: string): readonly [x: number, y: number] | undefined;
  /** This part burnt out. */
  burnt?(uid: string): boolean;
  /** Amperes in a wire from its first end to the second, for sources that know them. */
  wire?(id: string): number | undefined;
  /** Calls back after values changed. Returns a function that ends it. */
  subscribe(changed: () => void): () => void;
}
