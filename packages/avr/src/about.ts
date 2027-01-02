import type { ChipPlan } from './chips.ts';

/**
 * What the registers and their bits are for, in one short sentence each, after the register descriptions in the data
 * sheets. `{1}` and `{2}` are the letters and numbers of a name: the 1 and the A of OCR1A.
 */

type Say = readonly [way: RegExp, tr: string, en: string];
const read = (table: string): Say[] =>
  table
    .trim()
    .split('\n')
    .map((line) => {
      const [way, tr, en] = line.split(' | ') as [string, string, string];
      return [new RegExp(`^(?:${way})$`), tr, en];
    });

const REGISTERS = read(String.raw`
PIN([A-L]) | {1} portunun pinlerinde şu anda olan seviyeler. Bir bite 1 yazmak PORT{1} içindeki aynı biti ters çevirir | the levels on the pins of port {1} right now. Writing a 1 to a bit turns the same bit of PORT{1} around
DDR([A-L]) | {1} portunun yönleri: 1 çıkış, 0 giriş | the directions of port {1}: 1 is an output, 0 an input
PORT([A-L]) | {1} portu: çıkışta pinin seviyesi, girişte 1 içteki direnci açar | port {1}: the level of an output, and for an input a 1 switches on the resistor inside
SREG | durum yazmacı: hesapların bıraktığı bayraklar ve kesmelerin ana anahtarı (I) | the status register: flags that calculations leave, and the main switch of the interrupts (I)
SP([LH]) | yığının tepesi. Çağrılar dönüş adresini oraya koyar | the top of the stack. Calls put the address to come back to there
GPIOR\d | boş bir yazmaç, içine ne istersen koyarsın | a free register for whatever you want
TCCR(\d)A | zamanlayıcı {1}: OC pinlerinin ne yapacağı ve çalışma biçiminin bir bölümü | timer {1}: what the OC pins do, and a part of the mode
TCCR(\d)B | zamanlayıcı {1}: saatini kaça böleceği ve çalışma biçiminin kalanı | timer {1}: by how much its clock is divided, and the rest of the mode
TCCR(\d)[CDE]? | zamanlayıcı {1} için ayarlar | settings of timer {1}
TCNT(\d)[LH]? | zamanlayıcı {1} şu anda buraya kadar saydı | timer {1} has counted this far
TC4H | zamanlayıcı 4 sayılarının üst iki biti | the two highest bits of the numbers of timer 4
OCR(\d)([A-D])[LH]? | zamanlayıcı {1} bu sayıya gelince {2} kanalında bir şey olur: pin değişir ya da kesme gelir | at this number of timer {1} something happens on its channel {2}: a pin changes or an interrupt comes
ICR(\d)[LH]? | zamanlayıcı {1}: dışarıdan işaret geldiğinde sayacın gösterdiği sayı | timer {1}: what the counter showed when a signal came from outside
TIMSK | zamanlayıcılar hangi olaylarda kesme isteyecek | at which events the timers ask for an interrupt
TIFR | zamanlayıcılarda olan biten: bayraklar. 1 yazmak bayrağı siler | what has happened in the timers: their flags. Writing a 1 clears a flag
TIMSK(\d) | zamanlayıcı {1} hangi olaylarda kesme isteyecek | at which events timer {1} asks for an interrupt
TIFR(\d) | zamanlayıcı {1} için olan biten: bayraklar. 1 yazmak bayrağı siler | what has happened in timer {1}: its flags. Writing a 1 clears a flag
GTCCR | zamanlayıcıların bölücüsünü sıfırlar, hepsini aynı anda başlatmaya yarar | resets the divider of the timers, so that they start together
ASSR | zamanlayıcı 2 dışarıdaki bir saat kristaliyle çalışsın mı | whether timer 2 runs from a watch crystal outside
DT\w+ | iki PWM çıkışının arasındaki ölü zaman | the dead time between two PWM outputs
UDR(\d) | seri hat {1}: okuyunca gelen bayt, yazınca gönderilecek bayt | serial line {1}: the byte that came in when read, the byte to send when written
UCSR(\d)A | seri hat {1}: bayt geldi mi, yenisi yazılabilir mi | serial line {1}: whether a byte came in and whether the next one can be written
UCSR(\d)B | seri hat {1}: almayı, göndermeyi ve kesmelerini açar | serial line {1}: switches on receiving, sending and its interrupts
UCSR(\d)[CD] | seri hat {1}: bir baytta kaç bit, eşlik ve durma bitleri | serial line {1}: how many bits a byte has, parity and stop bits
UBRR(\d)[LH] | seri hat {1}: hızı. Küçük sayı daha hızlı | serial line {1}: its speed. A smaller number is faster
ADMUX | analog ölçüm: hangi pin ölçülecek, neye göre | analog converter: which pin it measures, and against what
ADCSRA | analog ölçüm: açma, başlatma ve saatinin bölücüsü | analog converter: on, start, and the divider of its clock
ADCSRB | analog ölçüm: onu kendiliğinden başlatan olay | analog converter: the event that starts it by itself
ADC([LH]) | son analog ölçümün sonucu, 0 ile 1023 arası iki parçada. Önce ADCL okunur | the result of the last analog measurement, 0 to 1023 in two halves. ADCL is read first
DIDR\d | analog pinlerin sayısal girişini kapatır | switches off the digital input of analog pins
ACSR | iki pindeki gerilimi karşılaştırır: hangisi yüksek | compares the voltage of two pins: which one is higher
SPCR | SPI: açma, hız ve kimin yönettiği | SPI: on, its speed and who is in charge
SPSR | SPI: bayt bitti mi | SPI: whether the byte is through
SPDR | SPI: yazınca bayt yola çıkar, okuyunca gelen bayt | SPI: writing sends a byte, reading gives the one that came in
TWBR | I2C hattının hızı | the speed of the I2C bus
TWSR | I2C: son adımın sonucu (üst beş bit) | I2C: how the last step ended (the upper five bits)
TWAR | I2C: çipin kendi adresi | I2C: the address of the chip itself
TWAMR | I2C: adresin hangi bitlerine bakılmayacağı | I2C: which bits of the address do not count
TWDR | I2C: gönderilen ya da gelen bayt | I2C: the byte that is sent or came in
TWCR | I2C: adımları başlatır ve bittiğini söyler | I2C: starts each step and tells when it is done
USIDR | USI: kaydırılan bayt. Küçük çipte SPI ve I2C bununla yapılır | USI: the byte that is shifted. The small chip does SPI and I2C with it
USIBR | USI: son gelen bayt | USI: the last byte that came in
USISR | USI: bayraklar ve bit sayacı | USI: flags and the counter of the bits
USICR | USI: çalışma biçimi ve saati | USI: its mode and its clock
EEAR([LH]) | EEPROM içindeki yer | the place in the EEPROM
EEDR | EEPROM için bayt: okunan ya da yazılacak | the byte for the EEPROM: read from it or to write
EECR | EEPROM okumayı ve yazmayı başlatır | starts reading and writing the EEPROM
MCUSR | çip en son neden sıfırlandı | why the chip was reset last
MCUCR | çipin genel ayarları | general settings of the chip
SMCR | uyku: izin ve hangi uyku | sleep: allowed, and which kind
WDT(?:CSR|CR) | bekçi köpeği (watchdog): program takılırsa çipi sıfırlayan sayaç | the watchdog: a counter that resets the chip when the program hangs
CLKPR | çipin saatini böler, yavaş çalışan çip az akım çeker | divides the clock of the chip. A slow chip takes less current
PRR\d? | kullanılmayan bölümlerin elektriğini keser | cuts the power of parts that are not used
OSCCAL | içteki saatin ince ayarı | fine tuning of the clock inside
PLLCSR | içteki hızlı saati (PLL) açar | switches on the fast clock inside (PLL)
SPMCSR | program belleğini programın kendisinden yazmak için | for writing the program memory from the program itself
EICRA|EICRB | INT pinleri hangi değişimde kesme isteyecek | at which change the INT pins ask for an interrupt
EIMSK | INT pinlerinin kesmelerini açar | switches on the interrupts of the INT pins
EIFR | INT pinlerinde değişim oldu: bayraklar | a change came on the INT pins: flags
GIMSK | INT0 kesmesini ve pin değişimi kesmesini açar | switches on the interrupt INT0 and the one for pin changes
GIFR | INT0 ve pin değişimi kesmelerinin bayrakları | flags of the interrupt INT0 and the one for pin changes
PCICR | pin değişimi kesmelerini grup grup açar | switches on the pin change interrupts, group by group
PCIFR | hangi grupta pin değişti: bayraklar | in which group a pin has changed: flags
PCMSK\d? | bu gruptaki hangi pinler kesme isteyebilir | which pins of this group may ask for an interrupt
RAMPZ | Z yazmacının 64 KB ötesine giden üst bitleri | the highest bits of Z, to get beyond 64 KB
EIND | eijmp ve eicall için adresin en üst biti | the highest bit of the address for eijmp and eicall
XMCR[AB] | dışarıdan takılan belleğin ayarları | settings for memory outside of the chip
OCDR|DWDR | hata ayıklama aletleri için | for debugging tools
`);

