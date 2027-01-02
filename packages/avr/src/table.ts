/**
 * The instructions as the manual lists them (AVR Instruction Set Manual, DS40002198): their bits, what may stand behind
 * them, the cycles, the flags they change, and what they do in simple words. The assembler and the listing both use
 * this table, so what one writes the other reads.
 */

/**
 * What may stand behind an instruction.
 * d, r: a register. dh, rh: one of R16 to R31. dm, rm: R16 to R23. dw, rw: a pair, given by its even number.
 * dp: one of the pairs at 24, 26, 28 and 30. K: a number with 8 bits, K6: with 6. Kc: a mask that is turned around.
 * A: an I/O register, A5: one of the first 32. b, bt: the number of a bit. s: a bit of SREG.
 * j7, j12: a place nearby. ja: any place. m: an address in the data memory.
 * X, X+ and so on stand as they are. Y+q and Z+q: with a number behind it.
 */
export type Arg = 'd' | 'r' | 'dh' | 'rh' | 'dm' | 'rm' | 'dw' | 'rw' | 'dp' | 'K' | 'K6' | 'Kc' | 'A' | 'A5' | 'b' | 's' | 'j7' | 'j12' | 'ja' | 'm' | 'X' | 'X+' | '-X' | 'Y' | 'Y+' | '-Y' | 'Z' | 'Z+' | '-Z' | 'Y+q' | 'Z+q';

export interface Instruction {
  name: string;
  args: readonly Arg[];
  /** Sixteen places from the highest bit down: 0, 1 or the letter of what stands there. */
  bits: string;
  /** A second word follows. */
  long: boolean;
  cycles: string;
  /** Flags that it changes. */
  flags: string;
  tr: string;
  en: string;
  /** Another name for an instruction that stands in the table already. The listing uses it where it says more. */
  alias: boolean;
}

