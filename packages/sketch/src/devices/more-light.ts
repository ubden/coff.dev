import type { Text } from '@coff/catalog';
import type { Device } from './device.ts';
import type { Frame } from './tools-remote.ts';

/** After so many seconds without light a message is over. */
const PAUSE = 8e-3;
/** Light that has not blinked for so many seconds has no carrier. */
const STEADY = 2e-3;

/** What a receiver for remote controls makes of the infrared lights on the desk: messages, and a word for the person when light comes that it cannot use. */
export class Unheard {
  private readonly device: Device;
  private told = '';
  constructor(device: Device) {
    this.device = device;
  }

  /** The first message that begins after one moment and is over at another. */
  seen(after: number, until: number): Frame | undefined {
    const marks = this.device.site.eye?.()?.marks;
    if (!marks?.length) return undefined;
    for (let i = 0; i < marks.length; i++) {
      const [from] = marks[i]!;
      if (i && from - marks[i - 1]![1] < PAUSE) continue;
      if (from < after) continue;
      let last = i;
      while (last + 1 < marks.length && marks[last + 1]![0] - marks[last]![1] < PAUSE) last++;
      const [, to] = marks[last]!;
      if (to > until) return undefined;
      const times = marks.slice(i, last + 1).flatMap(([on, off], n, all) => (n < all.length - 1 ? [off - on, all[n + 1]![0] - off] : [off - on]));
      return { from, to, times: times.map((s) => s * 1e6) };
    }
    return undefined;
  }

  /** Says why it stays quiet although light comes in. `heard`: it works, so light without a carrier is meant for somebody else. */
  look(heard: boolean): void {
    const eye = this.device.site.eye?.();
    const plain = !heard && eye?.plain !== undefined && this.device.site.now() - eye.plain > STEADY;
    const state = eye?.endless ? 'endless' : plain ? 'plain' : eye?.weak ? `weak ${Math.round(eye.weak.hertz / 1000)} ${eye.weak.share < 0.7}` : '';
    if (state === this.told) return;
    this.told = state;
    const own = this.device.site.item.works!.hertz ?? 38_000;
    this.device.advice = !eye || !state ? undefined : plain && !eye.endless ? unblinking(own) : why(eye.endless, eye.weak, own);
    this.device.version++;
  }
}

const unblinking = (own: number): Text => ({
  tr: `Alıcıya kızılötesi ışık geliyor ama yeterince hızlı yanıp sönmüyor. Bu alıcı yalnız saniyede ${own / 1000} bin kez yanıp sönen ışığı görür. Işığı IRremote ile gönder ya da tone(pin, ${own}) kullan. Önünden geçeni sayacaksan alıcı yerine fototransistör tak.`,
  en: `Infrared light reaches the receiver, but it does not blink fast enough. This receiver only sees light that blinks ${own / 1000} thousand times a second. Send the light with IRremote or use tone(pin, ${own}). To count what passes by, take a phototransistor in place of the receiver.`,
});

function why(endless: boolean, weak: { hertz: number; share: number } | undefined, own: number): Text {
  const [wants, comes] = [own / 1000, Math.round((weak?.hertz ?? 0) / 1000)];
  if (endless) return { tr: 'Kızılötesi ışık hiç ara vermeden yanıp sönüyor. Alıcı bunu bir lamba sanıp susar. Işığı kısa parçalar hâlinde gönder, araya boşluk koy.', en: 'The infrared light blinks without any pause. The receiver takes that for a lamp and stays quiet. Send the light in short pieces with pauses in between.' };
  if (weak && weak.share < 0.7) return { tr: `Alıcıya saniyede ${comes} bin kez yanıp sönen ışık geliyor, o ise ${wants} bin bekliyor. Bu uzaklıktan göremiyor. Göndericinin frekansını ${wants} kHz yap ya da iki parçayı yaklaştır.`, en: `The light that arrives blinks ${comes} thousand times a second, but the receiver waits for ${wants} thousand. From this distance it does not see it. Set the sender to ${wants} kHz or move the two parts closer.` };
  return { tr: 'Alıcıya kızılötesi ışık geliyor ama çok zayıf. İki parçayı yaklaştır ya da LED’den daha çok akım geçir: daha küçük bir direnç ya da bir transistör kullan.', en: 'Infrared light reaches the receiver, but it is too weak. Move the two parts closer or send more current through the LED: use a smaller resistor or a transistor.' };
}
