import type { Library } from '../library.ts';
import { M5UNIFIED } from './m5.ts';
import { ATOM_S3, OLD_M5STACK, STICK } from './m5-older.ts';

/** Libraries for the boards of M5Stack. */
export const M5STACK: Record<string, Library> = {
  'M5Unified.h': M5UNIFIED,
  'M5Unified.hpp': M5UNIFIED,
  'M5Stack.h': OLD_M5STACK,
  'M5StickCPlus2.h': STICK,
  'M5AtomS3.h': ATOM_S3,
};
