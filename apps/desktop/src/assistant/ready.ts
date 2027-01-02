import type { Lang } from '@coff/catalog';
import { readDrive, tellCircuit, type Drive, type Items, type Project, type Things } from '@coff/project';
import { placeFor, thingsOf } from '@coff/robot';
import type { Role } from './settings.ts';

/** What a person can paste into Claude Code, Codex or any chat: one text for each role that does something, and one for the floor of a robot. */
export type Ready = Exclude<Role, 'ask' | 'load'> | 'world';
export const READY: readonly Ready[] = ['find', 'build', 'teach', 'world'];

/** A floor longer than this is told in numbers. */
const LONG = 6000;

export interface About {
  project: Project;
  items: Items;
  lang: Lang;
  /** What the running circuit showed, see measured.ts. */
  measured?: string | undefined;
  /** Name of the file that the desk follows. Without one the assistant only answers in words. */
  file?: string | undefined;
}

/** The text of one role with the circuit on the desk. It ends where the person writes on. */
export function readyText(what: Ready, about: About): string {
  const { project, items, lang, measured, file } = about;
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  if (what === 'world') return worldText(about);
  const circuit = project.items.length ? tellCircuit(project, items, lang, measured).replace(/\n## [^\n]*\n$/, '').trimEnd() : undefined;

  const lines = {
    find: [
      t('Bir elektronik devrem var ve beklediğim gibi çalışmıyor olabilir. Nedenini bul ve onar.', 'I have an electronic circuit that may not work as it should. Find the cause and repair it.'),
      '',
      t('Şöyle ilerle:', 'Go on like this:'),
      t('1. Önce denetimin bulduklarına bak, sonra bağlantıları ve programı karşılaştır.', '1. Look at what the check found first, then compare the connections with the program.'),
      t('2. En olası nedeni söyle ve devredeki sayılarla açıkla. Emin değilsen bunu da söyle.', '2. Tell me the most likely cause and explain it with the numbers in the circuit. If you are not sure, say so.'),
      t('3. Onarımı adım adım yaz: hangi parça, hangi pin, hangi kablo.', '3. Write the repair step by step: which part, which pin, which wire.'),
      file
        ? t(`4. Ben evet deyince onarımı ${file} dosyasında yap, devreyi çalıştır ve düzeldiğini göster.`, `4. When I say yes, make the repair in ${file}, run the circuit and show that it works.`)
        : t('4. Gerekirse programın düzeltilmiş hâlinin tamamını ver.', '4. If the program is wrong, give me all of it in its right form.'),
    ],
    build: [
      t('Coff.dev için bir devre kur ve programını yaz. Ne istediğim en altta.', 'Build a circuit for Coff.dev and write its program. What I want is at the end.'),
      '',
      t('Şöyle ilerle:', 'Go on like this:'),
      t('1. İstediğim belirsizse önce sor. Sonra parçaları ve bağlantıları kısa bir plan olarak göster ve onayımı bekle.', '1. If my wish is not clear, ask first. Then show me the parts and the connections as a short plan, and wait for my yes.'),
      t('2. Parçaların pinlerini ve sınırlarını tahmin etme, coff araçlarıyla ara.', '2. Do not guess the pins and limits of parts, look them up with the coff tools.'),
      file ? t(`3. Devreyi ${file} dosyasına yaz.`, `3. Write the circuit into ${file}.`) : t('3. Devreyi yeni bir .coff dosyasına yaz.', '3. Write the circuit into a new .coff file.'),
      t('4. Devreyi çalıştır, düğmelere bas, sensörleri değiştir. Yanlış olanı düzelt ve çalıştığını gördükten sonra bitti de.', '4. Run it, press its buttons, change its sensors. Put right what is wrong, and only say that it is done after you saw it work.'),
      t('5. Nasıl çalıştığını en çok beş cümleyle anlat.', '5. Tell me in five sentences at most how it works.'),
    ],
    teach: [
      t('Bana elektronik öğret. İşi benim yerime yapma: devreyi ben kuracağım, programı ben yazacağım.', 'Teach me electronics. Do not do the work for me: I build the circuit and write the program myself.'),
      '',
      t('Şöyle ilerle:', 'Go on like this:'),
      t('1. Bildiğim şeyleri anlamak için bana en çok iki soru sor.', '1. Ask me two questions at most, to find out what I know.'),
      t('2. Tek seferde tek bir küçük alıştırma ver. Ne yapacağımı söyle, çözümü söyleme.', '2. Give me one small exercise at a time. Tell me what to do, not the solution.'),
      file ? t(`3. Bitti dediğimde ${file} dosyasını oku ve çalıştır. Dosyayı değiştirme.`, `3. When I say that I am done, read ${file} and run it. Do not change the file.`) : t('3. Bitti dediğimde devremin yeni hâlini yapıştıracağım; onu denetle.', '3. When I am done I paste my circuit again; check it then.'),
      t('4. Yanlışım varsa önce bir ipucu ver, sonra bir ipucu daha. Yanıtı ancak üçüncüsünde söyle.', '4. If something is wrong, give me a hint, and then another one. Tell me the answer only after that.'),
    ],
  }[what];

  const last = { find: t('Gördüğüm sorun', 'What I see'), build: t('İstediğim devre', 'The circuit I want'), teach: t('Öğrenmek istediğim', 'What I want to learn') }[what];
  const known = file ? ['', t(`Devre bu klasördeki ${file} dosyasında. Onu coff araçlarıyla oku ve çalıştır. Dosyayı Coff.dev'de de açık tutuyorum, yazdığın her şeyi orada görüyorum.`, `The circuit is in ${file} in this folder. Read it and run it with the coff tools. I have the file open in Coff.dev too and see there everything that you write.`)] : [];
  const now = circuit ? ['', circuit] : what === 'build' ? [] : ['', t('Masam şu anda boş.', 'My desk is empty right now.')];
  return [...lines, ...known, ...now, '', `## ${last}`, ''].join('\n');
}

/** How the floor of a robot is written down. The names are those of `Things` in packages/project/src/drive.ts. */
const PARTS_OF_WORLD = {
  tr: `- "walls": duvar ve kutular. {"at": [x, y], "size": [en, boy], "turned": derece, "tall": yükseklik, "look": renk}
- "stripes": yere çizilmiş çizgiler. {"points": [[x, y], [x, y], …], "width": 20, "closed": true, "look": renk}. "look" yoksa çizgi siyahtır, "closed" yoksa ucu açıktır.
- "lamps": ışıklar. {"at": [x, y], "candela": 40}. Mum için {"at": [x, y], "candela": 1, "flame": true}
- "cubes": itilebilen küpler. {"at": [x, y], "size": 30, "turned": derece, "look": renk}
- "goals": bir şeyin götürüleceği kareler. {"at": [x, y], "size": 60, "look": renk}. "look" varsa yalnız o renk küp oraya aittir.
- "hills": yuvarlak tepeler. {"at": [x, y], "radius": 400, "tall": 80}. Çukur için "tall" sıfırdan küçüktür.
- "targets": gidip gelebilen levhalar. {"at": [x, y], "size": 90, "tall": 130, "look": renk, "to": [x, y], "seconds": 12}
- "free": yuvarlanan ve kayan şeyler. {"kind": "ball", "at": [x, y], "size": 60, "tall": 60, "grams": 50, "look": renk}. "kind": "ball" (top), "box" (kutu) ya da "can" (teneke kutu).
Renkler: "wall" (beyaz duvar), "wood" (ahşap), "red", "blue", "green".`,
  en: `- "walls": walls and boxes. {"at": [x, y], "size": [width, depth], "turned": degrees, "tall": height, "look": color}
- "stripes": lines on the floor. {"points": [[x, y], [x, y], …], "width": 20, "closed": true, "look": color}. Without "look" a line is black, without "closed" its ends stay apart.
- "lamps": lights. {"at": [x, y], "candela": 40}. A candle is {"at": [x, y], "candela": 1, "flame": true}
- "cubes": cubes that can be pushed. {"at": [x, y], "size": 30, "turned": degrees, "look": color}
- "goals": squares where something belongs. {"at": [x, y], "size": 60, "look": color}. With "look" only a cube of that color belongs there.
- "hills": round hills. {"at": [x, y], "radius": 400, "tall": 80}. For a hollow "tall" is below zero.
- "targets": boards that can go to and fro. {"at": [x, y], "size": 90, "tall": 130, "look": color, "to": [x, y], "seconds": 12}
- "free": things that roll and slide. {"kind": "ball", "at": [x, y], "size": 60, "tall": 60, "grams": 50, "look": color}. "kind" is "ball", "box" or "can".
Colors: "wall" (a white wall), "wood", "red", "blue", "green".`,
};

function worldText({ project, lang, file }: About): string {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const place = placeFor(project.drive);
  const [w, h] = place.size;
  const [x, y, turned] = place.start;
  const things = JSON.stringify(thingsOf(place));
  return [
    t("Coff.dev'deki robotumun dolaştığı yeri sen kur. Nasıl bir yer istediğim en altta.", 'Build the place in which my robot drives in Coff.dev. What I want is at the end.'),
    '',
    t(`Zemin ${w} mm eninde, ${h} mm boyunda. Sol alt köşe [0, 0]; x sağa, y yukarı büyür. Bütün ölçüler milimetre, açılar sola doğru derecedir. Çevrede zaten bir duvar var.`, `The floor is ${w} mm wide and ${h} mm deep. Its lower left corner is [0, 0]; x grows to the right, y away from the viewer. All sizes are millimetres, angles are degrees to the left. There already is a wall around it.`),
    t(`Robot [${x}, ${y}] noktasında, ${turned}° yönünde başlar. Çevresinde 250 mm boşluk bırak. Robotun geçeceği yollar en az 350 mm geniş olsun.`, `The robot starts at [${x}, ${y}], looking ${turned}°. Keep 250 mm around it free. Paths for the robot have to be 350 mm wide at least.`),
    '',
    t('Yer, bir JSON nesnesidir. "walls", "stripes" ve "lamps" her zaman bulunur, boş liste olabilir; ötekiler istenirse eklenir:', 'The place is a JSON object. "walls", "stripes" and "lamps" are always there and may be empty lists; the others are added if they are needed:'),
    PARTS_OF_WORLD[lang],
    '',
    t('Şu andaki yer:', 'The place as it is now:'),
    things.length > LONG ? t(`${place.walls.length} duvar, ${place.stripes.length} çizgi, ${place.lamps.length} ışık. Hepsini yeniden yaz.`, `${place.walls.length} walls, ${place.stripes.length} lines, ${place.lamps.length} lights. Write all of it anew.`) : things,
    '',
    file
      ? t(`Dosyaları değiştirebiliyorsan bu nesneyi ${file} dosyasında "drive" içindeki "things" yerine yaz ve başka hiçbir şeyi değiştirme. Değiştiremiyorsan yalnız JSON nesnesini ver, açıklama ekleme.`, `If you can change files, write this object into ${file} as "things" inside of "drive" and change nothing else. If you cannot, give me only the JSON object without any explanation.`)
      : t("Yalnız JSON nesnesini ver, açıklama ekleme. Onu Coff.dev'e yapıştıracağım.", 'Give me only the JSON object without any explanation. I paste it into Coff.dev.'),
    '',
    `## ${t('İstediğim yer', 'The place I want')}`,
    '',
  ].join('\n');
}

/** The floor in an answer that somebody pasted. Words and marks around it do not matter. Undefined: there is none. */
export function readWorld(answer: string): Things | undefined {
  const [from, to] = [answer.indexOf('{'), answer.lastIndexOf('}')];
  if (from < 0 || to < from) return undefined;
  try {
    const data = JSON.parse(answer.slice(from, to + 1)) as { drive?: { things?: unknown }; things?: unknown };
    const things = (data.drive?.things ?? data.things ?? data) as Partial<Record<keyof Things, unknown>>;
    if (!Object.keys(things).some((k) => Object.hasOwn(KINDS, k))) return undefined;
    const drive: Drive = readDrive({ place: '', things: { walls: [], stripes: [], lamps: [], ...things } });
    const real = drive.things!;
    return Object.entries(KINDS).every(([kind, sizes]) => ((real[kind as keyof Things] ?? []) as unknown as Record<string, unknown>[]).every((one) => sizes.every((s) => [one[s]].flat().every((n) => (n as number) > 0 && (n as number) <= MOST)))) ? real : undefined;
  } catch {
    return undefined;
  }
}

/** Longest side of anything on the floor, in millimetres. */
const MOST = 10_000;
/** The sizes of each kind of thing that have to be more than nothing. */
const KINDS: Record<keyof Things, readonly string[]> = { walls: ['size', 'tall'], stripes: ['width'], lamps: ['candela'], cubes: ['size'], goals: ['size'], hills: ['radius'], targets: ['size', 'tall'], free: ['size', 'tall', 'grams'], areas: [], ramps: ['size', 'tall'], finds: [] };
