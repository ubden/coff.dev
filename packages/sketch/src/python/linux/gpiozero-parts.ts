import { computer } from '../native.ts';

/**
 * The modules around gpiozero that need no pin: its exceptions, its tones and its tools for values. Names, limits and texts come
 * from https://gpiozero.readthedocs.io, the programs are our own.
 */

const [E, G, C, S, I, P, W] = ['Exception', 'GPIOZeroError', 'CompositeDeviceError', 'SPIError', 'GPIODeviceError', 'PinError', 'GPIOZeroWarning'];
/** Every exception with the classes above it. */
const EXCEPTIONS: [name: string, bases: string][] = [
  [G, E], ['DeviceClosed', G], ['BadEventHandler', `${G}, ValueError`], ['BadWaitTime', `${G}, ValueError`], ['BadQueueLen', `${G}, ValueError`], ['BadPinFactory', `${G}, ImportError`], ['ZombieThread', `${G}, RuntimeError`],
  [C, G], ['CompositeDeviceBadName', `${C}, ValueError`], ['CompositeDeviceBadOrder', `${C}, ValueError`], ['CompositeDeviceBadDevice', `${C}, ValueError`], ['EnergenieSocketMissing', `${C}, ValueError`], ['EnergenieBadSocket', `${C}, ValueError`],
  [S, G], ['SPIBadArgs', `${S}, ValueError`], ['SPIBadChannel', `${S}, ValueError`], ['SPIFixedClockMode', `${S}, AttributeError`], ['SPIInvalidClockMode', `${S}, ValueError`], ['SPIFixedBitOrder', `${S}, AttributeError`], ['SPIFixedSelect', `${S}, AttributeError`], ['SPIFixedWordSize', `${S}, AttributeError`], ['SPIFixedRate', `${S}, AttributeError`], ['SPIInvalidWordSize', `${S}, ValueError`],
  [I, G], ['GPIODeviceClosed', `${I}, DeviceClosed`], ['GPIOPinInUse', I], ['GPIOPinMissing', `${I}, ValueError`], ['InputDeviceError', I], ['OutputDeviceError', I], ['OutputDeviceBadValue', 'OutputDeviceError, ValueError'],
  [P, G], ['PinInvalidFunction', `${P}, ValueError`], ['PinInvalidState', `${P}, ValueError`], ['PinInvalidPull', `${P}, ValueError`], ['PinInvalidEdges', `${P}, ValueError`], ['PinInvalidBounce', `${P}, ValueError`], ['PinSetInput', `${P}, AttributeError`], ['PinFixedPull', `${P}, AttributeError`], ['PinEdgeDetectUnsupported', `${P}, AttributeError`], ['PinUnsupported', `${P}, NotImplementedError`], ['PinSPIUnsupported', `${P}, NotImplementedError`], ['PinPWMError', P], ['PinPWMUnsupported', 'PinPWMError, AttributeError'], ['PinPWMFixedValue', 'PinPWMError, AttributeError'], ['PinUnknownPi', `${P}, RuntimeError`], ['PinMultiplePins', `${P}, RuntimeError`], ['PinNoPins', `${P}, RuntimeError`], ['PinInvalidPin', `${P}, ValueError`],
  [W, 'Warning'], ['DistanceSensorNoEcho', W], ['SPIWarning', W], ['SPISoftwareFallback', 'SPIWarning'], ['PWMWarning', W], ['PWMSoftwareFallback', 'PWMWarning'], ['PinWarning', W], ['PinFactoryFallback', 'PinWarning'], ['NativePinFactoryFallback', 'PinWarning'], ['PinNonPhysical', 'PinWarning'], ['ThresholdOutOfRange', W], ['CallbackSetToNone', W], ['AmbiguousTone', W],
];
computer('gpiozero.exc', {}, EXCEPTIONS.map(([name, bases]) => `class ${name}(${bases}):\n    pass\n`).join(''));
export const NAMES = EXCEPTIONS.map(([name]) => name).join(', ');

