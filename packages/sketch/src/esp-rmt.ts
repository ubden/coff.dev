import type { Text } from '@coff/catalog';
import { after, onlyListens, takes } from './core.ts';
import type { Functions, Library } from './library.ts';
import { Ref, type Machine } from './machine.ts';
import { kindOf, Listener, rmt, Sender, type Pulse, type Rmt } from './rmt.ts';

/** The RMT as Arduino programs for the ESP32 use it: esp32-hal-rmt.h of the core 3.x. */

const mine = (m: Machine): Rmt => rmt(m, m.world);
const [INTO, OUT] = [0, 1];
/** Ticks a second that rmtInit takes. */
const SLOWEST = 312_500;
const FASTEST = 80e6;

/** Which numbers the program gave to rmtInit, to see whether the same comes again. */
const asked = new WeakMap<Sender | Listener, number>();

function init(m: Machine, pin: number, way: number, blocks: number, hertz: number): number {
  const r = mine(m);
  const out = way === OUT;
  const old = r.all.get(pin);
  if (old && old instanceof Sender === out && old.blocks === blocks && asked.get(old) === hertz) return 1;
  if (hertz < SLOWEST || hertz > FASTEST) {
    m.world.note('rmt speed', `rmtInit(${pin}, …) başarısız oldu: ${hertz} Hz olmaz. RMT saniyede 312500 ile 80000000 arasında adım sayabilir. 1000000 yazarsan bir adım 1 mikrosaniyedir.`, `rmtInit(${pin}, …) failed: ${hertz} Hz is not possible. The RMT counts between 312500 and 80000000 ticks a second. With 1000000 one tick is 1 microsecond.`);
    return 0;
  }
  if (out && onlyListens(m, pin)) {
    m.world.note(`rmt out ${pin}`, `${pin} numaralı pin yalnız giriş olabilir, bu yüzden rmtInit false verdi. Göndermek için başka bir pin seç.`, `Pin ${pin} can only be an input, so rmtInit gave false. Choose another pin to send.`);
    return 0;
  }
  r.drop(pin);
  if (!r.fits(blocks, out)) {
    const [send, hear] = r.kind.blocks;
    m.world.note('rmt full', `rmtInit(${pin}, …) başarısız oldu: RMT belleğinde yer kalmadı. Bu çipte ${r.kind.shared ? `${send} blok` : `göndermek için ${send}, dinlemek için ${hear} blok`} var. RMT_MEM_NUM_BLOCKS_1 kullan ya da rmtDeinit ile bir pini bırak.`, `rmtInit(${pin}, …) failed: the memory of the RMT is full. This chip has ${r.kind.shared ? `${send} blocks` : `${send} blocks to send and ${hear} to listen`}. Use RMT_MEM_NUM_BLOCKS_1, or let go of a pin with rmtDeinit.`);
    return 0;
  }
  const tick = r.tickFor(hertz);
  // The longest quiet that the register can hold.
  const c = out ? r.sender(pin, blocks, tick, m.time) : r.listener(pin, blocks, tick, r.kind.idle / (hertz / 1e6));
  asked.set(c, hertz);
  // The core begins with "done", so that the first request may come.
  if (c instanceof Listener) heard.add(c);
  return after(m, 1000, () => 1) as number;
}

/** The channel of a pin, or a word about what is missing. */
function at<T extends Sender | Listener>(m: Machine, pin: number, kind: new (...args: never[]) => T): T | undefined {
  takes(m, 1, 1);
  const c = mine(m).all.get(pin);
  if (c instanceof kind) return c;
  const mode = (kind as unknown) === Sender ? 'RMT_TX_MODE' : 'RMT_RX_MODE';
  m.world.note(`rmt ${pin}`, c ? `${pin} numaralı pin öteki yön için açılmış. Bunun için rmtInit(${pin}, ${mode}, …) gerekir.` : `${pin} numaralı pin için önce rmtInit(${pin}, ${mode}, RMT_MEM_NUM_BLOCKS_1, 1000000); yaz.`, c ? `Pin ${pin} was opened for the other direction. This needs rmtInit(${pin}, ${mode}, …).` : `Write rmtInit(${pin}, ${mode}, RMT_MEM_NUM_BLOCKS_1, 1000000); for pin ${pin} first.`);
  return undefined;
}

