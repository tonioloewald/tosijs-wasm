<!--{"title": "Math functions", "headTitle": "Math functions for kernels: sines, angles, exp, log and power", "order": 15, "description": "Sine, cosine, tangent, angles, exp, log and power for WebAssembly kernels, one or four at a time: how close they are, how fast, and a faster sine, `atan2` and power for JavaScript."}-->

# Math functions

WebAssembly has a square root, and no sine. These are written as kernels, so yours can import them:

```typescript
import type { i32 } from 'tosijs-wasm/kernel'
import { sin4 } from 'tosijs-wasm/math.kernels'

/** The sine of each. `n` is a multiple of 4. */
export function sines(xs: Float32Array, out: Float32Array, n: i32): void {
  for (let i = 0; i < n * 4; i += 16)
    f32x4_store(out, i, sin4(f32x4_load(xs, i)))
}
```

What you use is compiled into your module, which still imports nothing. To call one from JavaScript without writing a kernel,
pass it on: `export { sin } from 'tosijs-wasm/math.kernels'`. What you don't use isn't there.
[See it draw](https://wasm.tosijs.net/interference/).

| One `f64` | Four singles, an `f32x4` | |
| --- | --- | --- |
| `sin(x)`, `cos(x)`, `tan(x)` | `sin4(v)`, `cos4(v)`, `tan4(v)` | in radians |
| `atan2(y, x)` | `atan2x4(y, x)` | the angle of a point, from -π to π. `y` comes first |
| `asin(x)`, `acos(x)`, `atan(x)` | `asin4(v)`, `acos4(v)`, `atan4(v)` | from a sine, a cosine or a tangent to its angle |
| `exp(x)` | `exp4(v)` | e to the power `x` |
| `log(x)` | `log4(v)` | the natural logarithm |
| `pow(x, y)` | `pow4(x, y)` | `x` to the power `y`. WebAssembly has no `**` either |

Some of those with a 4 have **a quick version, which is less close**: `quickSin4`, `quickCos4`, `quickAtan2x4`, `quickExp4`,
`quickLog4` and `quickPow4`.

**For the angle between two directions, don't use `acos`.** Use `atan2`, of the length of their cross product and their dot product. It is right
for small angles too, where `acos` loses half the digits, and the directions needn't be 1 long.

The library is for kernels: app code that imports `tosijs-wasm/math.kernels` itself compiles, and fails when it runs.

What these make of 0, `-0`, `Infinity` and `NaN` is what `Math` makes of them. The quick ones say below where they differ.

## How close they are

JavaScript doesn't say how exact `Math.sin` has to be, and engines differ in the last bit. So these don't claim to be
`Math.sin`: they have names of their own, and say how far off they can be.

| | Largest error | |
| --- | --- | --- |
| `sin`, `cos` | 0.8 of the last bit | up to 2 ** 53. `NaN` beyond, where the next double is a third of a turn further |
| `tan` | 0.9 of the last bit | the same |
| `atan`, `asin`, `acos` | 0.95 of the last bit | `asin` and `acos` are `NaN` past 1 |
| `atan2` | 1.6 of the last bit | |
| `exp`, `log`, `pow` | 0.9 of the last bit | |
| `sin4`, `cos4` | 0.00000013 | up to 102,900. `NaN` beyond. Never more than 1 |
| `tan4` | 0.0000003 of its size | up to 102,900. `NaN` beyond |
| `atan4`, `asin4` | 0.00000015 | and 2.5 of the last bit of a single, for small angles |
| `atan2x4`, `acos4` | 0.00000025 | the same |
| `exp4`, `log4`, `pow4` | 1.1 of the last bit of a single | |

The quick ones are for pictures, sound and animation:

| | Largest error | |
| --- | --- | --- |
| `quickSin4`, `quickCos4` | 0.000002 | up to 102,900. `NaN` beyond. It can be that much past 1, so don't take `Math.sqrt(1 - s * s)` of it. `quickSin4` takes -0 for 0 |
| `quickAtan2x4` | 0.000005 | Two of `Infinity` give `NaN`, and an `x` of `-0` counts as 0 |
| `quickExp4` | 0.0000002 of its size | |
| `quickLog4` | 0.0000004 of its size | |
| `quickPow4` | 0.000003 of its size from 0.001 to 1000, 0.00004 anywhere | `x` from 0 up. **Below 0 it is `NaN`**, for whole powers too |

Those of exp, log and power take a number less than 1.2e-38 for 0, and give 0 for such an answer: a single has fewer digits there.

The best a double can do is half of its last bit. We measured the doubles against 320-bit arithmetic, on millions of numbers
and on those nearest to a quarter turn, where a sine goes wrong first. We tried the functions of four singles on every
single there is, and those of two numbers on half a billion pairs or more.

Those of an `f64` use the methods of FDLIBM, by Sun Microsystems, whose notice has to stay with them. A module that has
one of them carries it at its top, so leave it there.

So **compare with a tolerance**, as you do with any kernel in singles: `Checked<f64, typeof waveJS, 1e-6>`.

## How fast they are

Nanoseconds for each number, in Chrome 159 on an M5 Max, with the arrays in the kernels' memory. Passing ordinary arrays adds
about half a nanosecond for the copies.

| | Math | The best JavaScript for singles | Four at a time | Quick |
| --- | --- | --- | --- | --- |
| sine | 4.2 | 1.3 | 0.5 | **0.3** |
| cosine | 4.5 | 1.4 | 0.5 | **0.4** |
| tangent | 4.7 | 2.0 | **0.8** | – |
| `atan2` | 4.9 | 2.3 | 0.8 | **0.5** |
| arc sine | 4.8 | 1.8 | **0.5** | – |
| arc cosine | 6.9 | 1.8 | **0.6** | – |
| exp | 3.3 | 1.0 | 0.5 | **0.4** |
| log | 3.0 | 1.1 | 0.7 | **0.4** |
| power | 7.1 | 2.2 | 2.1 | **1.1** |

**For many powers, `quickPow4` is the one that is faster.** `pow4` takes as long as the JavaScript below, and does more: it takes any `x`,
and gives every answer a single can hold. For an `x` below 0 it takes 3 ns.

**One at a time there is little to win.** `sin`, `cos` and `exp` are as fast as JavaScript's, `asin` and `acos` a little faster. `log`,
`atan` and `atan2` take about a quarter longer, and `tan` and `pow` two thirds longer. They are for a kernel that needs one among other work.

**For a square, write `x * x`, and for a root `Math.sqrt(x)`.** Both are one instruction. For `x` to the power 4, square twice.

## In JavaScript: faster sines and angles, and tables

These are worth having without any kernel.

**A sine as close as `sin4`**, in 1.3 ns instead of 4.2. Where singles are enough, as for a picture, sound or an animation, this will do:

```typescript
function quickSine(x: number): number {
  const k = Math.floor(x / Math.PI + 0.5)
  const r = x - k * Math.PI
  const z = r * r
  const s = r + r * z * (-0.16666659547506965 + z * (0.008333066164554082 +
    z * (-0.00019809596512528527 + z * 0.000002605765689184881)))
  return s * (1 - (k & 1) * 2)
}
```

It brings `x` to within a quarter turn of 0, where four terms are enough, and turns the sign for every half turn. Most of
what it saves is a branch: the usual method chooses between a sine and a cosine, and a processor guesses that wrong half the
time. Keep `x` below a billion or so. For a cosine, give it `x + Math.PI / 2`.

**The angle of a point**, in 2.3 ns instead of 4.9, and within 0.0000001:

```typescript
function quickAngle(y: number, x: number): number {
  const up = Math.abs(y)
  const along = Math.abs(x)
  // from the diagonal, which is half way between the two
  const q = (up - along) / (up + along)
  const z = q * q
  const r = q + q * z * (-0.33333152736075944 + z * (0.19993772837078602 + z * (-0.14211055336564535 +
    z * (0.10666004783992826 + z * (-0.07552214623273698 + z * (0.04321186505898802 +
    z * (-0.01636793073785565 + z * 0.0029206929395982724)))))))
  const angle = Math.PI / 2 + (1 - 2 * +(x < 0)) * (r - Math.PI / 4)
  return (1 - 2 * +(y < 0)) * angle
}
```

The usual method asks three times which way the point lies: whether `y` is larger than `x`, and whether each is below 0. Written with `if`, this takes
**10 ns**, because for points all around the processor often guesses wrong. Counting from the diagonal makes
the first question go away, and `1 - 2 * +(x < 0)` is 1 or -1 without asking. It is `NaN` for the point 0, 0.

**The arc cosine**, in 1.8 ns instead of 6.9, and within 0.0000001. The arc sine is `Math.PI / 2` less this:

```typescript
function quickArcCosine(x: number): number {
  const a = Math.abs(x)
  const r = Math.sqrt(1 - a) * (1.570796305 + a * (-0.2145988016 + a * (0.0889789874 + a * (-0.0501743046 +
    a * (0.030891881 + a * (-0.0170881256 + a * (0.0066700901 + a * -0.0012624911)))))))
  return Math.PI / 2 - Math.sign(x) * (Math.PI / 2 - r)
}
```

The numbers are from Abramowitz and Stegun's *Handbook of Mathematical Functions*, 4.4.46.

**The tangent**, in 2.0 ns instead of 4.7, and within 0.0000001 of its size up to a million:

```typescript
function quickTangent(x: number): number {
  const k = Math.floor(x * (2 / Math.PI) + 0.5)
  // π / 2 in two parts, because near the end of a quarter turn all that counts is what is left
  const r = x - k * 1.5707963267341256 - k * 6.077100506506192e-11
  const z = r * r
  const t = r + r * z * (0.3333315669639144 + z * (0.1333880359914903 + z * (0.053410927333465176 +
    z * (0.02443141687546069 + z * (0.003117838073760796 + z * 0.009386650389875309)))))
  // after an odd number of quarter turns it is -1 / t
  const odd = k & 1
  return (t * (1 - odd) - odd) / (1 - odd + odd * t)
}
```

**A power from tables**, in 2.2 ns instead of 7.1, and right to a single for powers from -1000 to 1000:

```typescript
const single = new Float32Array(1)
const bits = new Int32Array(single.buffer) // the bits of that single
const inverses = Float64Array.from({ length: 512 }, (_, j) => 1 / (1 + (j + 0.5) / 512))
const logs = Float64Array.from({ length: 512 }, (_, j) => Math.log2(1 + (j + 0.5) / 512))
const parts = Float64Array.from({ length: 256 }, (_, j) => 2 ** (j / 256))
const wholes = Float64Array.from({ length: 2048 }, (_, k) => 2 ** (k - 1023))

function quickPower(x: number, y: number): number {
  // the logarithm: from the exponent, from the table, and what is left
  single[0] = x
  const b = bits[0]
  const j = (b >> 14) & 511
  const r = (1 + (b & 0x7fffff) / 2 ** 23) * inverses[j] - 1
  const log2 = (b >> 23) - 127 + logs[j] + r * (1 - r * (1 / 2 - r / 3)) * Math.LOG2E
  // and 2 to the power of `y` times that, in the same three parts
  const t = y * log2 * 256
  const k = Math.floor(t + 0.5)
  const f = (t - k) * (Math.LN2 / 256)
  const whole = Math.max(0, Math.min(2047, (k >> 8) + 1023))
  return wholes[whole] * parts[k & 255] * (1 + f + (f * f) / 2)
}
```

`x` has to be more than 0, and is taken as a single: 1.2e-38 or more. So for a gamma curve, give 0 for 0 yourself. The first half alone is a faster
`Math.log2`, and the second a faster `2 ** x`.

**A sine from a table** is for when a picture is enough. It takes 0.6 ns with the nearest of 4,096 entries, and is then up to 0.0008 off.
Between two entries, as here, it takes 0.9 and is within 0.0000004:

```typescript
const sines = Float32Array.from({ length: 4097 }, (_, i) => Math.sin((i / 2048) * Math.PI))

function tableSine(x: number): number {
  const at = x * (2048 / Math.PI)
  const k = Math.floor(at)
  const i = k & 4095
  return sines[i] + (at - k) * (sines[i + 1] - sines[i])
}
```

These times are a table's best: all of it is in the processor's nearest memory. In a program that fills that with
something else it gains less, so measure it in place.

**In a kernel, don't use a table.** WebAssembly has no instruction that loads four entries from four places, so a table
of sines takes as long as `quickSin4` and is 500 times further off.
