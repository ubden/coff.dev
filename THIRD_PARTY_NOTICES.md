# Work of others in this repository

Everything else here is our own work under the licenses named in the [README](README.md).

## The classic font of Adafruit GFX

[`packages/sketch/src/libraries/font.ts`](packages/sketch/src/libraries/font.ts) holds the dots of the letters that nearly every hobby display uses. They come from `glcdfont.c` of the [Adafruit GFX library](https://github.com/adafruit/Adafruit-GFX-Library).

```
Software License Agreement (BSD License)

Copyright (c) 2012 Adafruit Industries. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are met:

- Redistributions of source code must retain the above copyright notice,
  this list of conditions and the following disclaimer.
- Redistributions in binary form must reproduce the above copyright notice,
  this list of conditions and the following disclaimer in the documentation
  and/or other materials provided with the distribution.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"
AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE
ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE
LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE
POSSIBILITY OF SUCH DAMAGE.
```

## The letters and pictures of the micro:bit

[`packages/sketch/src/python/microbit/letters.ts`](packages/sketch/src/python/microbit/letters.ts) and [`pictures.ts`](packages/sketch/src/python/microbit/pictures.ts) in the same folder say which of the 5 x 5 lights are on for each letter and for each picture that `Image` brings along. So that the lights here show what the real board shows, they are the same dots as in the font of [codal-core](https://github.com/lancaster-university/codal-core) and in the pictures of [MicroPython for the micro:bit](https://github.com/microbit-foundation/micropython-microbit-v2). Both are under the MIT license:

```
Copyright (c) 2017 Lancaster University.
Copyright (c) 2015-2020 Damien P. George

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the "Software"),
to deal in the Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, sublicense,
and/or sell copies of the Software, and to permit persons to whom the
Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
```

## The fixed fonts of the X Window System

[`packages/sketch/src/libraries/r4-letters.ts`](packages/sketch/src/libraries/r4-letters.ts) holds the dots of two small fonts, 4x6 and 5x7. They come from `4x6.bdf` and `5x7.bdf` of the package [misc-misc of X.Org](https://gitlab.freedesktop.org/xorg/font/misc-misc), which says "Public domain font. Share and enjoy." The library ArduinoGraphics uses the same letters.