computer('gpiozero.tones', {}, `
import warnings
from gpiozero.exc import AmbiguousTone
_NOTES = 'C C# D D# E F F# G G# A A# B'.split()
_STEPS = {'C': 0, 'D': 2, 'E': 4, 'F': 5, 'G': 7, 'A': 9, 'B': 11}
_SIGNS = {'': 0, '#': 1, 'b': -1, '\\u266f': 1, '\\u266d': -1, '\\u266e': 0}
class Tone(float):
    def __new__(cls, value=None, *, frequency=None, midi=None, note=None):
        if value is None:
            if len([1 for v in (frequency, midi, note) if v is not None]) != 1:
                raise TypeError('expected precisely one argument')
            if frequency is not None:
                return cls.from_frequency(frequency)
            return cls.from_midi(midi) if midi is not None else cls.from_note(note)
        if isinstance(value, (int, float)):
            if 0 <= value < 128:
                if value > 0:
                    warnings.warn(AmbiguousTone('Ambiguous tone specification; assuming you want a MIDI note, not a frequency. To suppress this warning, use, e.g. Tone(midi=60), or to obtain a frequency instead use, e.g. Tone(frequency=60)'))
                return cls.from_midi(value)
            return cls.from_frequency(value)
        if isinstance(value, (bytes, str)):
            return cls.from_note(value)
        return cls.from_frequency(value)
    def __str__(self):
        return self.note
    def __repr__(self):
        try:
            return f"<Tone note={self.note!r} midi={self.midi!r} frequency={self.frequency:.2f}Hz>"
        except ValueError:
            return f'<Tone frequency={self.frequency:.2f}Hz>'
    @classmethod
    def from_midi(cls, midi_note):
        midi = int(midi_note)
        if 0 <= midi_note < 128:
            return cls.from_frequency(2 ** ((midi - 69) / 12) * 440)
        raise ValueError(f'invalid MIDI note: {midi!r}')
    @classmethod
    def from_note(cls, note):
        if isinstance(note, bytes):
            note = note.decode('ascii')
        if isinstance(note, str) and len(note) in (2, 3) and note[0] in _STEPS and note[1:-1] in _SIGNS and note[-1].isdigit():
            return cls.from_midi(_STEPS[note[0]] + _SIGNS[note[1:-1]] + (int(note[-1]) + 1) * 12)
        raise ValueError(f'invalid note specification: {note!r}')
    @classmethod
    def from_frequency(cls, freq):
        if 0 < freq <= 20000:
            return super().__new__(cls, freq)
        raise ValueError(f'invalid frequency: {freq:.2f}')
    @property
    def frequency(self):
        return float(self)
    @property
    def midi(self):
        from math import log2
        result = int(round(12 * log2(float(self) / 440) + 69))
        if 0 <= result < 128:
            return result
        raise ValueError(f'{float(self):f} is outside the MIDI note range')
    @property
    def note(self):
        midi = self.midi
        if midi < 21:
            raise ValueError(f'{float(self):f} is outside the notation range')
        return _NOTES[midi % 12] + str(midi // 12 - 1)
    def up(self, n=1):
        return Tone.from_frequency(float(self) * 2 ** (n / 12))
    def down(self, n=1):
        return self.up(-n)
`);

