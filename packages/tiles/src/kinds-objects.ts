import { able, can, one } from './classes.ts';
import { any, choices, more, never, number, pick, pickOr, pin, printed, table, words } from './kind.ts';
import type { Blank, Kind } from './types.ts';

/** Parts with a library: motors, sensors, clocks, readers, radios. The sentence says what the part does, the code keeps its words. */

const n = number;
const servo = one(['Servo']);
const stepper = one(['Stepper']);
const runner = one(['AccelStepper']);
const fan = one(['Adafruit_PWMServoDriver']);
const json = one(['JsonDocument', 'StaticJsonDocument', 'DynamicJsonDocument', 'JSONVar']);
const clock = one(able('now', 'adjust'));
const scale = one(['HX711']);
const pad = one(['Keypad']);
const reader = one(['MFRC522']);
const remote = one(['IRrecv']);
const player = one(['DFRobotDFPlayerMini']);
const radio = one(['LoRaClass']);
const gps = one(['TinyGPSPlus']);
const line = one(able('print', 'available', 'readStringUntil'));
/** Bluetooth is opened with a name and not with a speed. */
const wired = one(able('print', 'available', 'readStringUntil').filter((t) => t !== 'BluetoothSerial'));
const own = (tr: string, en: string): Blank => ({ is: 'new', first: { tr, en } });
/** Sensors that hand over their measurements in so many pieces. This one wants to hear which of them. */
const handsOver = (count: number): Blank => one(able('getEvent').filter((t) => can(t, 'getEvent', count) && (count < 2 || t !== 'Adafruit_BNO055')));
const event = (tr: string, en: string): Blank => ({ is: 'name', of: ['object'], like: /^sensors_event_t$/, first: { tr, en }, make: { arduino: 'sensors_event_t $name;' } });

/** Questions that many libraries know by another word. What a word asks is the same in each of them. */
const READS = choices(
  'readTemperature: sıcaklık (°C) | temperature (°C)', 'getTemperature: sıcaklık (°C) | temperature (°C)', 'readTempC: sıcaklık (°C) | temperature (°C)', 'readTemperatureC: sıcaklık (°C) | temperature (°C)', 'getTempC: sıcaklık (°C) | temperature (°C)', 'readCelsius: sıcaklık (°C) | temperature (°C)', 'readThermocoupleTemperature: sıcaklık (°C) | temperature (°C)',
  'readObjectTempC: baktığı şeyin sıcaklığı (°C) | temperature of what it looks at (°C)', 'readAmbientTempC: çevre sıcaklığı (°C) | temperature around it (°C)', 'readTemperatureF: sıcaklık (°F) | temperature (°F)',
  'readHumidity: nem (%) | humidity (%)', 'getHumidity: nem (%) | humidity (%)', 'readPressure: basınç | pressure', 'getCO2: karbondioksit (ppm) | carbon dioxide (ppm)', 'geteCO2: karbondioksit (ppm) | carbon dioxide (ppm)', 'getTVOC: kötü hava (ppb) | bad air (ppb)',
  'readLightLevel: ışık (lüks) | light (lux)', 'readLux: ışık (lüks) | light (lux)', 'getLux: ışık (lüks) | light (lux)', 'readUVS: morötesi ışık | ultraviolet light', 'readALS: ışık | light', 'readProximity: yakınlık | nearness',
  'readRange: uzaklık (mm) | distance (mm)', 'readRangeSingleMillimeters: uzaklık (mm) | distance (mm)', 'readRangeContinuousMillimeters: uzaklık (mm) | distance (mm)',
  'getBusVoltage_V: gerilim (V) | voltage (V)', 'getBusVoltage: gerilim (V) | voltage (V)', 'getCurrent_mA: akım (mA) | current (mA)', 'getPower_mW: güç (mW) | power (mW)', 'getShuntVoltage_mV: direnç üstündeki gerilim (mV) | voltage at the shunt (mV)',
  'readAngle: açı (0-4095) | angle (0 to 4095)', 'getAngleX: x açısı | angle x', 'getAngleY: y açısı | angle y', 'getAngleZ: z açısı | angle z', 'getAccX: x ivmesi | acceleration x', 'getAccY: y ivmesi | acceleration y', 'getAccZ: z ivmesi | acceleration z', 'getAzimuth: pusula açısı | compass angle', 'readPedometer: adım sayısı | number of steps',
  'getIR: kızılötesi ölçümü | infrared reading', 'getRed: kırmızı ölçümü | red reading', 'getKey: basılan tuş | key that was pressed', 'getWeight: ağırlık | weight',
);