/** Two pulses lie in one number of 32 bits: 15 bits for the length and one for the level, twice. */
function pulsesOf(data: Ref, count: number): Pulse[] {
  const list: Pulse[] = [];
  for (let i = 0; i < count; i++) {
    const word = Number((data.at[data.i + i] as unknown[] | undefined)?.[1] ?? 0);
    list.push([((word >>> 15) & 1) as 0 | 1, word & 0x7fff], [(word >>> 31) as 0 | 1, (word >>> 16) & 0x7fff]);
  }
  return list;
}

/** `rounds`: 1 for once, 0 to go on for ever. */
function send(m: Machine, pin: number, data: Ref | 0, count: number, rounds: number, wait?: number): number {
  const c = at(m, pin, Sender);
  if (!c) return 0;
  const empty = !(data instanceof Ref) || !count;
  if (empty && rounds === 1) return 0;
  if (!c.looping && m.time < c.over) return 0;
  if (empty) return c.stop(m.time), 1;
  const { kind } = mine(m);
  if (rounds !== 1 && count > c.blocks * kind.symbols) m.world.note('rmt loop', `Tekrarlanan bir liste RMT belleğine sığmalı: burada en çok ${c.blocks * kind.symbols} eleman. Listeyi kısalt ya da rmtInit'e daha çok blok ver.`, `A list that repeats has to fit into the memory of the RMT: ${c.blocks * kind.symbols} items here. Make it shorter, or give rmtInit more blocks.`);
  c.send(pulsesOf(data, rounds === 1 ? count : Math.min(count, c.blocks * kind.symbols)), rounds || Infinity, m.time);
  if (wait === undefined) return 1;
  // Until the last pulse is over, or up to the time that the program gave.
  const end = m.time + wait * 1000;
  return after(m, Math.max(0, Math.min(end, c.over) - m.time), () => Number(c.over <= end)) as number;
}

function read(m: Machine, pin: number, data: Ref | 0, count: Ref | 0, wait?: number): number {
  const c = at(m, pin, Listener);
  if (!c) return 0;
  if (!(data instanceof Ref) || !(count instanceof Ref)) return 0;
  const { kind } = mine(m);
  const asks = Number(count.at[count.i]);
  // The older chips cannot hand on a part of the list while more is coming in.
  const most = kind.shared ? Math.min(asks, c.blocks * kind.symbols) : asks;
  let done: number | undefined;
  heard.delete(c);
  c.listen(m.time, 2 * asks, (pulses) => {
    if (pulses.length > 2 * most) m.world.note('rmt long', `Gelen darbeler RMT belleğine sığmadı, yalnızca ilk ${2 * most} tanesi kaldı. rmtInit'e daha çok blok ver: RMT_MEM_NUM_BLOCKS_2`, `The pulses did not fit into the memory of the RMT, so only the first ${2 * most} are left. Give rmtInit more blocks: RMT_MEM_NUM_BLOCKS_2`);
    const items = Math.min(most, pulses.length / 2);
    for (let i = 0; i < items; i++) {
      const [[a, first], [b, second]] = [pulses[2 * i]!, pulses[2 * i + 1]!];
      const item = data.at[data.i + i] as unknown[] | undefined;
      if (item) item[1] = (first | (a << 15) | (second << 16) | (b << 31)) >>> 0;
    }
    count.at[count.i] = items;
    heard.add(c);
    done = 1;
  });
  if (wait === undefined) return 1;
  m.wait = {
    until: m.time + (wait >= 0xffffffff ? Infinity : wait * 1000),
    late: 0,
    test: () => done,
    get each() {
      return Math.max(1, (m.world.beside?.next ?? Infinity) - m.time);
    },
  };
  return 0;
}
/** Channels with a list that has come in full. */
const heard = new WeakSet<Listener>();