const BITS = read(String.raw`
PORT([A-L])(\d)|P([A-L])(\d) | {1}{2} pini. Çıkışta 1 yüksek seviyedir, girişte içteki direnci açar | pin {1}{2}. For an output 1 is the high level, for an input it switches on the resistor inside
DD([A-L])(\d) | {1}{2} pininin yönü: 1 çıkış | the direction of pin {1}{2}: 1 is an output
PIN([A-L])(\d) | {1}{2} pininde şu anda olan seviye | the level on pin {1}{2} right now
CS(\d)\d | zamanlayıcı {1} saatini kaça bölecek. Hepsi 0 ise sayaç durur | by how much timer {1} divides the clock. With all at 0 it stands still
WGM(\d)\d | zamanlayıcı {1} nasıl sayacak: düz, CTC ya da PWM | how timer {1} counts: normal, CTC or PWM
CTC1 | zamanlayıcı 1 OCR1C sayısına gelince baştan başlar | timer 1 begins again at the number in OCR1C
PWM(\d)([ABD]) | zamanlayıcı {1}, {2} kanalında PWM üretir | timer {1} makes PWM on channel {2}
COM(\d)([A-D])\d | OC{1}{2} pini ne yapacak: hiçbir şey, ters dönme, sönme ya da yanma | what pin OC{1}{2} does: nothing, turn around, go off or go on
OCIE(\d)([A-D]) | sayaç OCR{1}{2} sayısına gelince kesme iste | ask for an interrupt when the counter gets to OCR{1}{2}
OCF(\d)([A-D]) | sayaç OCR{1}{2} sayısına geldi | the counter got to OCR{1}{2}
TOIE(\d) | sayaç {1} taşınca kesme iste | ask for an interrupt when counter {1} runs over
TOV(\d) | sayaç {1} taştı | counter {1} ran over
ICIE(\d) | dışarıdan işaret gelince kesme iste | ask for an interrupt when a signal comes from outside
ICF(\d) | dışarıdan işaret geldi, sayı ICR{1} içinde | a signal came from outside, the number is in ICR{1}
ICES(\d) | hangi kenar yakalanacak: 1 yükselen | which edge is caught: 1 is the rising one
ICNC(\d) | gürültüyü süzer: aynı seviye dört kez görülmeli | filters noise: the same level has to be seen four times
FOC(\d)([A-D]) | karşılaştırma olmuş gibi pini hemen değiştirir | changes the pin at once, as if the numbers had met
RXEN(\d) | seri hat {1} için almayı açar | switches on receiving on serial line {1}
TXEN(\d) | seri hat {1} için göndermeyi açar | switches on sending on serial line {1}
RXCIE(\d) | bayt gelince kesme iste | ask for an interrupt when a byte came in
TXCIE(\d) | gönderme bitince kesme iste | ask for an interrupt when sending is done
UDRIE(\d) | yeni bayt yazılabilince kesme iste | ask for an interrupt when the next byte can be written
RXC(\d) | bir bayt geldi, UDR{1} okunabilir | a byte came in, UDR{1} can be read
TXC(\d) | son bayt hattan çıktı | the last byte has left
UDRE(\d) | yer var, UDR{1} içine yeni bayt yazılabilir | there is room, the next byte can be written to UDR{1}
U2X(\d) | seri hat {1} iki kat hızlı | serial line {1} at double speed
UCSZ(\d)\d | bir baytta kaç bit olacak | how many bits a byte has
UPM(\d)\d | eşlik biti: yok, çift ya da tek | the parity bit: none, even or odd
USBS(\d) | iki durma biti | two stop bits
FE(\d)|DOR(\d)|UPE(\d) | seri hatta bir hata oldu | something went wrong on the serial line
ADEN | analog ölçümü açar | switches on the analog converter
ADSC | ölçümü başlatır, bitince 0 olur | starts a measurement and becomes 0 when it is done
ADATE | ölçüm kendiliğinden yeniden başlar | the measurement starts again by itself
ADIF | ölçüm bitti | the measurement is done
ADIE | ölçüm bitince kesme iste | ask for an interrupt when the measurement is done
ADPS\d | ölçümün saati: çipin saatini kaça bölecek | the clock of the converter: by how much it divides that of the chip
REFS\d | en büyük sayı hangi gerilim demek | which voltage is the largest number
ADLAR | sonucu sola yaslar, ADCH tek başına yeter | moves the result to the left, so that ADCH alone is enough
MUX\d | hangi pin ölçülecek | which pin is measured
INT(\d) | INT{1} pininin kesmesini açar | switches on the interrupt of pin INT{1}
INTF(\d) | INT{1} pininde değişim oldu | a change came on pin INT{1}
ISC(\d)\d | INT{1} hangi değişimde kesme ister: 0 seviye, değişim, düşen, yükselen | at which change INT{1} asks: low level, any, falling or rising
PCIE(\d?) | pin değişimi kesmesini açar | switches on the pin change interrupt
PCIF(\d?) | bu gruptan bir pin değişti | a pin of this group has changed
PCINT(\d+) | bu pin değişince kesme istenebilir | this pin may ask for an interrupt when it changes
SPE | SPI bölümünü açar | switches on SPI
SPIE | bayt bitince kesme iste | ask for an interrupt when the byte is through
SPIF | bayt gitti ve geldi | the byte went out and one came in
MSTR | çip SPI hattını yönetir | the chip is in charge of the SPI bus
DORD | önce en küçük bit gider | the lowest bit goes first
CPOL|CPHA | SPI saatinin biçimi | the shape of the SPI clock
SPR\d|SPI2X | SPI hattının hızı | the speed of the SPI bus
TWINT | adım bitti. 1 yazmak sıradakini başlatır | the step is done. Writing a 1 starts the next one
TWSTA | hatta başla işareti gönder | send a start on the bus
TWSTO | hatta bitir işareti gönder | send a stop on the bus
TWEA | gelen bayta "aldım" de | answer a byte with "got it"
TWEN | I2C bölümünü açar | switches on I2C
TWIE | adım bitince kesme iste | ask for an interrupt when the step is done
TWPS\d | I2C hızının bölücüsü | the divider of the I2C speed
SE | sleep komutuna izin verir | allows the instruction sleep
SM\d | hangi uyku | which kind of sleep
WDE | bekçi köpeği süre dolunca çipi sıfırlar | the watchdog resets the chip when its time is over
WDIE | bekçi köpeği süre dolunca kesme ister | the watchdog asks for an interrupt when its time is over
WDCE | ayarları dört vuruş için açar | opens the settings for four cycles
WDP\d | bekçi köpeğinin süresi | the time of the watchdog
EERE | EEPROM okur | reads the EEPROM
EEPE | EEPROM yazmaya başlar, bitince 0 olur | starts writing the EEPROM and becomes 0 when it is done
EEMPE | yazmaya dört vuruş için izin verir | allows writing for four cycles
EERIE | EEPROM hazır olunca kesme iste | ask for an interrupt when the EEPROM is free
PORF | elektrik yeni geldi | the power has just come on
EXTRF | sıfırlama düğmesine basıldı | the reset button was pressed
BORF | gerilim çok düşmüştü | the voltage had dropped too far
WDRF | bekçi köpeği sıfırladı | the watchdog did it
PUD | bütün iç dirençleri kapatır | switches off all resistors inside
IVSEL|IVCE | kesme tablosu önyükleyicinin yanına taşınsın mı | whether the table of the interrupts moves to the boot loader
`);

