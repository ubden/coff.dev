import type { Body, Fit } from '@coff/robot';
import { withExtras } from './extras.ts';
import { armFrame } from './frame-arm.ts';
import { balanceFrame } from './frame-balance.ts';
import { beltFrame } from './frame-belt.ts';
import { bipedFrame } from './frame-biped.ts';
import { carFrame } from './frame-car.ts';
import { droneFrame } from './frame-drone.ts';
import { handFrame } from './frame-hand.ts';
import { legFrame } from './frame-legs.ts';
import { ownFrame } from './frame-own.ts';
import { plotterFrame } from './frame-plotter.ts';
import { turretFrame } from './frame-turret.ts';
import { trackFrame, wheelFrame } from './frame-wheels.ts';
import type { Frame, ItemOf } from './workshop.ts';

/** Builds the mechanics of each kind of robot. */
export const FRAMES: Record<Body, (fit: Fit, itemOf: ItemOf) => Frame> = {
  wheels: withExtras(wheelFrame),
  tracks: withExtras(trackFrame),
  mecanum: withExtras(wheelFrame),
  car: withExtras(carFrame),
  plotter: plotterFrame,
  drone: droneFrame,
  balance: balanceFrame,
  arm: armFrame,
  hand: handFrame,
  legs: legFrame,
  biped: bipedFrame,
  belt: beltFrame,
  turret: turretFrame,
  own: ownFrame,
};