const functions: Functions = {
  'bool rmtInit(int pin, int way, int blocks, uint32_t hertz)': init,
  'bool rmtDeinit(int pin)': (m: Machine, pin: number) => Number(mine(m).drop(pin)),
  'bool rmtSetEOT(int pin, uint8_t level)': (m: Machine, pin: number, level: number) => {
    const c = at(m, pin, Sender);
    if (c) c.end = level ? 1 : 0;
    return Number(c !== undefined);
  },
  'bool rmtWrite(int pin, rmt_data_t* data, size_t count, uint32_t ms)': (m: Machine, pin: number, data: Ref | 0, count: number, ms: number) => send(m, pin, data, count, 1, ms),
  'bool rmtWriteAsync(int pin, rmt_data_t* data, size_t count)': (m: Machine, pin: number, data: Ref | 0, count: number) => send(m, pin, data, count, 1),
  'bool rmtWriteLooping(int pin, rmt_data_t* data, size_t count)': (m: Machine, pin: number, data: Ref | 0, count: number) => send(m, pin, data, count, 0),
  'bool rmtWriteRepeated(int pin, rmt_data_t* data, size_t count, uint32_t times)': (m: Machine, pin: number, data: Ref | 0, count: number, times: number) => {
    if (!times) return 0;
    if (times > 1 && !mine(m).kind.counts) {
      m.world.note('rmt repeat', 'İlk ESP32 tekrarları sayamaz, bu yüzden rmtWriteRepeated burada false verir. rmtWriteLooping kullan ya da listeyi uzat.', 'The first ESP32 cannot count how often it repeats, so rmtWriteRepeated gives false here. Use rmtWriteLooping, or make the list longer.');
      return 0;
    }
    return send(m, pin, data, count, times);
  },
  // A list that repeats never counts as something to wait for.
  'bool rmtTransmitCompleted(int pin)': (m: Machine, pin: number) => {
    const c = at(m, pin, Sender);
    return Number(c !== undefined && (c.looping || m.time >= c.over));
  },
  'bool rmtRead(int pin, rmt_data_t* data, size_t* count, uint32_t ms)': read,
  'bool rmtReadAsync(int pin, rmt_data_t* data, size_t* count)': (m: Machine, pin: number, data: Ref | 0, count: Ref | 0) => read(m, pin, data, count),
  'bool rmtReceiveCompleted(int pin)': (m: Machine, pin: number) => {
    const c = at(m, pin, Listener);
    if (!c) return 0;
    m.world.sync(m.time);
    return Number(heard.has(c));
  },
  'bool rmtSetRxMaxThreshold(int pin, uint16_t ticks)': (m: Machine, pin: number, ticks: number) => {
    const c = at(m, pin, Listener);
    if (!c || ticks > mine(m).kind.idle) return 0;
    c.quiet = ticks * c.tick;
    return 1;
  },
  'bool rmtSetRxMinThreshold(int pin, uint8_t ticks)': (m: Machine, pin: number, ticks: number) => {
    const c = at(m, pin, Listener);
    if (c) c.shortest = ticks * c.tick;
    return Number(c !== undefined);
  },
  'bool rmtSetCarrier(int pin, bool on, bool level, uint32_t hertz, float duty)': (m: Machine, pin: number, on: number, level: number, hertz: number, duty: number) => {
    const c = mine(m).all.get(pin);
    // A listener takes the carrier off again. No part here sends one, so there is nothing to take off.
    if (c instanceof Listener) return 1;
    if (!c) return Number(at(m, pin, Sender) !== undefined);
    // esp32-hal-rmt.c hands `level` on as polarity_active_low, so true puts the carrier on the low parts.
    if (on && level) m.world.note('rmt carrier', 'rmtSetCarrier içinde üçüncü değer true olunca taşıyıcı dalga darbelerin alçak kısmına biner. Kızılötesi LED için false yaz.', 'With true as the third value of rmtSetCarrier the carrier goes on the low parts of the pulses. Write false for an infrared LED.');
    c.carrier = on ? { hertz, duty: duty > 1 ? 0.5 : duty, level: level ? 0 : 1 } : undefined;
    return 1;
  },
};

