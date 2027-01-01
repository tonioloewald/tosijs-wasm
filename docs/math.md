<!--{"title": "Math functions", "headTitle": "Math functions for kernels: sine, cosine, exp, log and power", "order": 15, "description": "Sine, cosine, exp, log and power for WebAssembly kernels, one or four at a time: how close they are, how fast, and a faster sine for JavaScript."}-->

# Math functions

WebAssembly has a square root, and no sine. These are written as kernels, so yours can import them:

```typescript
import type { f32, i32 } from 'tosijs-wasm/kernel'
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
| `sin(x)`, `cos(x)` | `sin4(v)`, `cos4(v)` | in radians |
| `exp(x)` | `exp4(v)` | e to the power `x` |
| `log(x)` | `log4(v)` | the natural logarithm |
| `pow(x, y)` | `pow4(x, y)` | `x` to the power `y`. WebAssembly has no `**` either |

What they make of 0, `-0`, `Infinity` and `NaN` is what `Math` makes of them.

## How close they are

JavaScript doesn't say how exact `Math.sin` has to be, and engines differ in the last bit. So these don't claim to be
`Math.sin`: they have names of their own, and say how far off they can be.

| | Largest error | |
| --- | --- | --- |
| `sin`, `cos` | 0.8 of the last bit | up to 2 ** 53. `NaN` beyond, where the next double is a third of a turn further |
| `exp`, `log`, `pow` | 0.9 of the last bit | |
| `sin4`, `cos4` | 0.00000013 | up to 102,900. `NaN` beyond. Never more than 1 |
| `exp4`, `log4`, `pow4` | 1.1 of the last bit of a single | |

The best a double can do is half of its last bit. We measured the doubles against 320-bit arithmetic, on millions of numbers
and on those nearest to a quarter turn, where a sine goes wrong first. We tried `sin4`, `cos4`, `exp4` and `log4` on every
single there is, and `pow4` on seven billion pairs.

So **compare with a tolerance**, as you do with any kernel in singles: `Checked<f64, typeof waveJS, 1e-6>`.

## How fast they are

Nanoseconds for each number, in Chrome 159 on an M5 Max, with the arrays in the kernels' memory. Passing ordinary arrays adds
about half a nanosecond for the copies.

| | `Math` | The best JavaScript for singles | Four at a time |
| --- | --- | --- | --- |
| sine | 4.5 | 1.3 | **0.6** |
| cosine | 4.7 | 1.3 | **0.5** |
| exp | 3.3 | 1.6 | **0.6** |
| log | 3.2 | 1.4 | **0.8** |
| power | 9.2 | 3.9 | **3.0** |

**One at a time there is nothing to win.** `exp` is as fast as JavaScript's, `sin`, `cos` and `log` take about a fifth longer, and
`pow` 15 ns instead of 9. They are for a kernel that needs one among other work.

**For a square, write `x * x`, and for a root `Math.sqrt(x)`.** Both are one instruction. For `x` to the power 4, square twice.

## A faster sine in JavaScript

The middle column is worth having without any kernel. Where singles are enough, as for a picture, sound or an animation,
this takes 1.3 ns instead of 4.5, and is as close as `sin4`:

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