export const OBJECTS: readonly Kind[] = [
  ...table('parts', [
    ['servo-pin', '$servo.attach($pin);', '{servo} {pin} pinine bağlı', '{servo} is at pin {pin}', { servo, pin: pin() }],
    ['servo-pin-range', '$servo.attach($pin, $least, $most);', '{servo} {pin} pinine bağlı, sinyali {least} ile {most} µs arası', '{servo} is at pin {pin}, with signals from {least} to {most} µs', { servo, pin: pin(), least: n('500'), most: n('2500') }, more],
    ['servo-turn', '$servo.write($angle);', '{servo} {angle} dereceye dönsün', 'turn {servo} to {angle} degrees', { servo, angle: n('90') }],
    ['servo-signal', '$servo.writeMicroseconds($us);', '{servo} {us} µs sinyal alsın', 'give {servo} a signal of {us} µs', { servo, us: n('1500') }, more],
    ['servo-angle', '$servo.read()', '{servo} kaç derecede', 'angle of {servo}', { servo }, { gives: 'number' }],
    ['servo-free', '$servo.detach();', '{servo} serbest kalsın', 'let go of {servo}', { servo }, more],
    ['servo-speed', '$servo.setPeriodHertz($hz);', '{servo} saniyede {hz} sinyal alsın', 'give {servo} {hz} signals per second', { servo, hz: n('50') }, never],

    ['stepper-speed', '$stepper.setSpeed($rpm);', '{stepper} dakikada {rpm} tur hızla dönsün', 'let {stepper} make {rpm} turns per minute', { stepper, rpm: n('12') }],
    ['stepper-step', '$stepper.step($steps);', '{stepper} {steps} adım atsın', 'let {stepper} make {steps} steps', { stepper, steps: n('512') }],
    ['runner-most', '$runner.setMaxSpeed($speed);', '{runner} saniyede en çok {speed} adım atsın', 'let {runner} make {speed} steps per second at most', { runner, speed: n('500') }],
    ['runner-push', '$runner.setAcceleration($push);', '{runner} hızlanırken saniyede {push} adım hız kazansın', 'let {runner} speed up by {push}', { runner, push: n('200') }],
    ['runner-constant', '$runner.setSpeed($speed);', '{runner} saniyede {speed} adım atsın', 'let {runner} make {speed} steps per second', { runner, speed: n('200') }, more],
    ['runner-to', '$runner.moveTo($place);', '{runner} {place}. adıma gitsin', 'send {runner} to step {place}', { runner, place: n('1000') }],
    ['runner-by', '$runner.move($steps);', '{runner} {steps} adım öteye gitsin', 'send {runner} {steps} steps further', { runner, steps: n('1000') }, more],
    ['runner-run', '$runner.$how();', '{runner}: {how}', '{runner}: {how}', { runner, how: pick('run: hedefe doğru sıradaki adımı at | make the next step to its goal', 'runSpeed: sabit hızla sıradaki adımı at | make the next step at the set speed', 'runToPosition: hedefe varana kadar dön | turn until it is at its goal', 'stop: yavaşlayıp dur | slow down and stop', 'disableOutputs: akımı kes | switch the current off', 'enableOutputs: akımı ver | switch the current on') }],
    ['runner-left', '$runner.distanceToGo()', '{runner}: hedefe kalan adım', 'steps that {runner} has left to its goal', { runner }, { gives: 'number' }],
    ['runner-place', '$runner.currentPosition()', '{runner} kaçıncı adımda', 'step where {runner} is', { runner }, { gives: 'number', ...more }],
    ['runner-set-place', '$runner.setCurrentPosition($place);', '{runner} durduğu yeri {place}. adım saysın', 'call the place of {runner} step {place}', { runner, place: n('0') }, more],
    ['fan-rate', '$fan.setPWMFreq($hz);', '{fan}: saniyede {hz} sinyal ver', '{fan}: give {hz} signals per second', { fan, hz: n('50') }, more],
    ['fan-set', '$fan.setPWM($which, $from, $to);', '{fan}: {which}. çıkış {from} anında açılsın, {to} anında kapansın (0-4095)', '{fan}: switch output {which} on at {from} and off at {to} (0 to 4095)', { fan, which: n('0'), from: n('0'), to: n('307') }],
    ['fan-signal', '$fan.writeMicroseconds($which, $us);', '{fan}: {which}. çıkışa {us} µs sinyal ver', '{fan}: give output {which} a signal of {us} µs', { fan, which: n('0'), us: n('1500') }, more],

    ['json-set', '$doc[$what] = $value;', '{doc}: {what} değeri {value} olsun', '{doc}: make {what} {value}', { doc: json, what: any('"deger"'), value: any('1') }],
    ['json-part', '$doc[$what]', '{doc} içindeki {what}', '{what} in {doc}', { doc: json, what: any('"deger"') }, { gives: 'number' }],
    ['sun-ask', '$part.requestTemperatures();', '{part}: sıcaklığı ölç', '{part}: measure the temperature', { part: one(['DallasTemperature']) }],
    ['sun-read', '$part.getTempCByIndex($i)', '{part}: {i}. sensörün sıcaklığı (°C, ilki 0)', '{part}: temperature of sensor {i} (°C, the first is 0)', { part: one(['DallasTemperature']), i: n('0') }, { gives: 'number' }],
    ['part-event', '$part.getEvent(&$name);', '{part}: ölç, sonucu {name} içine koy', '{part}: measure and put the result into {name}', { part: handsOver(1), name: event('olcum', 'event') }, more],
    ['part-events', '$part.getEvent(&$a, &$b);', '{part}: ölç, sonuçları {a} ve {b} içine koy', '{part}: measure and put the results into {a} and {b}', { part: handsOver(2), a: event('a', 'a'), b: event('b', 'b') }, more],
    ['part-events-three', '$part.getEvent(&$a, &$b, &$c);', '{part}: ölç, sonuçları {a}, {b} ve {c} içine koy', '{part}: measure and put the results into {a}, {b} and {c}', { part: handsOver(3), a: event('a', 'a'), b: event('b', 'b'), c: event('c', 'c') }, more],
    ['part-air', '$part.performReading();', '{part}: havayı ölç', '{part}: measure the air', { part: one(able('performReading')) }, more],
    ['volts-channel', '$part.readADC_SingleEnded($which)', '{part}: {which}. girişin ölçümü', '{part}: reading of input {which}', { part: one(able('readADC_SingleEnded')), which: n('0') }, { gives: 'number' }],
    ['volts-of', '$part.computeVolts($reading)', '{part}: {reading} kaç volt', '{part}: {reading} in volts', { part: one(able('computeVolts')), reading: n('0') }, { gives: 'number', ...more }],
    ['volts-gain', '$part.setGain($gain);', '{part}: ölçüm aralığı {gain}', '{part}: measure in the range {gain}', { part: one(able('setGain', 'computeVolts')), gain: pickOr('GAIN_TWOTHIRDS: 6,144 V | 6.144 V', 'GAIN_ONE: 4,096 V | 4.096 V', 'GAIN_TWO: 2,048 V | 2.048 V', 'GAIN_FOUR: 1,024 V | 1.024 V', 'GAIN_EIGHT: 0,512 V | 0.512 V', 'GAIN_SIXTEEN: 0,256 V | 0.256 V') }, more],
    ['part-touched', '$part.touched()', '{part}: dokunulanlar', '{part}: what is touched', { part: one(['Adafruit_MPR121']) }, { gives: 'number' }],
    ['glass-touched', '$part.touched()', '{part}: dokunuluyor', '{part} is being touched', { part: one(['XPT2046_Touchscreen']) }, { gives: 'truth' }],

    ['scale-begin', '$scale.begin($data, $clock);', '{scale} hazırlansın, veri {data}, saat {clock}', 'get {scale} ready, data {data}, clock {clock}', { scale, data: pin(), clock: pin() }, more],
    ['scale-size', '$scale.set_scale($factor);', '{scale} ölçümü {factor} sayısına bölsün', 'let {scale} divide by {factor}', { scale, factor: n('420.0') }, more],
    ['scale-zero', '$scale.tare();', '{scale} sıfırlansın', 'set {scale} to zero', { scale }],
    ['scale-read', '$scale.get_units($times)', '{scale}: ağırlık ({times} ölçümün ortası)', 'weight on {scale} (middle of {times} readings)', { scale, times: n('5') }, { gives: 'number' }],
    ['scale-read-once', '$scale.get_units()', '{scale}: ağırlık', 'weight on {scale}', { scale }, { gives: 'number', ...more }],
    ['scale-ready', '$scale.is_ready()', '{scale} hazır', '{scale} is ready', { scale }, { gives: 'truth', ...more }],

    ['clock-ready', '$clock.begin()', '{clock} bağlı', '{clock} is there', { clock }, { gives: 'truth', ...more }],
    ['clock-now', 'DateTime $name = $clock.now();', '{name}: {clock} şu an kaçı gösteriyor', '{name}: the time that {clock} shows', { name: own('simdi', 'now'), clock }],
    ['clock-time', '$clock.now()', '{clock}: şimdiki an', 'time that {clock} shows', { clock }, more],
    ['clock-part', '$time.$what()', '{time}: {what}', '{time}: {what}', { time: one(['DateTime']), what: pick('hour: saat | hour', 'minute: dakika | minute', 'second: saniye | second', 'day: ayın günü | day of the month', 'month: ay | month', 'year: yıl | year', 'dayOfTheWeek: haftanın günü (0 pazar) | day of the week (0 is Sunday)', 'unixtime: 1970 başından beri geçen saniye | seconds since the start of 1970', 'twelveHour: saat (1-12) | hour (1 to 12)') }, { gives: 'number' }],
    ['clock-part-now', '$clock.now().$what()', '{clock}: {what}', '{clock}: {what}', { clock, what: pick('hour: saat | hour', 'minute: dakika | minute', 'second: saniye | second', 'day: gün | day', 'month: ay | month', 'year: yıl | year', 'unixtime: saniye sayısı | number of seconds') }, { gives: 'number', ...more }],
    ['clock-set', '$clock.adjust(DateTime(F(__DATE__), F(__TIME__)));', '{clock} programın yazıldığı ana ayarlansın', 'set {clock} to the time when the program was made', { clock }],
    ['clock-set-to', '$clock.adjust(DateTime($year, $month, $day, $hour, $minute, $second));', '{clock} ayarlansın: {day}.{month}.{year}, {hour}:{minute}:{second}', 'set {clock}: {year}-{month}-{day}, {hour}:{minute}:{second}', { clock, year: n('2027'), month: n('1'), day: n('1'), hour: n('12'), minute: n('0'), second: n('0') }],
    ['clock-date', 'DateTime($year, $month, $day, $hour, $minute, $second)', '{day}.{month}.{year}, {hour}:{minute}:{second}', '{year}-{month}-{day}, {hour}:{minute}:{second}', { year: n('2027'), month: n('1'), day: n('1'), hour: n('12'), minute: n('0'), second: n('0') }, never],
    ['clock-made', 'DateTime(F(__DATE__), F(__TIME__))', 'programın yazıldığı an', 'time when the program was made', undefined, never],
    ['clock-stopped', '$clock.lostPower()', '{clock}: pili bitmiş', '{clock}: its battery was empty', { clock: one(able('lostPower')) }, { gives: 'truth' }],
    ['clock-runs', '$clock.isrunning()', '{clock} çalışıyor', '{clock} is running', { clock: one(able('isrunning')) }, { gives: 'truth', ...more }],
    ['clock-start', '$clock.start();', '{clock} çalışsın', 'let {clock} run', { clock: one(['RTC_PCF8523', 'RTC_PCF8563']) }, more],

    ['pad-key', '$pad.getKey()', '{pad}: basılan tuş', 'key that was pressed on {pad}', { pad }, { gives: 'number' }],
    ['pad-wait', '$pad.waitForKey()', '{pad}: bir tuşa basılana kadar bekleyip gelen tuş', 'key from {pad}, after waiting for it', { pad }, { gives: 'number', ...more }],
    ['knob-count', '$knob.read()', '{knob}: dönme sayısı', '{knob}: how far it was turned', { knob: one(['Encoder']) }, { gives: 'number' }],
    ['knob-set', '$knob.write($count);', '{knob}: dönme sayısı {count} olsun', '{knob}: count from {count} on', { knob: one(['Encoder']), count: n('0') }, more],
    ['bounce-attach', '$button.attach($pin, $mode);', '{button} {pin} pininde, {mode}', '{button} is at pin {pin}, {mode}', { button: one(['Bounce', 'Button']), pin: pin(), mode: pickOr('INPUT_PULLUP: boşta HIGH | HIGH when it is left alone', 'INPUT: dışarıda dirençli | with a resistor outside') }, more],
    ['bounce-wait', '$button.interval($ms);', '{button}: titreme {ms} ms sürsün', 'let {button} settle for {ms} ms', { button: one(['Bounce', 'Button']), ms: n('10') }, more],
    ['bounce-look', '$button.update();', '{button}: bak, ne değişmiş', 'look at {button}', { button: one(['Bounce', 'Button']) }],
    ['bounce-was', '$button.$how()', '{button} {how}', '{button} {how}', { button: one(['Bounce', 'Button']), how: pick('fell: LOW oldu | went LOW', 'rose: HIGH oldu | went HIGH', 'changed: değişti | changed') }, { gives: 'truth' }],

    ['card-begin', '$reader.PCD_Init();', '{reader} hazırlansın', 'get {reader} ready', { reader }, more],
    ['card-there', '$reader.PICC_IsNewCardPresent()', '{reader} yeni bir kart gördü', '{reader} sees a new card', { reader }, { gives: 'truth' }],
    ['card-read', '$reader.PICC_ReadCardSerial()', '{reader} kartın numarasını okudu', '{reader} could read the number of the card', { reader }, { gives: 'truth' }],
    ['card-byte', '$reader.uid.uidByte[$i]', '{reader}: kart numarasının {i}. baytı (ilki 0)', '{reader}: byte {i} of the card number (the first is 0)', { reader, i: n('0') }, { gives: 'number' }],
    ['card-size', '$reader.uid.size', '{reader}: kart numarasının bayt sayısı', '{reader}: number of bytes in the card number', { reader }, { gives: 'number', ...more }],
    ['card-done', '$reader.PICC_HaltA();', '{reader}: bu kartla işi bitir', '{reader}: be done with this card', { reader }],

    ['remote-begin', ['$remote.begin($pin);', '$remote.begin($pin, ENABLE_LED_FEEDBACK);', '$remote.begin($pin, DISABLE_LED_FEEDBACK);'], '{remote} {pin} pininden kumandayı dinlesin', '{remote}: listen to the remote control at pin {pin}', { remote, pin: pin() }],
    ['remote-came', '$remote.decode()', '{remote}: kumandadan bir tuş geldi', '{remote}: a key came from the remote control', { remote }, { gives: 'truth' }],
    ['remote-key', '$remote.decodedIRData.command', '{remote}: gelen tuşun numarası', '{remote}: number of the key that came', { remote }, { gives: 'number' }],
    ['remote-from', '$remote.decodedIRData.address', '{remote}: kumandanın numarası', '{remote}: number of the remote control', { remote }, { gives: 'number', ...more }],
    ['remote-flags', '$remote.decodedIRData.flags', '{remote}: gelen tuşun işaretleri', '{remote}: marks of the key that came', { remote }, { gives: 'number', ...never }],
    ['remote-on', '$remote.resume();', '{remote}: sıradaki tuşu dinle', '{remote}: listen for the next key', { remote }],

    ['player-play', '$player.play($track);', '{player}: {track}. şarkıyı çal', '{player}: play track {track}', { player, track: n('1') }],
    ['player-loud', '$player.volume($level);', '{player}: ses {level} olsun (0-30)', '{player}: set the volume to {level} (0 to 30)', { player, level: n('15') }],
    ['player-do', '$player.$how();', '{player}: {how}', '{player}: {how}', { player, how: pick('pause: duraklat | pause', 'start: devam et | go on', 'next: sonraki şarkı | next track', 'previous: önceki şarkı | previous track', 'stop: dur | stop') }],
    ['radio-open', '$radio.begin($hz)', '{radio} {hz} Hz ile hazır', '{radio} is ready at {hz} Hz', { radio, hz: n('433000000') }, { gives: 'truth', ...more }],
    ['radio-pins', '$radio.setPins($cs, $reset, $news);', '{radio} pinleri: seçme {cs}, reset {reset}, haber {news}', 'pins of {radio}: select {cs}, reset {reset}, news {news}', { radio, cs: n('18'), reset: n('14'), news: n('26') }, more],
    ['radio-start', '$radio.beginPacket();', '{radio}: yeni bir haber hazırla', '{radio}: begin a message', { radio }],
    ['radio-send', '$radio.endPacket();', '{radio}: haberi yolla', '{radio}: send the message', { radio }],
    ['radio-came', '$radio.parsePacket()', '{radio}: gelen haberin bayt sayısı', '{radio}: bytes of the message that came', { radio }, { gives: 'number' }],
    ['radio-strength', '$radio.packetRssi()', '{radio}: gelen haberin gücü (dBm)', '{radio}: strength of the message that came (dBm)', { radio }, { gives: 'number', ...more }],
    ['place-feed', '$gps.encode($letter)', '{gps}: gelen {letter} harfiyle bir bilgi tamamlandı', '{gps}: {letter} made a piece of news complete', { gps, letter: any("'a'") }, { gives: 'truth', ...more }],
    ['place-of', '$gps.location.$which()', '{gps}: {which}', '{gps}: {which}', { gps, which: pick('lat: enlem | latitude', 'lng: boylam | longitude') }, { gives: 'number' }],
    ['place-known', '$gps.location.isValid()', '{gps}: yer biliniyor', '{gps}: the place is known', { gps }, { gives: 'truth' }],
    // Behind the ones that say more about it.
    ['part-read', '$part.$what()', '{part}: {what}', '{part}: {what}', { part: one([...new Set(READS.flatMap((c) => able(String(c.code))))]), what: { is: 'choice', of: READS } }, { gives: 'number', ...more }],
  ]),
  ...table('serial', [
    ['line-write', '$line.print($what);', '{line}: {what} yolla', 'send {what} through {line}', { line, what: printed('Merhaba', 'Hello') }],
    ['line-write-line', '$line.println($what);', '{line}: {what} yolla, alt satıra geç', 'send {what} through {line} and go to the next line', { line, what: printed('Merhaba', 'Hello') }],
    ['line-write-digits', ['$line.print($what, $digits);'], '{line}: {what} yolla, biçimi {digits}', 'send {what} through {line} in the form {digits}', { line, what: n('3.14159'), digits: n('1') }, more],
    ['line-next', '$line.println();', '{line}: alt satıra geç', 'go to the next line in {line}', { line }, more],
    ['line-byte', '$line.write($value);', '{line}: {value} baytını yolla', 'send the byte {value} through {line}', { line, value: any('65') }, more],
    ['line-form', '$line.printf($text, $$with);', '{line}: {text} biçiminde yolla: {with}', 'send through {line} in the form {text}: {with}', { line, text: words('Değer: %d\\n', 'Value: %d\\n'), with: { is: 'values', first: '0' } }, { ...more, chips: ['esp32', 'esp8266', 'rp2040'] }],
    ['line-open', '$line.begin($speed);', '{line} {speed} hızıyla açılsın', 'open {line} at {speed}', { line: wired, speed: n('9600') }, more],
    ['line-open-pins', '$line.begin($speed, $form, $rx, $tx);', '{line} {speed} hızıyla açılsın, RX {rx}, TX {tx}, biçim {form}', 'open {line} at {speed}, RX {rx}, TX {tx}, form {form}', { line, speed: n('9600'), form: pickOr('SERIAL_8N1: 8N1 | 8N1'), rx: n('16'), tx: n('17') }, { offer: 'more', chips: ['esp32'] }],
    ['line-came', ['$line.available() > 0', '$line.available()'], '{line}: bir şey geldi', 'something came through {line}', { line }, { gives: 'truth' }],
    ['line-letter', '$line.read()', '{line}: gelen harf', 'letter that came through {line}', { line }, { gives: 'number' }],
    ['line-until', '$line.readStringUntil($end)', '{line}: {end} harfine kadar gelen yazı', 'text that came through {line} up to {end}', { line, end: { is: 'typed', as: 'letter', first: "'\\n'" } }, { gives: 'text' }],
    ['line-number', '$line.parseInt()', '{line}: gelen sayı', 'number that came through {line}', { line }, { gives: 'number', ...more }],
    ['line-patience', '$line.setTimeout($ms);', '{line}: gelecek yazıyı en çok {ms} ms bekle', 'wait {ms} ms at most for words from {line}', { line, ms: n('100') }, more],
    ['line-text', '$line.readString()', '{line}: gelen bütün yazı', 'all the text that came through {line}', { line }, { gives: 'text', ...more }],
  ]),
  ...table('more', [
    ['part-ready', '$part.begin();', '{part} hazırlansın', 'get {part} ready', { part: { is: 'name', of: ['object'] } }, never],
    ['part-start', '$part.begin($$with);', '{part} hazırlansın: {with}', 'get {part} ready: {with}', { part: { is: 'name', of: ['object'] }, with: { is: 'values' } }, never],
    ['part-started', '$part.begin($$with)', '{part} hazır ({with})', '{part} is ready ({with})', { part: { is: 'name', of: ['object'] }, with: { is: 'values' } }, { gives: 'truth', ...never }],
    ['part-start-i2c', '$part.begin_I2C($$with)', '{part} I2C ile hazır ({with})', '{part} is ready over I2C ({with})', { part: { is: 'name', of: ['object'] }, with: { is: 'values' } }, { gives: 'truth', ...never }],
  ]),
];