export const RMT = {
  functions,
  constants: {
    RMT_RX_MODE: INTO,
    RMT_TX_MODE: OUT,
    ...Object.fromEntries(Array.from({ length: 8 }, (_, n) => [`RMT_MEM_NUM_BLOCKS_${n + 1}`, n + 1])),
    RMT_WAIT_FOR_EVER: ['unsigned long', 0xffffffff] as [string, number],
  } as Record<string, number | [string, number]>,
  code: 'typedef union { struct { uint32_t duration0 : 15; uint32_t level0 : 1; uint32_t duration1 : 15; uint32_t level1 : 1; }; uint32_t val; } rmt_data_t; typedef int rmt_ch_dir_t; typedef int rmt_reserve_memsize_t; ',
};

/** The two that count things. */
export const rmtMacros = (model: string): Record<string, string> => {
  const symbols = String(kindOf(model).symbols);
  return { 'RMT_SYMBOLS_OF(x)': '(sizeof(x) / sizeof(rmt_data_t))', RMT_SYMBOLS_PER_CHANNEL_BLOCK: symbols, SOC_RMT_MEM_WORDS_PER_CHANNEL: symbols, SOC_RMT_SUPPORTED: '1' };
};

/** Headers of the ESP32 that `Arduino.h` brings anyway, and those of the chip maker that are not here. */
const own = (name: string, more: Partial<Text> = {}): Library => ({
  instead: { avr: '', esp8266: '', rp2040: '', other: '' },
  lacks: (macros) =>
    !macros['ESP32']
      ? { tr: `"${name}" yalnızca ESP32 kartlarında çalışır.`, en: `"${name}" only works on boards with an ESP32.` }
      : more.tr && more.en
        ? { tr: `"${name}" burada henüz yok. ${more.tr}`, en: `"${name}" is not here yet. ${more.en}` }
        : undefined,
});
const PULSES: Text = { tr: 'Aynı iş için çekirdeğin kendi fonksiyonları var ve #include istemez: rmtInit, rmtWrite, rmtRead.', en: 'The core has functions of its own for this, without any #include: rmtInit, rmtWrite, rmtRead.' };
const MOTORS: Text = { tr: 'Motorlar ve servolar için ledcAttach ve ledcWrite ya da ESP32Servo kütüphanesini kullan.', en: 'Use ledcAttach and ledcWrite, or the library ESP32Servo, for motors and servos.' };
export const ESP_HEADERS: Record<string, Library> = {
  ...Object.fromEntries(['esp32-hal.h', 'esp32-hal-rmt.h', 'esp32-hal-ledc.h'].map((name) => [name, own(name)])),
  ...Object.fromEntries(['driver/rmt.h', 'driver/rmt_tx.h', 'driver/rmt_rx.h'].map((name) => [name, own(name, PULSES)])),
  ...Object.fromEntries(['driver/mcpwm.h', 'driver/mcpwm_prelude.h'].map((name) => [name, own(name, MOTORS)])),
  'driver/ledc.h': own('driver/ledc.h', { tr: 'PWM için ledcAttach ve ledcWrite kullan, #include istemezler.', en: 'Use ledcAttach and ledcWrite for PWM. They need no #include.' }),
};

const NEWER: Text = { tr: 'Bu, ESP32 çekirdeğinin 2.x sürümünden kalma. 3.x sürümünde pin numarasıyla çalışılır: rmtInit(PIN, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000); ve rmtWrite(PIN, veri, uzunluk, RMT_WAIT_FOR_EVER);', en: 'This comes from version 2.x of the ESP32 core. Version 3.x works with the number of the pin: rmtInit(PIN, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000); and rmtWrite(PIN, data, count, RMT_WAIT_FOR_EVER);' };
export const RMT_HINTS: Record<string, Text> = Object.fromEntries(['rmt_obj_t', 'rmtSetTick', 'rmtWriteBlocking', 'rmtLoop', 'rmtLoopStop', 'RMT_MEM_64', 'RMT_MEM_128', 'RMT_MEM_192', 'RMT_MEM_256'].map((name) => [name, NEWER]));
