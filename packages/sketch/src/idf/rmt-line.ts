import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { rmt, type Pulse, type Rmt } from '../rmt.ts';
import { clockNames, clockOf } from './chips.ts';
import { ERRORS, isChip, log, refuse } from './help.ts';

/** What sending and receiving with the RMT of ESP-IDF have in common. */

export const TAG = 'rmt';
const { ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_NOT_FOUND: MISSING, ESP_ERR_NOT_SUPPORTED: CANNOT } = ERRORS;

export const rmtOf = (m: Machine): Rmt => rmt(m, m.world);

/** Two pulses lie in one number of 32 bits: 15 bits for the length and one for the level, twice. */
export const pulsesIn = (words: readonly number[]): Pulse[] => words.flatMap((w): Pulse[] => [[((w >>> 15) & 1) as 0 | 1, w & 0x7fff], [(w >>> 31) as 0 | 1, (w >>> 16) & 0x7fff]]);
export const wordOf = ([a, first]: Pulse, [b, second]: Pulse): number => (first | (a << 15) | (second << 16) | (b << 31)) >>> 0;

/** Checks what both kinds of channels are asked for. It gives the blocks and the length of a tick, or an error. */
export function channelFor(m: Machine, out: boolean, source: number, hertz: number, symbols: number, dma: unknown, lines: { most: number; dma: number; full: string; register: number; clock: number }): number | { blocks: number; tick: number; hertz: number } {
  const name = out ? 'rmt_new_tx_channel' : 'rmt_new_rx_channel';
  const r = rmtOf(m);
  const { kind } = r;
  if (symbols % 2 || symbols < kind.symbols) return refuse(m, TAG, `${name}(${lines.most})`, `mem_block_symbols must be even and at least ${kind.symbols}`, WRONG, `.mem_block_symbols = ${kind.symbols} yaz: bu çipte bir kanalın belleği ${kind.symbols} elemandır.`, `Write .mem_block_symbols = ${kind.symbols}: a channel of this chip has memory for ${kind.symbols} items.`);
  if (dma && !isChip(m, 'esp32s3', 'esp32p4')) return refuse(m, TAG, `${name}(${lines.dma})`, 'DMA not supported', CANNOT, 'Bu çipin RMT birimi DMA kullanamaz: with_dma satırını sil.', 'The RMT of this chip cannot use DMA: take the line with_dma out.');
  const blocks = dma ? 1 : Math.ceil(symbols / kind.symbols);
  if (!r.fits(blocks, out)) {
    const [send, hear] = kind.blocks;
    log(m, 1, TAG, `${lines.full}: no free ${out ? 'tx' : 'rx'} channels`);
    return refuse(m, TAG, `${name}(${lines.register})`, 'register channel failed', MISSING, `Bu çipte RMT için ${kind.shared ? `${send} bellek bloğu` : `göndermeye ${send}, dinlemeye ${hear} bellek bloğu`} var ve yer kalmadı. Her blok ${kind.symbols} elemandır.`, `The RMT of this chip has ${kind.shared ? `${send} blocks of memory` : `${send} blocks of memory to send and ${hear} to listen`}, and there is no room left. Each block has ${kind.symbols} items.`);
  }
  const base = clockOf(m, source, kind.clock);
  const divider = base ? Math.floor((base + hertz / 2) / hertz) : 0;
  if (!base || divider < 1 || divider > 256) {
    log(m, 1, TAG, base ? 's_rmt_set_group_prescale(174): channel prescale out of the range' : 'rmt_select_periph_clock(248): get clock source frequency failed');
    return refuse(m, TAG, `${name}(${lines.clock})`, 'set clock resolution failed', WRONG, base ? `resolution_hz ${hertz} olamaz: ${Math.ceil(base / 256)} ile ${base} arasında bir sayı yaz. 1000000 yazarsan bir adım 1 mikrosaniyedir.` : '.clk_src = RMT_CLK_SRC_DEFAULT yaz.', base ? `resolution_hz cannot be ${hertz}: write a number between ${Math.ceil(base / 256)} and ${base}. With 1000000 one tick is 1 microsecond.` : 'Write .clk_src = RMT_CLK_SRC_DEFAULT.');
  }
  const real = Math.floor(base / divider);
  if (real !== hertz) log(m, 2, TAG, `channel resolution loss, real=${real}`);
  return { blocks, tick: divider / (base / 1e6), hertz: real };
}

export const RMT_TYPES: Library = {
  constants: { ...clockNames('RMT'), ...clockNames('RMT_BASE') },
  code: `typedef int rmt_clock_source_t; typedef union { struct { uint16_t duration0 : 15; uint16_t level0 : 1; uint16_t duration1 : 15; uint16_t level1 : 1; }; uint32_t val; } rmt_symbol_word_t;
struct rmt_channel_t { int id; }; typedef rmt_channel_t *rmt_channel_handle_t; struct rmt_sync_manager_t { int id; }; typedef rmt_sync_manager_t *rmt_sync_manager_handle_t;
struct rmt_carrier_flags_ { uint32_t polarity_active_low; uint32_t always_on; };
struct rmt_carrier_config_t { uint32_t frequency_hz; float duty_cycle; rmt_carrier_flags_ flags; };`,
};