/** In the texts {1} and {2} are what stands behind the instruction. */
const TABLE = `
add d,r | 000011rdddddrrrr | 1 | HSVNZC | {1} = {1} + {2} | {1} = {1} + {2}
adc d,r | 000111rdddddrrrr | 1 | HSVNZC | {1} = {1} + {2} + elde (C) | {1} = {1} + {2} + carry (C)
adiw dp,K6 | 10010110KKddKKKK | 2 | SVNZC | {1} çiftine {2} ekler | adds {2} to the pair {1}
sub d,r | 000110rdddddrrrr | 1 | HSVNZC | {1} = {1} - {2} | {1} = {1} - {2}
subi dh,K | 0101KKKKddddKKKK | 1 | HSVNZC | {1} içinden {2} çıkarır | takes {2} away from {1}
sbc d,r | 000010rdddddrrrr | 1 | HSVNZC | {1} = {1} - {2} - ödünç (C) | {1} = {1} - {2} - borrow (C)
sbci dh,K | 0100KKKKddddKKKK | 1 | HSVNZC | {1} içinden {2} ve ödüncü (C) çıkarır | takes {2} and the borrow (C) away from {1}
sbiw dp,K6 | 10010111KKddKKKK | 2 | SVNZC | {1} çiftinden {2} çıkarır | takes {2} away from the pair {1}
tst d | 001000rdddddrrrr | 1 | SVNZ | {1} sıfır mı ya da eksi mi, bakar | looks whether {1} is zero or negative | alias
and d,r | 001000rdddddrrrr | 1 | SVNZ | {1} içinde yalnız {2} içinde de 1 olan bitler kalır | keeps in {1} only the bits that are 1 in {2} too
andi dh,K | 0111KKKKddddKKKK | 1 | SVNZ | {1} içinde yalnız {2} sayısının 1 olan bitleri kalır | keeps in {1} only the bits that are 1 in {2}
cbr dh,Kc | 0111KKKKddddKKKK | 1 | SVNZ | {1} içinde {2} sayısının gösterdiği bitleri 0 yapar | makes the bits of {2} in {1} 0 | alias
or d,r | 001010rdddddrrrr | 1 | SVNZ | {1} içinde {2} içinde 1 olan bitleri de 1 yapar | also makes the bits 1 in {1} that are 1 in {2}
ori dh,K | 0110KKKKddddKKKK | 1 | SVNZ | {1} içinde {2} sayısının gösterdiği bitleri 1 yapar | makes the bits of {2} in {1} 1
sbr dh,K | 0110KKKKddddKKKK | 1 | SVNZ | {1} içinde {2} sayısının gösterdiği bitleri 1 yapar | makes the bits of {2} in {1} 1 | alias
clr d | 001001rdddddrrrr | 1 | SVNZ | {1} = 0 | {1} = 0 | alias
eor d,r | 001001rdddddrrrr | 1 | SVNZ | {1} içinde {2} içinde 1 olan bitleri ters çevirir | turns the bits of {1} around that are 1 in {2}
com d | 1001010ddddd0000 | 1 | SVNZC | {1} içindeki bütün bitleri ters çevirir | turns all bits of {1} around
neg d | 1001010ddddd0001 | 1 | HSVNZC | {1} = -{1} | {1} = -{1}
inc d | 1001010ddddd0011 | 1 | SVNZ | {1} sayısını 1 artırır | adds 1 to {1}
dec d | 1001010ddddd1010 | 1 | SVNZ | {1} sayısını 1 azaltır | takes 1 away from {1}
ser dh | 11101111dddd1111 | 1 | | {1} = 255 | {1} = 255 | alias
mul d,r | 100111rdddddrrrr | 2 | ZC | R1:R0 = {1} x {2} | R1:R0 = {1} x {2}
muls dh,rh | 00000010ddddrrrr | 2 | ZC | R1:R0 = {1} x {2}, ikisi de işaretli | R1:R0 = {1} x {2}, both with a sign
mulsu dm,rm | 000000110ddd0rrr | 2 | ZC | R1:R0 = {1} x {2}, yalnız {1} işaretli | R1:R0 = {1} x {2}, only {1} with a sign
fmul dm,rm | 000000110ddd1rrr | 2 | ZC | R1:R0 = {1} x {2} x 2, kesirli sayılar için | R1:R0 = {1} x {2} x 2, for fractions
fmuls dm,rm | 000000111ddd0rrr | 2 | ZC | R1:R0 = {1} x {2} x 2, işaretli kesirli sayılar için | R1:R0 = {1} x {2} x 2, for fractions with a sign
fmulsu dm,rm | 000000111ddd1rrr | 2 | ZC | R1:R0 = {1} x {2} x 2, yalnız {1} işaretli | R1:R0 = {1} x {2} x 2, only {1} with a sign
rjmp j12 | 1100kkkkkkkkkkkk | 2 | | {1} yerine atlar | jumps to {1}
ijmp | 1001010000001001 | 2 | | Z çiftinin gösterdiği yere atlar | jumps to the place that Z holds
eijmp | 1001010000011001 | 2 | | EIND ve Z ile gösterilen yere atlar | jumps to the place that EIND and Z hold
jmp ja | 1001010kkkkk110k | 3 | | {1} yerine atlar | jumps to {1} | long
rcall j12 | 1101kkkkkkkkkkkk | 3 | | {1} fonksiyonunu çağırır | calls the function {1}
icall | 1001010100001001 | 3 | | Z çiftinin gösterdiği fonksiyonu çağırır | calls the function that Z holds
eicall | 1001010100011001 | 4 | | EIND ve Z ile gösterilen fonksiyonu çağırır | calls the function that EIND and Z hold
call ja | 1001010kkkkk111k | 4 | | {1} fonksiyonunu çağırır | calls the function {1} | long
ret | 1001010100001000 | 4 | | fonksiyondan çağrıldığı yere döner | goes back to where the function was called
reti | 1001010100011000 | 4 | I | kesmeden döner ve kesmelere yeniden izin verir | goes back from an interrupt and allows interrupts again
cpse d,r | 000100rdddddrrrr | 1/2/3 | | {1} ile {2} eşitse sonraki komutu atlar | skips the next instruction if {1} equals {2}
cp d,r | 000101rdddddrrrr | 1 | HSVNZC | {1} ile {2} sayısını karşılaştırır | compares {1} with {2}
cpc d,r | 000001rdddddrrrr | 1 | HSVNZC | {1} ile {2} sayısını ödünçle (C) karşılaştırır | compares {1} with {2} and the borrow (C)
cpi dh,K | 0011KKKKddddKKKK | 1 | HSVNZC | {1} ile {2} sayısını karşılaştırır | compares {1} with {2}
sbrc r,b | 1111110rrrrr0bbb | 1/2/3 | | {1} içinde {2}. bit 0 ise sonraki komutu atlar | skips the next instruction if bit {2} of {1} is 0
sbrs r,b | 1111111rrrrr0bbb | 1/2/3 | | {1} içinde {2}. bit 1 ise sonraki komutu atlar | skips the next instruction if bit {2} of {1} is 1
sbic A5,b | 10011001AAAAAbbb | 1/2/3 | | {1} içinde {2}. bit 0 ise sonraki komutu atlar | skips the next instruction if bit {2} of {1} is 0
sbis A5,b | 10011011AAAAAbbb | 1/2/3 | | {1} içinde {2}. bit 1 ise sonraki komutu atlar | skips the next instruction if bit {2} of {1} is 1
breq j7 | 111100kkkkkkk001 | 1/2 | | eşitse (Z = 1) {1} yerine atlar | jumps to {1} if equal (Z = 1) | alias
brne j7 | 111101kkkkkkk001 | 1/2 | | eşit değilse (Z = 0) {1} yerine atlar | jumps to {1} if not equal (Z = 0) | alias
brcs j7 | 111100kkkkkkk000 | 1/2 | | elde varsa (C = 1) {1} yerine atlar | jumps to {1} if there is a carry (C = 1) | alias
brcc j7 | 111101kkkkkkk000 | 1/2 | | elde yoksa (C = 0) {1} yerine atlar | jumps to {1} if there is no carry (C = 0) | alias
brsh j7 | 111101kkkkkkk000 | 1/2 | | büyük ya da eşitse (C = 0) {1} yerine atlar | jumps to {1} if greater or equal (C = 0) | alias
brlo j7 | 111100kkkkkkk000 | 1/2 | | küçükse (C = 1) {1} yerine atlar | jumps to {1} if less (C = 1) | alias
brmi j7 | 111100kkkkkkk010 | 1/2 | | sonuç eksiyse (N = 1) {1} yerine atlar | jumps to {1} if negative (N = 1) | alias
brpl j7 | 111101kkkkkkk010 | 1/2 | | sonuç eksi değilse (N = 0) {1} yerine atlar | jumps to {1} if not negative (N = 0) | alias
brge j7 | 111101kkkkkkk100 | 1/2 | | işaretli sayıda büyük ya da eşitse (S = 0) {1} yerine atlar | jumps to {1} if greater or equal with a sign (S = 0) | alias
brlt j7 | 111100kkkkkkk100 | 1/2 | | işaretli sayıda küçükse (S = 1) {1} yerine atlar | jumps to {1} if less with a sign (S = 1) | alias
brhs j7 | 111100kkkkkkk101 | 1/2 | | H = 1 ise {1} yerine atlar | jumps to {1} if H = 1 | alias
brhc j7 | 111101kkkkkkk101 | 1/2 | | H = 0 ise {1} yerine atlar | jumps to {1} if H = 0 | alias
brts j7 | 111100kkkkkkk110 | 1/2 | | T = 1 ise {1} yerine atlar | jumps to {1} if T = 1 | alias
brtc j7 | 111101kkkkkkk110 | 1/2 | | T = 0 ise {1} yerine atlar | jumps to {1} if T = 0 | alias
brvs j7 | 111100kkkkkkk011 | 1/2 | | sonuç sığmadıysa (V = 1) {1} yerine atlar | jumps to {1} if the result did not fit (V = 1) | alias
brvc j7 | 111101kkkkkkk011 | 1/2 | | sonuç sığdıysa (V = 0) {1} yerine atlar | jumps to {1} if the result did fit (V = 0) | alias
brie j7 | 111100kkkkkkk111 | 1/2 | | kesmeler açıksa {1} yerine atlar | jumps to {1} if interrupts are on | alias
brid j7 | 111101kkkkkkk111 | 1/2 | | kesmeler kapalıysa {1} yerine atlar | jumps to {1} if interrupts are off | alias
brbs s,j7 | 111100kkkkkkksss | 1/2 | | SREG içinde {1}. bit 1 ise {2} yerine atlar | jumps to {2} if bit {1} of SREG is 1
brbc s,j7 | 111101kkkkkkksss | 1/2 | | SREG içinde {1}. bit 0 ise {2} yerine atlar | jumps to {2} if bit {1} of SREG is 0
sbi A5,b | 10011010AAAAAbbb | 2 | | {1} içinde {2}. biti 1 yapar | makes bit {2} of {1} 1
cbi A5,b | 10011000AAAAAbbb | 2 | | {1} içinde {2}. biti 0 yapar | makes bit {2} of {1} 0
lsl d | 000011rdddddrrrr | 1 | HSVNZC | {1} bitlerini bir sola kaydırır (iki katı) | moves the bits of {1} one to the left (twice as much) | alias
lsr d | 1001010ddddd0110 | 1 | SVNZC | {1} bitlerini bir sağa kaydırır (yarısı) | moves the bits of {1} one to the right (half as much)
rol d | 000111rdddddrrrr | 1 | HSVNZC | {1} bitlerini C üzerinden sola döndürür | turns the bits of {1} to the left through C | alias
ror d | 1001010ddddd0111 | 1 | SVNZC | {1} bitlerini C üzerinden sağa döndürür | turns the bits of {1} to the right through C
asr d | 1001010ddddd0101 | 1 | SVNZC | {1} bitlerini sağa kaydırır, işareti korur | moves the bits of {1} to the right and keeps the sign
swap d | 1001010ddddd0010 | 1 | | {1} içindeki iki yarının yerini değiştirir | swaps the two halves of {1}
sec | 1001010000001000 | 1 | C | C = 1 | C = 1 | alias
clc | 1001010010001000 | 1 | C | C = 0 | C = 0 | alias
sen | 1001010000101000 | 1 | N | N = 1 | N = 1 | alias
cln | 1001010010101000 | 1 | N | N = 0 | N = 0 | alias
sez | 1001010000011000 | 1 | Z | Z = 1 | Z = 1 | alias
clz | 1001010010011000 | 1 | Z | Z = 0 | Z = 0 | alias
sei | 1001010001111000 | 1 | I | kesmelere izin verir | allows interrupts | alias
cli | 1001010011111000 | 1 | I | kesmeleri kapatır | switches interrupts off | alias
ses | 1001010001001000 | 1 | S | S = 1 | S = 1 | alias
cls | 1001010011001000 | 1 | S | S = 0 | S = 0 | alias
sev | 1001010000111000 | 1 | V | V = 1 | V = 1 | alias
clv | 1001010010111000 | 1 | V | V = 0 | V = 0 | alias
set | 1001010001101000 | 1 | T | T = 1 | T = 1 | alias
clt | 1001010011101000 | 1 | T | T = 0 | T = 0 | alias
seh | 1001010001011000 | 1 | H | H = 1 | H = 1 | alias
clh | 1001010011011000 | 1 | H | H = 0 | H = 0 | alias
bset s | 100101000sss1000 | 1 | * | SREG içinde {1}. biti 1 yapar | makes bit {1} of SREG 1
bclr s | 100101001sss1000 | 1 | * | SREG içinde {1}. biti 0 yapar | makes bit {1} of SREG 0
bst d,b | 1111101ddddd0bbb | 1 | T | {1} içindeki {2}. biti T içine koyar | puts bit {2} of {1} into T
bld d,b | 1111100ddddd0bbb | 1 | | T bitini {1} içinde {2}. yere koyar | puts T into bit {2} of {1}
mov d,r | 001011rdddddrrrr | 1 | | {1} = {2} | {1} = {2}
movw dw,rw | 00000001ddddrrrr | 1 | | {1} çifti = {2} çifti | pair {1} = pair {2}
ldi dh,K | 1110KKKKddddKKKK | 1 | | {1} = {2} | {1} = {2}
ld d,X | 1001000ddddd1100 | 2 | | {1} = bellekte X ile gösterilen yer | {1} = what X points at
ld d,X+ | 1001000ddddd1101 | 2 | | {1} = X ile gösterilen yer, sonra X bir artar | {1} = what X points at, then X goes up by 1
ld d,-X | 1001000ddddd1110 | 2 | | X bir azalır, sonra {1} = X ile gösterilen yer | X goes down by 1, then {1} = what X points at
ld d,Y | 1000000ddddd1000 | 2 | | {1} = bellekte Y ile gösterilen yer | {1} = what Y points at | alias
ld d,Y+ | 1001000ddddd1001 | 2 | | {1} = Y ile gösterilen yer, sonra Y bir artar | {1} = what Y points at, then Y goes up by 1
ld d,-Y | 1001000ddddd1010 | 2 | | Y bir azalır, sonra {1} = Y ile gösterilen yer | Y goes down by 1, then {1} = what Y points at
ldd d,Y+q | 10q0qq0ddddd1qqq | 2 | | {1} = bellekte {2} ile gösterilen yer | {1} = what {2} points at
ld d,Z | 1000000ddddd0000 | 2 | | {1} = bellekte Z ile gösterilen yer | {1} = what Z points at | alias
ld d,Z+ | 1001000ddddd0001 | 2 | | {1} = Z ile gösterilen yer, sonra Z bir artar | {1} = what Z points at, then Z goes up by 1
ld d,-Z | 1001000ddddd0010 | 2 | | Z bir azalır, sonra {1} = Z ile gösterilen yer | Z goes down by 1, then {1} = what Z points at
ldd d,Z+q | 10q0qq0ddddd0qqq | 2 | | {1} = bellekte {2} ile gösterilen yer | {1} = what {2} points at
lds d,m | 1001000ddddd0000 | 2 | | {1} = bellekteki {2} adresi | {1} = the memory at {2} | long
st X,r | 1001001rrrrr1100 | 2 | | X ile gösterilen yere {2} yazar | writes {2} to where X points
st X+,r | 1001001rrrrr1101 | 2 | | X ile gösterilen yere {2} yazar, sonra X bir artar | writes {2} to where X points, then X goes up by 1
st -X,r | 1001001rrrrr1110 | 2 | | X bir azalır, sonra oraya {2} yazar | X goes down by 1, then {2} is written there
st Y,r | 1000001rrrrr1000 | 2 | | Y ile gösterilen yere {2} yazar | writes {2} to where Y points | alias
st Y+,r | 1001001rrrrr1001 | 2 | | Y ile gösterilen yere {2} yazar, sonra Y bir artar | writes {2} to where Y points, then Y goes up by 1
st -Y,r | 1001001rrrrr1010 | 2 | | Y bir azalır, sonra oraya {2} yazar | Y goes down by 1, then {2} is written there
std Y+q,r | 10q0qq1rrrrr1qqq | 2 | | {1} ile gösterilen yere {2} yazar | writes {2} to where {1} points
st Z,r | 1000001rrrrr0000 | 2 | | Z ile gösterilen yere {2} yazar | writes {2} to where Z points | alias
st Z+,r | 1001001rrrrr0001 | 2 | | Z ile gösterilen yere {2} yazar, sonra Z bir artar | writes {2} to where Z points, then Z goes up by 1
st -Z,r | 1001001rrrrr0010 | 2 | | Z bir azalır, sonra oraya {2} yazar | Z goes down by 1, then {2} is written there
std Z+q,r | 10q0qq1rrrrr0qqq | 2 | | {1} ile gösterilen yere {2} yazar | writes {2} to where {1} points
sts m,r | 1001001rrrrr0000 | 2 | | bellekteki {1} adresine {2} yazar | writes {2} to the memory at {1} | long
lpm | 1001010111001000 | 3 | | R0 = program belleğinde Z ile gösterilen bayt | R0 = the byte of the program memory that Z points at
lpm d,Z | 1001000ddddd0100 | 3 | | {1} = program belleğinde Z ile gösterilen bayt | {1} = the byte of the program memory that Z points at
lpm d,Z+ | 1001000ddddd0101 | 3 | | {1} = program belleğinde Z ile gösterilen bayt, sonra Z bir artar | {1} = the byte of the program memory that Z points at, then Z goes up by 1
elpm | 1001010111011000 | 3 | | R0 = program belleğinde RAMPZ:Z ile gösterilen bayt | R0 = the byte of the program memory that RAMPZ:Z points at
elpm d,Z | 1001000ddddd0110 | 3 | | {1} = program belleğinde RAMPZ:Z ile gösterilen bayt | {1} = the byte of the program memory that RAMPZ:Z points at
elpm d,Z+ | 1001000ddddd0111 | 3 | | {1} = program belleğinde RAMPZ:Z ile gösterilen bayt, sonra Z bir artar | {1} = the byte of the program memory that RAMPZ:Z points at, then Z goes up by 1
spm | 1001010111101000 | - | | program belleğini değiştirir, yalnız açılış bölümünden çalışır | changes the program memory, only from the boot section
in d,A | 10110AAdddddAAAA | 1 | | {1} = {2} yazmacı | {1} = register {2}
out A,r | 10111AArrrrrAAAA | 1 | | {1} yazmacına {2} yazar | writes {2} to the register {1}
push r | 1001001rrrrr1111 | 2 | | {1} yazmacını yığına koyar | puts {1} on the stack
pop d | 1001000ddddd1111 | 2 | | yığının üstündekini {1} içine alır | takes the top of the stack into {1}
nop | 0000000000000000 | 1 | | hiçbir şey yapmaz, bir saat vuruşu bekler | does nothing for one cycle
sleep | 1001010110001000 | 1 | | çipi bir kesme gelene kadar uyutur | lets the chip sleep until an interrupt comes
wdr | 1001010110101000 | 1 | | bekçiyi (watchdog) sakinleştirir | calms the watchdog
break | 1001010110011000 | 1 | | hata ayıklayıcı için durma yeri, çipte bir şey yapmaz | a place to stop for a debugger, the chip does nothing`;

