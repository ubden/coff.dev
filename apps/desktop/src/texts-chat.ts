import type { Text } from '@coff/catalog';
import type { Role } from '@coff/assistant';
import { t } from './texts.ts';

/** Words of the chat beside the desk. `{}` is a name, an address or a number. */
export const C = {
  title: t('Yapay zekâ', 'AI assistant'),
  toggleHint: t('Yapay zekâyla konuş (A)', 'Talk to the assistant (A)'),
  key: t('yapay zekâyı aç ya da kapat', 'open or close the assistant'),
  role: t('Ne yapsın?', 'What should it do?'),
  settings: t('Hizmeti ve modeli değiştir', 'Change the service and the model'),
  fresh: t('Yeni konuşma', 'New conversation'),
  copyAll: t('Konuşmayı kopyala', 'Copy the conversation'),
  log: t('Konuşma', 'Conversation'),
  down: t('En alta in', 'Go to the end'),
  you: t('Sen', 'You'),

  // The field
  write: t('Buraya yaz', 'Write here'),
  hint: {
    find: t('Ne olmasını bekliyordun, ne oldu?', 'What did you expect, and what happened?'),
    build: t('Ne kurayım?', 'What shall I build?'),
    teach: t('Ne öğrenmek istiyorsun?', 'What do you want to learn?'),
    load: t('Hangi kartın var, ona ne yüklemek istiyorsun?', 'Which board do you have, and what goes onto it?'),
    ask: t('Bir soru sor', 'Ask a question'),
  } satisfies Record<Role, Text>,
  hintCard: t('Planda ne farklı olsun?', 'What should be different in the plan?'),
  hintRepair: t('Onarımda ne farklı olsun?', 'What should be different in the repair?'),
  hintLoad: t('Yüklemede ne farklı olsun?', 'What should be different in the loading?'),
  send: t('Gönder', 'Send'),
  stop: t('Durdur', 'Stop'),
  commands: t('Komutlar', 'Commands'),
  addPhoto: t('Resim ekle', 'Add a picture'),
  dropPhoto: t('Resmi kaldır', 'Take the picture off'),
  photo: t('Eklediğin resim', 'Your picture'),
  dropHere: t('Resmi buraya bırak', 'Drop the picture here'),
  noPicture: t('Bu dosya bir resim olarak açılamadı. JPEG ya da PNG dene.', 'This file could not be opened as a picture. Try a JPEG or PNG.'),
  manyPhotos: t('Bir soruya en çok {} resim eklenir.', 'A question takes {} pictures at most.'),
  planWords: t('Ne kurulacağını da yaz, sonra gönder.', 'Say what should be built too, then send it.'),
  tokens: t('{} token', '{} tokens'),
  manyTokens: t('{} bin token', '{}k tokens'),
  tokensOf: t('Token, metnin küçük bir parçasıdır. Bu konuşmada {} token yeni okundu, {} token önceden biliniyordu, {} token yazıldı.', 'A token is a small piece of a text. In this conversation {} were read for the first time, {} were known from before and {} were written.'),
  tokensPaid: t('Hizmet, ücreti token sayısına göre hesaplar.', 'The service works out what you pay from them.'),

  // Where it goes
  goesTo: t('Yazdıkların, masandaki devre ile programı ve eklediğin resimler {} hizmetine gider.', 'What you write, the circuit and program on your desk and the pictures you add go to {}.'),
  goesThere: t('Yazdıkların, masandaki devre ile programı ve eklediğin resimler {} adresine gider.', 'What you write, the circuit and program on your desk and the pictures you add go to {}.'),
  staysHere: t('Model bu bilgisayarda çalışıyor. Yazdıkların dışarı çıkmaz.', 'The model runs on this computer. What you write stays here.'),

  // Before the first question
  noKey: t('Önce {} anahtarını eklemen gerekiyor.', 'First add your key for {}.'),
  noModel: t('Önce soruları yanıtlayacak modeli seçmen gerekiyor.', 'First choose the model that answers.'),
  toSettings: t('Ayarlara git', 'Go to the settings'),
  start: {
    find: t('Devrene bakıp hatayı arar, nedenini açıklar ve onarımı önerir. Sen onaylamadan hiçbir şeyi değiştirmez.', 'It looks for the fault in your circuit, explains it and proposes the repair. It changes nothing before you agree.'),
    build: t('Anlattığın devreyi masana kurar, programını yazar ve çalıştırıp dener. Yaptığı her şeyi geri alabilirsin.', 'It builds the circuit you describe on your desk, writes its program and tries it. You can take back all of it.'),
    teach: t('Sana küçük alıştırmalar verir ve yaptığını denetler. İşi senin yerine yapmaz.', 'It gives you small exercises and checks what you did. It does not do the work for you.'),
    load: t('Devreni denetler, programının gerçek kartına nasıl gideceğini anlatır ve yükleme penceresini açar. Karta yazan düğmeye sen basarsın.', 'It checks your circuit, tells how the program gets onto your real board and opens the window for loading. You press the button that writes.'),
    ask: t('Devrene bakar ve sorunu yanıtlar. Hiçbir şeyi değiştirmez.', 'It looks at your circuit and answers your question. It changes nothing.'),
  } satisfies Record<Role, Text>,
  tryThis: t('Bununla başlayabilirsin', 'You can begin with this'),
  canErr: t('Yapay zekâ yanılabilir. Söylediklerini devreyi çalıştırarak dene.', 'The assistant can be wrong. Try what it says by running the circuit.'),

  // Starting points
  buildLamp: t('Düğmeye basınca yanan bir LED kur, programını da yaz.', 'Build an LED that lights up while I press a button, with its program.'),
  buildNight: t('Hava kararınca kendiliğinden yanan bir gece lambası kur.', 'Build a night light that switches itself on when it gets dark.'),
  teachFirst: t('Elektroniğe yeni başlıyorum. Bana ilk alıştırmamı ver.', 'I am new to electronics. Give me my first exercise.'),
  photoFirst: t('Bir devrenin fotoğrafını ekle', 'Add a photo of a circuit'),
  photoText: t('Bu fotoğraftaki devreyi masaya kur.', 'Build the circuit in this photo on the desk.'),
  findingAsk: t('Devremde şu sorun görünüyor: {} Neden oluyor, nasıl düzelir?', 'My circuit has this problem: {} Why does it happen, and how is it repaired?'),
  programAsk: t('Programım başlamıyor. {} Neden oluyor, nasıl düzelir?', 'My program does not start. {} Why does it happen, and how is it repaired?'),
  programLine: t('Satır {line}: ', 'Line {line}: '),
  fileLine: t('{file}, satır {line}: ', '{file}, line {line}: '),
  findingStart: t('Şu sorunu açıkla: {}', 'Explain this problem: {}'),
  programStart: t('Program neden başlamıyor?', 'Why does the program not start?'),
  whatDoes: t('Bu devre ne yapıyor? Bana basitçe anlat.', 'What does this circuit do? Explain it to me simply.'),
  notAsMeant: t('Devrem beklediğim gibi çalışmıyor. Nedenini bul.', 'My circuit does not do what I expect. Find out why.'),
  teachThis: t('Bana bu devreyle bir alıştırma ver.', 'Give me an exercise with this circuit.'),
  loadThis: t('Bu programı gerçek kartıma yüklememe yardım et.', 'Help me load this program onto my real board.'),
  askAbout: t('Yapay zekâya sor', 'Ask the assistant'),

  // An answer
  thinks: t('Düşünüyor', 'Thinking'),
  writes: t('Yazıyor', 'Writing'),
  thought: t('Ne düşündü', 'What it thought'),
  waits: t('Hizmet biraz beklemeyi istedi. {} saniye sonra yeniden soracak.', 'The service asked to wait. It asks again in {} seconds.'),
  waitsForYou: t('Yanıtını bekliyor', 'Waits for your answer'),
  ready: t('Yanıt hazır', 'The answer is ready'),
  stopped: t('Durdurdun.', 'You stopped it.'),
  rounds: t('Çok adım attı ve burada durdu.', 'It took many steps and stopped here.'),
  goOn: t('Devam et', 'Go on'),
  again: t('Yeniden dene', 'Try again'),
  newRole: t('Yeni konuşma: {}', 'New conversation: {}'),
  detail: t('Hizmetin yanıtı: {}', 'The service said: {}'),
  outside: t('{} sayfasını yeni pencerede açar', 'Opens {} in a new window'),

  // Taking back
  takeBack: t('Bu yanıtı geri al', 'Take this answer back'),
  tookBack: t('Bu yanıtın yaptıkları geri alındı.', 'What this answer did was taken back.'),
  mixed: t('Devre bu arada başka şekilde de değişti. Geri alırsan devre bu yanıttan önceki hâline döner, o değişiklikler de gider.', 'The circuit was changed in other ways too. If you take this back, the circuit is as it was before this answer, and those changes go as well.'),
  takeAll: t('Hepsini geri al', 'Take all of it back'),
  leaveIt: t('Kalsın', 'Leave it'),

  // Cards
  plan: t('Plan', 'Plan'),
  planParts: t('Parçalar: {}', 'Parts: {}'),
  doIt: t('Yap', 'Do it'),
  change: t('Değiştir', 'Change it'),
  repair: t('Onarım önerisi', 'Proposed repair'),
  apply: t('Uygula', 'Apply'),
  noThanks: t('Vazgeç', 'No, thanks'),
  program: t('Program: {}', 'Program: {}'),
  left: t('Onarımdan sonra da kalan sorunlar:', 'Problems that stay after the repair:'),
  load: t('Karta yükleme', 'Loading onto the board'),
  loadHint: t('Bu yalnızca pencereyi açar. Karta ancak sen o penceredeki düğmeye basınca yazılır.', 'This only opens the window. The board is written when you press the button there.'),
  openLoad: t('Pencereyi aç', 'Open the window'),
  harm: t('Gerçek kartta bunlar zarar verebilir, önce düzelt:', 'These can do harm on the real board, so repair them first:'),
  yes: t('Kabul ettin', 'You said yes'),
  no: t('Kabul etmedin', 'You said no'),
  gone: t('Yanıtlanmadan kapandı', 'It closed without an answer'),
  goesAway: t('silinecek', 'goes away'),
  comes: t('eklenecek', 'is added'),

  // Programs
  copyCode: t('Kopyala', 'Copy'),
  putCode: t('Bu programı kullan', 'Use this program'),
  putHint: t('{} kartındaki programın yerine geçer. Geri alabilirsin.', 'It takes the place of the program on the {}. You can take that back.'),
  putDone: t('{} kartının programı değişti.', 'The program of the {} was changed.'),
  /** What a line of the assistant opens to. */
  didParts: t('Parçalar', 'Parts'),
  didWires: t('Kablolar', 'Wires'),
  didGone: t('Kaldırılanlar', 'Taken away'),
  didAsked: t('Ne denedi', 'What it tried'),
  didFound: t('Ne buldu', 'What came out'),
} as const;

/** What can be typed in front of a question, in the order of the list. */
export const COMMANDS: readonly { word: Text; role: Role; says: Text }[] = [
  { word: t('/kur', '/build'), role: 'build', says: t('anlattığın devreyi kurar', 'builds what you describe') },
  { word: t('/plan', '/plan'), role: 'build', says: t('önce planı gösterir, sen kabul edince kurar', 'shows a plan first and builds it when you agree') },
  { word: t('/hata', '/fault'), role: 'find', says: t('devredeki hatayı arar', 'looks for the fault in your circuit') },
  { word: t('/öğret', '/teach'), role: 'teach', says: t('alıştırma verir, yaptığını denetler', 'gives you exercises and checks them') },
  { word: t('/yükle', '/load'), role: 'load', says: t('programı gerçek karta yüklemene yardım eder', 'helps you load the program onto the real board') },
  { word: t('/sor', '/ask'), role: 'ask', says: t('yanıt verir, hiçbir şeyi değiştirmez', 'answers and changes nothing') },
];
