import { describe, expect, it } from 'vitest';
import { readPanels, USUAL_PANELS } from '../src/panels.ts';
import { findCommands } from '../src/menu.ts';
import { ENTRIES, MENUS } from '../src/menu-list.ts';

describe('the menu', () => {
  it('has every command once, and each key once', () => {
    const ids = ENTRIES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const keys = ENTRIES.flatMap((e) => e.key ?? []);
    expect(new Set(keys).size).toBe(keys.length);
    expect(MENUS.map((m) => m.label.en)).toEqual(['File', 'Edit', 'View', 'Circuit', 'Program', 'Tools', 'Help']);
    for (const e of ENTRIES) expect([e.label.tr, e.label.en, e.not.tr, e.not.en].every(Boolean)).toBe(true);
  });

  it('is searched in both languages, without dots and tails', () => {
    const ids = (words: string, lang: 'tr' | 'en' = 'tr') => findCommands(words, lang).map((l) => l.entry.id);
    expect(ids('geri al')[0]).toBe('edit.undo');
    expect(ids('calistir')).toContain('program.run');
    expect(ids('kablo')).toContain('circuit.tidy');
    expect(ids('undo', 'en')[0]).toBe('edit.undo');
    expect(ids('link')).toContain('file.address');
    expect(ids('turkish', 'tr')[0]).toBe('view.lang');
    expect(ids('report', 'en')[0]).toBe('help.report');
    expect(ids('spice')).toEqual(['circuit.model']);
    expect(ids('zzzz')).toEqual([]);
  });

  it('knows the words that other programs use', () => {
    const none = (words: string, lang: 'tr' | 'en') => words.split(', ').filter((w) => !findCommands(w, lang).length);
    expect(none('select all, rotate, duplicate, delete, upload, verify, compile, reset, restart, save as, export, screenshot, import, open folder, zoom, center, fullscreen, settings, serial monitor, plotter, add library, examples, shortcuts, logic analyzer, history, route, new folder, split, mute, chat, home, add part', 'en')).toEqual([]);
    expect(none('hepsini seç, çevir, çoğalt, sil, yükle, derle, beklet, sıfırla, yeniden başlat, farklı kaydet, dışa aktar, ekran görüntüsü, içe aktar, klasör aç, sığdır, ortala, tam ekran, ayarlar, seri monitör, çizici, kütüphane, örnekler, kısayollar, mantık analizörü, geçmiş, yeni klasör, böl, sustur, sohbet, ana sayfa, parça ekle', 'tr')).toEqual([]);
  });
});

describe('the panels', () => {
  it('are as they were left, and as usual when that makes no sense', () => {
    expect(readPanels(null)).toEqual(USUAL_PANELS);
    expect(readPanels('{"shelf":9999,"info":-4,"low":"x","values":false,"big":true,"tree":1,"split":7}')).toEqual({ ...USUAL_PANELS, shelf: 460, info: 240, values: false, big: true, split: 0.8 });
    expect(readPanels('{"side":{"id":"a","side":"program","only":true}}').side).toEqual({ id: 'a', side: 'program', only: true });
    expect(readPanels('{"side":{"id":"a","side":"evil"}}').side).toBeUndefined();
    expect(readPanels('nonsense')).toEqual(USUAL_PANELS);
  });
});
