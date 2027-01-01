<!--{"order": 0, "headTitle": "tosijs-wasm: WebAssembly kernels for TypeScript"}-->

# tosijs-wasm

<div align="center" style="margin: 20px">
  <img data-lottie="/tosi-wasm-warp.json" data-lottie-start="262" width="200" height="200" alt="tosijs-wasm logo" src="https://wasm.tosijs.net/favicon.svg">
</div>

Write a small function over typed arrays beside the TypeScript that uses it, and get WebAssembly,
four numbers at a time if you want it. There is no toolchain to install: it brings one small
dependency (acorn), and what it writes imports nothing.

> **The package is new, but the compiler isn't.** It is derived from the inline WebAssembly in
> [tjs-lang](https://www.npmjs.com/package/tjs-lang).
>
> **Versions:** a breaking change normally means a new minor version, and small features and fixes are patches. Now and then a
> patch breaks towards correctness, when what it changes was already wrong. The
> [changelog](https://wasm.tosijs.net/CHANGELOG/) marks every breaking change as BREAKING and says what to do. If you can't
> take one in a patch, pin an exact version.

**Start here:** [two kernels to edit and run](https://wasm.tosijs.net/getting-started/) in the page, each beside its
JavaScript.

**See it work hard:** [a starfield](https://wasm.tosijs.net/starfield/) of half a million stars,
[colliding galaxies](https://wasm.tosijs.net/galaxies/), [vector search](https://wasm.tosijs.net/vector-search/) and
[a sea anemone](https://wasm.tosijs.net/anemone/) with up to a quarter of a million joints. They compile their kernels in the page, and you can edit them.

## What it is for

A loop that stays slow however well the JavaScript is written, and runs over numbers. For example,
[tosijs-3d](https://github.com/tonioloewald/tosijs-3d) needs the nearest point on a body. For 12,000
points in one call (headless Chrome, on an M-series Mac, December 2026):

| Optimization strategy | Time |
| --- | --- |
| none | 385 ms |
| better JavaScript | 12 ms |
| a kernel | 5.3 ms |

Better JavaScript saved 373 of the 385 ms, so try that first. [How each got there](https://wasm.tosijs.net/worked-examples/#nearest-point-on-a-body-both).

## How to use it

```sh
npm install --save-dev tosijs-wasm
```

**1. Write the kernels in a file of their own**, `vectors.kernels.ts`. It is TypeScript, so your editor and
`tsc` check it:

```typescript
import type { f64, i32 } from 'tosijs-wasm/kernel'

/** The dot product. `n` is a multiple of four. */
export function dot(a: Float32Array, b: Float32Array, n: i32): f64 {
  let sum = f32x4_splat(0)
  for (let i = 0; i < n; i += 4) {
    sum = f32x4_add(sum, f32x4_mul(f32x4_load(a, i * 4), f32x4_load(b, i * 4)))
  }
  return f32x4_extract_lane(sum, 0) + f32x4_extract_lane(sum, 1)
    + f32x4_extract_lane(sum, 2) + f32x4_extract_lane(sum, 3)
}
```

**2. Run `bunx tosijs-wasm`** (or `npx`). It writes `vectors.wasm.ts` beside it. Commit both: the second
imports nothing, and `tsc` and bundlers treat it as any other file.

**3. Import what it wrote:**

```typescript
import { dot, space } from './vectors.wasm'

const body = space()
const a = body.keep(new Float32Array(1024)) // copied in once, for every call
dot(a, new Float32Array(1024), 1024) // any other array is copied in for the call
body.free() // gives the room back
```

**Or have it run by itself:** put it in front of your dev server in `package.json`, whichever that is, and a module is
written again whenever you save its kernels.

```json
"dev": "tosijs-wasm --watch -- vite"
```

In CI, `tosijs-wasm --check` fails if a module is out of date, as it can be after an upgrade of tosijs-wasm.

**4. Say what it must agree with.** A kernel that returns `Checked<f64, typeof dotPlain, 0.001>` names its
JavaScript and how close it has to be, and `checkKernels` compares the two in a test
([how](https://wasm.tosijs.net/kernels/#checked-against-javascript)).

**There is a library to import from**, in a kernel: [sines, angles, exp, log and power](https://wasm.tosijs.net/math/), and
[linear algebra](https://wasm.tosijs.net/linear-algebra/), from dot products to matrices and rotations. To call one from JavaScript
without writing a kernel, a file with this line is enough:

```typescript
export { multiply } from 'tosijs-wasm/linalg.kernels'
```

[Worked examples](https://wasm.tosijs.net/worked-examples/) follows four functions from where they started to where they
finished, and [Making it faster](https://wasm.tosijs.net/making-it-faster/) is how we go about it.
[Testing it on agents](https://wasm.tosijs.net/testing-with-agents/) is how we find out whether it is easy to write.

[The kernels page](https://wasm.tosijs.net/kernels/) says what a kernel may contain, what its numbers mean, and what the
limits are. Keeping data in the kernels' memory can matter more than the kernel: its Memory section says how.

## Licence

Code: Apache-2.0. The methods of the library's `sin`, `cos`, `exp`, `log` and `pow` are from FDLIBM, by Sun Microsystems: a module with
one of them carries its notice. Documentation: CC0 ([LICENSE-CONTENT](https://github.com/tonioloewald/tosijs-wasm/blob/main/LICENSE-CONTENT)).
