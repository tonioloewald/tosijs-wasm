# Kernels

What a kernel may contain, what its numbers mean, and what the module written for it does.

## What it may contain

A kernel is a function over numbers and typed arrays. Its body is JavaScript, but only this much of it:

- `let`, assignment (`+=` and the like too), `if` and `else`, `for`, `return`
- arithmetic and comparisons
- reading and writing an array parameter: `xs[i]`
- `Math.sqrt`, `abs`, `floor`, `ceil`, `trunc`, `min`, `max`
- calls to the other kernels of the same module, in any order
- the `f32x4_*` operations

Anything else doesn't compile, and the message names it. **Not there yet, and you may miss them:**
`while`, `break`, `&&`, `||` and `? :`. Write one `if` inside another. Nothing can call out to JavaScript,
so there is no `Math.sin`. A kernel returns only with `return`: a last line that is a bare `a + b` is
refused.

A kernel can't allocate. The arrays it works on, the one for its results included, are given to it. It
can read and write their elements, and pass one on to another kernel that takes the same kind.

## Parameters

| Type | In the kernel |
| --- | --- |
| `f64`, or `number` | A number, as in JavaScript |
| `f32` | A number in single precision |
| `i32` | A 32-bit integer |
| `Float32Array`, `Float64Array`, `Int8Array`, `Uint8Array`, `Int16Array`, `Uint16Array`, `Int32Array` | The array |

A kernel returns an `f64` or nothing. `Uint32Array`, `Uint8ClampedArray` and `i64` are refused for now,
because they would give wrong numbers.

## What its numbers mean

**`f64` is JavaScript's number**, so the same lines give the same answer in both. `/` always divides:
`7 / 2` is `3.5` even for two integers.

**`i32` is WebAssembly's integer**, which is the point of it (hashes, packed colours, random numbers):

| | in a kernel | in JavaScript |
| --- | --- | --- |
| An argument of `2.5` | `2` | `2.5` |
| An argument of `3e9` | `-1294967296` | `3e9` |
| `2e9 + 2e9` | `-294967296` | `4e9` |
| `-7 % 2` | `-1` | `-1` |
| `1 % 0` | throws | `NaN` |

`%`, `|`, `&`, `^`, `<<`, `>>` and `>>>` need `i32` on both sides.

**`let i = 0` is an `i32`; `let x = 0.0` is an `f64`.** Start a variable at `0.0` if it will hold a
fraction. Putting one in an `i32` drops the fraction, and a value it can't hold (`NaN`, or beyond 32
bits) throws.

## Four at a time

An `f32x4` is four single-precision numbers handled together.

| Operation | |
| --- | --- |
| `f32x4_splat(x)` | four copies of `x` |
| `f32x4_load(xs, offset)`, `f32x4_store(xs, offset, v)` | four elements of a `Float32Array`. **The offset is in bytes:** element `i` is at `i * 4` |
| `f32x4_extract_lane(v, 0)`, `f32x4_replace_lane(v, 0, x)` | one of the four, by a constant number |
| `f32x4_add`, `sub`, `mul`, `div`, `min`, `max`, `neg`, `sqrt` | |
| `f32x4_eq`, `ne`, `lt`, `le`, `gt`, `ge` | a mask: each of the four, true or false |
| `f32x4_select(mask, a, b)` | from `a` where the mask is true, from `b` where it isn't |

A loop that steps by four needs a length that is a multiple of four. Pad the arrays.

## The module

`writeModule(kernels, { memory })` gives a TypeScript file that imports nothing. It exports:

- **each kernel**, as an ordinary function. Its comment says which arrays it writes
- **`space()`**: room for arrays that belong together, which can be given back
- **`buffer(Type, length)`**: an array in the kernels' memory for good
- **`ready`**: a promise. Kernels can usually be called at once, but a browser may refuse to load a
  large module without waiting, so a page should await this first. It rejects where kernels can never
  run: no WebAssembly, less memory than the module asks for, or a page whose security policy allows
  neither `'wasm-unsafe-eval'` nor `'unsafe-eval'`. A call then throws, saying why.

`space` and `buffer` are there when a kernel takes an array.

## Memory

A kernel works in its module's own memory, so an array has to be in there. **You can pass any typed
array, or a plain one.** It is copied in for the call. It is copied back only if the kernel may write it,
which the compiler finds out by itself, so there is nothing to declare.

**If you call often with the same data, put it in a `space`.** It stays there, and calls don't copy it:

```ts
const body = space()

const cells = body.buffer(Float32Array, 1024) // made in there: fill it, and pass it
const table = body.keep(new Float32Array(4096)) // one of yours, copied in once

table[0] = 1
body.changed(table) // you changed it, so say so

body.free() // the room is used again
```

- **A kept array that you change and don't `changed` is still the old one to a kernel.** What a kernel
  writes to it needs no telling.
- After `free`, the arrays made by `buffer` are refused. The room will hold something else, so don't read
  them either. Kept arrays are ordinary ones again.
- A space that is never freed keeps its room.

**Refused, because the answer could be wrong:**

- A part of a buffer (`cells.subarray(4)`). Pass the buffer, and where to start as a number.
- Two different arrays that share memory, when the kernel writes to one. The same array twice is fine.

**`memory` is the module's room in bytes**, 64 MB unless you say, and 2 GB at most. It never grows. When
an array doesn't fit, the call or `buffer` throws a `RangeError` that says how large the largest free
piece is.
