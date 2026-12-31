import { describe, expect, it } from 'vitest';
import { dockAt, planOf, readRoom, shareAt, USUAL } from '../src/code/cm-room.ts';

describe('the room for the program', () => {
  it('is about 45 percent, and never too little for a line', () => {
    expect(planOf(1920, USUAL.share)).toEqual({ shape: 'beside', code: 864 });
    expect(planOf(1440, USUAL.share)).toEqual({ shape: 'under', code: 648 });
    expect(planOf(1000, USUAL.share).code).toBe(460);
    expect(planOf(1366, 0.1).code).toBe(460);
  });
  it('leaves something for the drawing', () => {
    expect(planOf(1440, 0.95).code).toBe(1060);
    expect(planOf(900, 0.95).code).toBe(520);
  });
  it('gives ready blocks a place of their own, where there is one', () => {
    expect(planOf(1440, USUAL.share, true).code).toBe(648 + 340);
    expect(planOf(1280, USUAL.share, true).code).toBe(900);
    expect(planOf(1100, USUAL.share, true)).toEqual(planOf(1100, USUAL.share));
    for (const width of [1100, 1280, 1440, 1920]) for (const x of [100, 800, 900, 1200]) expect(planOf(width, shareAt(x, width, true), true)).toEqual(planOf(width, (x - (width < 1180 ? 0 : 340)) / width, true));
  });
  it('becomes two tabs in a narrow window', () => {
    expect(planOf(899, USUAL.share).shape).toBe('tabs');
    expect(planOf(375, USUAL.share)).toEqual({ shape: 'tabs', code: 375 });
  });
  it('follows the divider', () => {
    expect(shareAt(700, 1400)).toBe(0.5);
    expect(planOf(1400, shareAt(100, 1400)).code).toBe(460);
    expect(dockAt(0.95, 800)).toBe(0.75);
    expect(dockAt(0, 800)).toBe(0.15);
  });
  it('is as usual when what was kept makes no sense', () => {
    expect(readRoom(null)).toEqual(USUAL);
    expect(readRoom('nonsense')).toEqual(USUAL);
    expect(readRoom('{"share":"x","dock":9,"letters":3,"folded":1}')).toEqual({ share: USUAL.share, dock: 0.75, folded: false, letters: 12 });
    expect(readRoom('{"share":0.6,"folded":true}')).toMatchObject({ share: 0.6, folded: true });
  });
});