const INTERRUPTS = read(String.raw`
RESET | çip burada başlar | the chip begins here
INT(\d) | INT{1} pini değişince | when pin INT{1} changes
PCINT(\d) | {1}. gruptan bir pin değişince | when a pin of group {1} changes
WDT | bekçi köpeğinin süresi dolunca | when the time of the watchdog is over
TIM(?:ER)?(\d)_COMP([A-D]) | sayaç {1}, OCR{1}{2} sayısına gelince | when counter {1} gets to OCR{1}{2}
TIM(?:ER)?(\d)_OVF | sayaç {1} taşınca | when counter {1} runs over
TIM(?:ER)?(\d)_CAPT | sayaç {1} için dışarıdan işaret gelince | when a signal for counter {1} comes from outside
TIM(?:ER)?(\d)_FPF | zamanlayıcı {1} bir arıza işareti alınca | when timer {1} gets a fault signal
SPI_STC | SPI baytı bitince | when the SPI byte is through
USART(\d?)_RX | seri hattan bayt gelince | when a byte came in on the serial line
USART(\d?)_UDRE | seri hatta yeni bayt için yer olunca | when there is room for the next byte on the serial line
USART(\d?)_TX | seri hatta gönderme bitince | when the serial line has sent everything
ADC | analog ölçüm bitince | when the analog measurement is done
EE_RE?A?DY | EEPROM hazır olunca | when the EEPROM is free
ANA(?:LOG)?_COMP | karşılaştırılan iki gerilim yer değiştirince | when the comparison of two voltages turns over
TWI | I2C adımı bitince | when a step of the I2C bus is done
SPM_READY | program belleği yazılınca | when the program memory is written
USI_START | USI hattında başla işareti gelince | when a start comes on the USI lines
USI_OVF | USI baytı bitince | when the byte of the USI is through
USB_\w+ | USB için | for USB
`);

