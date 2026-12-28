<!--{"order": 0, "headTitle": "tosijs-wasm: WebAssembly kernels for TypeScript"}-->

# tosijs-wasm

Write a small function over typed arrays beside the TypeScript that uses it, and get WebAssembly,
four numbers at a time if you want it. There is no toolchain to install: it brings one small
dependency (acorn), and what it writes imports nothing.

> **Not released yet.** The compiler works and is tested; it comes from
> [tjs-lang](https://www.npmjs.com/package/tjs-lang). The part you would use, writing a kernel in a
> `.ts` file and running one command, is not built.

**See it run:** [a starfield](https://wasm.tosijs.net/starfield/) of half a million stars, and
[vector search](https://wasm.tosijs.net/vector-search/). Both compile their kernels in the page, and you can
edit them.

## What it is for

A loop that stays slow however well the JavaScript is written, and runs over numbers. For example,
[tosijs-3d](https://github.com/tonioloewald/tosijs-3d) looks for the nearest point on a body, 12,000
points at a time (Chrome, on a Mac):

| | time |
| --- | --- |
| better JavaScript | 19 ms |
| a kernel | 3.1 ms |

Better JavaScript took the same search from 109 ms to 19, so try that first.

## What works today

`writeModule` takes kernels and gives back the text of a TypeScript module. Commit it, import it, and
let `tsc` or a bundler do what it does with any other file.

```typescript
import { writeModule } from 'tosijs-wasm'

const text = writeModule([
  {
    id: 'dot',
    name: 'dot',
    params: ['a: Float32Array', 'b: Float32Array', 'n: i32'],
    returnType: 'f64',
    body: `
      let sum = f32x4_splat(0.0)
      for (let i = 0; i < n; i += 4) {
        sum = f32x4_add(sum, f32x4_mul(f32x4_load(a, i * 4), f32x4_load(b, i * 4)))
      }
      return f32x4_extract_lane(sum, 0) + f32x4_extract_lane(sum, 1)
           + f32x4_extract_lane(sum, 2) + f32x4_extract_lane(sum, 3)`,
  },
])
```

The module has one export for each kernel, and `space`, `buffer` and `ready`:

```typescript
import { dot, space } from './vectors.wasm'

const body = space()
const a = body.keep(new Float32Array(1024)) // copied in once, for every call
dot(a, new Float32Array(1024), 1024) // any other array is copied in for the call
body.free() // gives the room back
```

[docs/kernels.md](docs/kernels.md) says what a kernel may contain, what its numbers mean, and what the
limits are. Keeping data in the kernels' memory can matter more than the kernel: its Memory section says how.

## Licence

Code: Apache-2.0. Documentation: CC0 ([LICENSE-CONTENT](LICENSE-CONTENT)).
