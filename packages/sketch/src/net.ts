import type { World } from './machine.ts';

/** The network around the desk: an access point, the phone of the person, and the boards that joined. */
export class Net {
  /** The program of a board starts again or is gone: nothing of what it opened is there any more. */
  forget(_world: World): void {}
}