computer('gpiozero.tools', {}, `
from collections import deque
from itertools import cycle
from math import sin, cos, radians
from random import random
from statistics import mean
from time import sleep
def _of(values):
    return getattr(values, 'values', values) if not isinstance(values, (list, tuple, dict)) else values
def _range(low, high, words):
    if low >= high:
        raise ValueError(words)
def negated(values):
    for v in _of(values):
        yield not v
def absoluted(values):
    for v in _of(values):
        yield abs(v)
def inverted(values, input_min=0, input_max=1):
    _range(input_min, input_max, 'input_min must be smaller than input_max')
    for v in _of(values):
        yield input_min + input_max - v
def scaled(values, output_min, output_max, input_min=0, input_max=1):
    _range(input_min, input_max, 'input_min must be smaller than input_max')
    share = (output_max - output_min) / (input_max - input_min)
    for v in _of(values):
        yield (v - input_min) * share + output_min
def clamped(values, output_min=0, output_max=1):
    _range(output_min, output_max, 'output_min must be smaller than output_max')
    for v in _of(values):
        yield min(max(v, output_min), output_max)
def quantized(values, steps, input_min=0, input_max=1):
    if steps < 1:
        raise ValueError('steps must be 1 or larger')
    _range(input_min, input_max, 'input_min must be smaller than input_max')
    width = input_max - input_min
    for v in scaled(values, 0, 1, input_min, input_max):
        yield int(v * steps) / steps * width + input_min
def booleanized(values, min_value, max_value, hysteresis=0):
    _range(min_value, max_value, 'min_value must be smaller than max_value')
    if max_value - min_value - 2 * hysteresis < 0:
        raise ValueError('hysteresis must be small enough that the range is not empty')
    inside = None
    for v in _of(values):
        room = -hysteresis if inside is False else hysteresis if inside else 0
        inside = min_value - room <= v <= max_value + room if inside is not None else min_value <= v <= max_value
        yield inside
def all_values(*values):
    for v in zip(*map(_of, values)):
        yield all(v)
def any_values(*values):
    for v in zip(*map(_of, values)):
        yield any(v)
def averaged(*values):
    for v in zip(*map(_of, values)):
        yield mean(v)
def summed(*values):
    for v in zip(*map(_of, values)):
        yield sum(v)
def multiplied(*values):
    for v in zip(*map(_of, values)):
        out = 1
        for x in v:
            out *= x
        yield out
def queued(values, qsize):
    if qsize < 1:
        raise ValueError('qsize must be 1 or larger')
    box = deque(maxlen=qsize)
    for v in _of(values):
        box.append(v)
        if len(box) == qsize:
            yield box[0]
def smoothed(values, qsize, average=mean):
    if qsize < 1:
        raise ValueError('qsize must be 1 or larger')
    box = deque(maxlen=qsize)
    for v in _of(values):
        box.append(v)
        if len(box) == qsize:
            yield average(box)
def pre_delayed(values, delay):
    if delay < 0:
        raise ValueError('delay must be 0 or larger')
    for v in _of(values):
        sleep(delay)
        yield v
def post_delayed(values, delay):
    if delay < 0:
        raise ValueError('delay must be 0 or larger')
    for v in _of(values):
        yield v
        sleep(delay)
def pre_periodic_filtered(values, block, repeat_after):
    if block < 1:
        raise ValueError('block must be 1 or larger')
    if repeat_after < 0:
        raise ValueError('repeat_after must be 0 or larger')
    it = iter(_of(values))
    while True:
        for _ in range(block):
            next(it, None)
        if repeat_after == 0:
            yield from it
            return
        for _ in range(repeat_after):
            yield next(it)
def post_periodic_filtered(values, repeat_after, block):
    if repeat_after < 1:
        raise ValueError('repeat_after must be 1 or larger')
    if block < 1:
        raise ValueError('block must be 1 or larger')
    for i, v in enumerate(_of(values)):
        if i % (repeat_after + block) < repeat_after:
            yield v
def random_values():
    while True:
        yield random()
def alternating_values(initial_value=False):
    v = initial_value
    while True:
        yield v
        v = not v
def _angles(period):
    return cycle([radians(360 * i / period) for i in range(period)])
def sin_values(period=360):
    for a in _angles(period):
        yield sin(a)
def cos_values(period=360):
    for a in _angles(period):
        yield cos(a)
def ramping_values(period=360):
    step = 2 / period
    v, up = 0, True
    while True:
        yield v
        v += step if up else -step
        if v >= 1 or v <= 0:
            up = not up
            v = min(max(v, 0), 1)
def zip_values(*devices):
    yield from zip(*(d.values for d in devices))
`);

