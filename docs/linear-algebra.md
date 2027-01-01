<!--{"title": "Linear algebra", "headTitle": "Linear algebra for WebAssembly kernels and JavaScript: dot products, matrices, quaternions, best matches", "order": 16, "description": "Dot products, matrix products, best matches, 4 by 4 matrices and quaternions in WebAssembly with SIMD: how to call them from JavaScript or from a kernel, and how fast each is beside the best JavaScript."}-->

# Linear algebra

Vectors of any length, matrices, and the 4 by 4 matrices and quaternions of 3D, all in singles.

**From JavaScript**, pass on what you want. This one line is a whole file of kernels:

```typescript
// linalg.kernels.ts
export { multiply, normalizeRows, topMatches } from 'tosijs-wasm/linalg.kernels'
```

`tosijs-wasm` writes `linalg.wasm.ts` beside it, with those three in it and nothing else, and it imports nothing:

```typescript
import { buffer, normalizeRows, topMatches } from './linalg.wasm'

const table = buffer(Float32Array, rows * width) // stays in the kernels' memory
table.set(embeddings)
normalizeRows(table, 0, rows, width)

const which = new Int32Array(10)
const scores = new Float32Array(10)
topMatches(table, 0, rows, width, query, 0, 10, which, scores) // the ten rows most like the query
```

The library is for kernels: app code that imports `tosijs-wasm/linalg.kernels` itself compiles, and fails when it runs.

**From a kernel**, import them. Where there is a lot to do for each thing, this is the way, since a call from JavaScript costs
some fifty nanoseconds and a call from a kernel one or none:

```typescript
// bones.kernels.ts
import type { i32 } from 'tosijs-wasm/kernel'
import { load3, mat4Compose, mat4Multiply } from 'tosijs-wasm/linalg.kernels'

/** Where each bone is in the world. A bone comes after its parent, and the parent of the first is itself. */
export function pose(
  moves: Float32Array, turns: Float32Array, sizes: Float32Array,
  parents: Int32Array, world: Float32Array, n: i32
): void {
  for (let i = 0; i < n; i++) {
    mat4Compose(load3(moves, i * 3), f32x4_load(turns, i * 16), load3(sizes, i * 3), world, i * 16)
    if (i > 0) mat4Multiply(world, parents[i] * 16, world, i * 16, world, i * 16)
  }
}
```