export const INSTRUCTIONS: readonly Instruction[] = TABLE.trim()
  .split('\n')
  .map((line) => {
    const [head, bits, cycles, flags, tr, en, ...more] = line.split('|').map((s) => s.trim()) as [string, string, string, string, string, string, ...string[]];
    const [name, args] = head.split(' ') as [string, string?];
    return { name, args: (args ? args.split(',') : []) as Arg[], bits, long: more.includes('long'), cycles, flags, tr, en, alias: more.includes('alias') };
  });

/** What an instruction does, with the words that stand behind it. */
export function tellInstruction(i: Pick<Instruction, 'name' | 'tr' | 'en'>, args: readonly string[]): { tr: string; en: string } {
  // A bit of PINB is not kept: a 1 turns the same bit of PORTB around.
  const pin = i.name === 'sbi' && /^(?:_SFR_IO_ADDR\()?PIN([A-L])\)?$/.exec(args[0] ?? '')?.[1];
  if (pin) return { tr: put(`PORT${pin} içinde {2}. biti ters çevirir`, args), en: put(`turns bit {2} of PORT${pin} around`, args) };
  return { tr: put(i.tr, args), en: put(i.en, args) };
}
/** A number gets a point in Turkish (5. bit), a name does not (PB5 biti). */
const put = (text: string, args: readonly string[]): string =>
  text.replace(/\{(\d)\}(\.(?= ))?/g, (all, n: string, point = '') => {
    const word = args[Number(n) - 1];
    return word ? `${word}${/^[a-z_]\w+$/i.test(word) ? '' : point}` : all;
  });

/** The letter that the bits of an argument have in the table. */
export const letterOf = (arg: Arg): string => (arg.startsWith('d') ? 'd' : arg.startsWith('r') ? 'r' : arg.startsWith('K') ? 'K' : arg.startsWith('A') ? 'A' : arg.startsWith('j') ? 'k' : arg === 's' ? 's' : arg === 'b' ? 'b' : arg === 'Y+q' || arg === 'Z+q' ? 'q' : '');

/** Puts numbers into the places of a word that have their letter, or takes them out. */
export function fill(bits: string, letter: string, value: number): number {
  const many = [...bits].filter((c) => c === letter).length;
  let word = 0;
  let n = many;
  for (const [i, c] of [...bits].entries()) if (c === letter && (value >> --n) & 1) word |= 1 << (15 - i);
  return word;
}
export const fixed = (bits: string): number => [...bits].reduce((w, c, i) => w | (c === '1' ? 1 << (15 - i) : 0), 0);
export function pick(bits: string, letter: string, word: number): number {
  let value = 0;
  for (const [i, c] of [...bits].entries()) if (c === letter) value = (value << 1) | ((word >> (15 - i)) & 1);
  return value;
}