/** Colours for RGBLED.color: what programs with gpiozero use of the library colorzero. */
const COLORS: Record<string, string> = { black: '000000', white: 'ffffff', red: 'ff0000', green: '008000', blue: '0000ff', yellow: 'ffff00', cyan: '00ffff', aqua: '00ffff', magenta: 'ff00ff', fuchsia: 'ff00ff', orange: 'ffa500', purple: '800080', pink: 'ffc0cb', lime: '00ff00', gray: '808080', grey: '808080', silver: 'c0c0c0', maroon: '800000', navy: '000080', teal: '008080', olive: '808000', brown: 'a52a2a', gold: 'ffd700', violet: 'ee82ee', indigo: '4b0082', turquoise: '40e0d0', coral: 'ff7f50', salmon: 'fa8072' };
computer('colorzero', {}, `
from collections import namedtuple
_NAMES = {${Object.entries(COLORS).map(([k, v]) => `'${k}': '${v}'`).join(', ')}}
def _hsv(h, s, v):
    h = h % 1.0 * 6
    i = int(h)
    f = h - i
    p, q, t = v * (1 - s), v * (1 - s * f), v * (1 - s * (1 - f))
    return [(v, t, p), (q, v, p), (p, v, t), (p, q, v), (t, p, v), (v, p, q)][i % 6]
class Color(namedtuple('RGB', ('r', 'g', 'b'))):
    def __new__(cls, *args, **kwargs):
        if kwargs:
            if set(kwargs) >= {'h', 's', 'v'}:
                return cls.from_hsv(kwargs['h'], kwargs['s'], kwargs['v'])
            args = tuple(kwargs.get(k, kwargs.get(l, 0)) for k, l in (('r', 'red'), ('g', 'green'), ('b', 'blue')))
        if len(args) == 1:
            return cls.from_string(args[0]) if isinstance(args[0], str) else cls(*args[0])
        if not args:
            args = 0, 0, 0
        if len(args) != 3:
            raise ValueError(f'Unable to construct a Color from provided arguments')
        whole = all(isinstance(v, int) for v in args) and any(v > 1 for v in args)
        return super().__new__(cls, *(max(0.0, min(1.0, v / 255 if whole else float(v))) for v in args))
    @classmethod
    def from_string(cls, s):
        code = _NAMES.get(s.lower(), s.lstrip('#') if s.startswith('#') else None)
        if code is None or len(code) not in (3, 6):
            raise ValueError(f'invalid color name {s!r}' if not s.startswith('#') else f'Unrecognized color format {s!r}')
        if len(code) == 3:
            code = ''.join(c * 2 for c in code)
        return super().__new__(cls, *(int(code[i:i + 2], 16) / 255 for i in (0, 2, 4)))
    @classmethod
    def from_rgb(cls, r, g, b):
        return super().__new__(cls, float(r), float(g), float(b))
    @classmethod
    def from_rgb_bytes(cls, r, g, b):
        return cls.from_rgb(r / 255, g / 255, b / 255)
    @classmethod
    def from_hsv(cls, h, s, v):
        return cls.from_rgb(*_hsv(h, s, v))
    @property
    def rgb(self):
        return tuple(self)
    @property
    def rgb_bytes(self):
        return tuple(round(v * 255) for v in self)
    @property
    def html(self):
        return '#%02x%02x%02x' % self.rgb_bytes
    @property
    def hsv(self):
        import colorsys
        return colorsys.rgb_to_hsv(*self)
    red = property(lambda self: self.r)
    green = property(lambda self: self.g)
    blue = property(lambda self: self.b)
    def __repr__(self):
        return f'<Color html={self.html!r} rgb=({self.r:g}, {self.g:g}, {self.b:g})>'
    def __str__(self):
        return self.html
`);
computer('colorsys', {}, `
def rgb_to_hsv(r, g, b):
    high, low = max(r, g, b), min(r, g, b)
    if high == low:
        return 0.0, 0.0, high
    d = high - low
    rc, gc, bc = (high - r) / d, (high - g) / d, (high - b) / d
    h = bc - gc if r == high else 2.0 + rc - bc if g == high else 4.0 + gc - rc
    return h / 6.0 % 1.0, d / high, high
def hsv_to_rgb(h, s, v):
    if s == 0.0:
        return v, v, v
    i = int(h * 6.0)
    f = h * 6.0 - i
    p, q, t = v * (1.0 - s), v * (1.0 - s * f), v * (1.0 - s * (1.0 - f))
    return ((v, t, p), (q, v, p), (p, v, t), (p, q, v), (t, p, v), (v, p, q))[i % 6]
`);