const say = (table: readonly Say[], name: string): { tr: string; en: string } | undefined => {
  for (const [way, tr, en] of table) {
    const found = way.exec(name);
    if (!found) continue;
    const groups = found.slice(1).filter((g) => g !== undefined);
    const fill = (text: string) => text.replace(/\{(\d)\}/g, (_, n: string) => groups[Number(n) - 1] ?? '').replace(/ {2,}/g, ' ');
    return { tr: fill(tr), en: fill(en) };
  }
  return undefined;
};

/** What a register is for. Undefined: nobody has written about it here. */
export const aboutRegister = (name: string): { tr: string; en: string } | undefined => say(REGISTERS, name);
/** What a bit of a register is for. */
export const aboutBit = (name: string): { tr: string; en: string } | undefined => say(BITS, name);
/** When an interrupt comes. `name` as in the plan of the chip: TIMER1_COMPA. */
export const aboutInterrupt = (name: string): { tr: string; en: string } | undefined => say(INTERRUPTS, name);

/** The register that a bit belongs to, and its number there. */
export function bitOf(plan: ChipPlan, name: string): { register: string; bit: number } | undefined {
  const full = name.replace(/^P([A-L]\d)$/, 'PORT$1');
  for (const r of plan.registers) {
    const i = r.bits.indexOf(full);
    if (i >= 0 && full !== '-') return { register: r.name, bit: 7 - i };
  }
  return undefined;
}