[See it at work](https://wasm.tosijs.net/anemone/): up to a quarter of a million joints, each hung on the one before it.

## What there is

After an array comes **where to start in it, counted in elements**: `dot(table, row * width, query, 0, width)`. Nobody has to
cut out a part of an array, and of one that stays in the kernels' memory you can't pass a part.

| Vectors of any length | |
| --- | --- |
| `dot(a, i, b, j, n)` | the dot product. Of a vector with itself it is the length, squared |
| `distanceSquared(a, i, b, j, n)` | how far apart they are, squared |
| `addScaled(a, i, by, out, o, n)` | adds `a` times `by` to `out` |
| `normalizeRows(table, i, rows, width)` | makes each row 1 long |
| `topMatches(table, i, rows, width, query, j, count, which, scores)` | the rows with the largest dot products, the largest first. Gives how many it found, and fills `which` and `scores` from their start. If the rows and the query are 1 long, that is the cosine |
| `multiply(a, i, b, j, out, o, rows, n, columns)` | a matrix of `rows` by `n`, times one of `n` by `columns`. Each is row after row. With 1 column it is a matrix times a vector. **`out` can't be `a` or `b`**: it would be overwritten while it is read |

| 4 by 4 matrices | |
| --- | --- |
| `mat4Multiply(a, i, b, j, out, o)` | `a` times `b`: first `b`, then `a`. `out` can be either |
| `mat4Points(m, i, points, j, out, o, n)` | moves points, which are x, y, z after each other. `out` can be `points`. **Not for a perspective**: it takes the last row for 0, 0, 0, 1 |
| `mat4Invert(a, i, out, o)` | the inverse. Gives the determinant, or 0 where there is no inverse, and then **it writes nothing** |
| `mat4Compose(position, rotation, size, out, o)` * | the matrix that sizes, then turns, then moves. The rotation has to be 1 long |
| `mat4Transform(m, i, v)` * | a matrix times one vector of four |

| Three or four numbers in an `f32x4` | |
| --- | --- |
| `load3(xs, i)`, `store3(xs, i, v)` * | x, y and z from an array, and back, with nothing after them touched |
| `sum4(v)`, `dot3(a, b)`, `cross(a, b)` * | |
| `quatMultiply(a, b)`, `quatRotate(q, v)` * | rotations as x, y, z, w. `quatMultiply` is first `b`, then `a`. For `quatRotate` the rotation has to be 1 long |
| `quatSlerp(a, b, t)` * | from one rotation to another, the short way round. Both have to be 1 long, and a `t` outside 0 to 1 is taken for the nearer of them |
| `quatSlerps(a, i, b, j, t, out, o, n)` | the same for arrays of them, and over three times as fast |

**Sizes and starts aren't checked**, since a check in every step would cost more than the step. Past the end of an array these read and
overwrite what comes after it in the kernels' memory, without an error. They can't reach anything outside that memory.

Those with a * take or give an `f32x4`, which JavaScript has no value for, so only a kernel can call them.

**A 4 by 4 matrix is column after column**, as in WebGL, WebGPU and three.js: numbers 12, 13 and 14 say how far it moves
things. Babylon.js has the same numbers, and writes a product the other way round: its `a.multiply(b)` is
`mat4Multiply(b, …, a, …)`.

**What isn't here is as quick in JavaScript**: a perspective, or the matrix of a camera, is made once a frame.

## How fast they are

Nanoseconds, in Chrome 159 on an M5 Max. _Kept_ has the arrays in the kernels' memory, from `buffer` or
`space`, and _copied_ passes ordinary ones.

| | The best JavaScript | Kept | Copied |
| --- | --- | --- | --- |
| `dot` of 384 numbers | 205 | **26** | – |
| `topMatches`, for each row of 384 | 200 | **25** | 50 |
| `normalizeRows`, for each row of 384 | 281 | **57** | 119 |
| `addScaled`, for each number | 0.85 | **0.10** | 0.46 |
| `multiply`, two of 256 by 256 | 4,300,000 | **740,000** | 800,000 |
| `multiply`, 4,096 by 64 times 64 by 4 | 300,000 | **70,000** | – |
| `mat4Multiply` | 15.6 | **2.6** | 9.8 |
| `mat4Points`, for each point | 1.7 | **0.6** | 2.2 |
| `mat4Invert` | 11.8 | **8.4** | 17.7 |
| `mat4Compose` | 6.1 | **3.3** | 7.5 |
| `quatSlerps`, for each | 9.3 | **2.3** | 3.8 |
| `quatSlerp` | 9.3 | **8.0** | 9.5 |
| `quatMultiply` | 2.9 | **1.7** | 4.2 |
| `quatRotate` | 3.0 | **2.7** | 4.3 |

- **Keep the arrays in the kernels' memory.** Copied, half of these lose to JavaScript. Only `multiply`, which has a lot to do
  for each number, hardly notices.
- **Each is measured in a loop inside a kernel.** One `dot` or `mat4Multiply` called from JavaScript spends its time on the call.
- **The last three gain little by themselves.** They are here for kernels that need one among other work.
- **Four at a time beats one at a time in four lanes.** `quatSlerps` takes four rotations and does the same step for all of them.
  `quatSlerp` has one, and its lanes wait for each other.

## How close they are

They calculate in singles, where JavaScript calculates in doubles and then stores a single, so the last digits differ:

- `dot`, `multiply` and `distanceSquared` add up in singles, so the error grows with the length. Of what the products add up
  to without their signs, `dot` is off by up to 0.00000012 for 384 numbers, 0.0000007 for 65,536 and 0.000003 for a million.
  `multiply` by up to 0.000001 for 256 by 256. `distanceSquared` is off by up to 0.0000002 of itself for 384 numbers, and 0.00001 for
  a million.
- Matrices and quaternions by up to 0.0000004 of the largest number in the answer. For `mat4Invert` that is so for
  matrices that place something, even 10,000 away. One that is nearly without an inverse loses more, as it does
  in doubles: look at the determinant.

So **compare with a tolerance**, as with any kernel in singles.

## A faster slerp in JavaScript

The usual one calls `Math.acos` and then `Math.sin` three times, and takes 28 ns. The angle is never more than a quarter turn,
so short polynomials do for both, and this takes 9 to 11, as close as singles go:

```typescript
/** From rotation `a` to `b`, both 1 long, for a `t` from 0 to 1. */
function slerp(a: Float32Array, b: Float32Array, t: number, out: Float32Array): void {
  const cosine = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
  const z = Math.max(0.5 - Math.abs(cosine) * 0.5, 0)
  // twice the arcsine of the root of z
  const angle = 2 * Math.sqrt(z) * (1 + z * (0.16666621028277062 + z * (0.07502788575950628 +
    z * (0.044063670487649316 + z * (0.03613849620513562 + z * (-0.008699059161545298 +
    z * (0.1118658472213536 + z * (-0.14187557858258407 + z * 0.12707468450600662))))))))
  const whole = sineOver(angle, 1)
  const p = sineOver(angle, 1 - t) / whole
  const q = (cosine < 0 ? -1 : 1) * sineOver(angle, t) / whole
  for (let k = 0; k < 4; k++) out[k] = a[k] * p + b[k] * q
}

/** sin(share * angle) / angle, which at an angle of 0 is the share. */
function sineOver(angle: number, share: number): number {
  const r = angle * share
  const z = r * r
  return share * (1 + z * (-0.16666659547506965 + z * (0.008333066164554082 +
    z * (-0.00019809596512528527 + z * 0.000002605765689184881))))
}
```
