<!--{"title": "Kernels", "headTitle": "Kernels: the language, its numbers and its memory", "order": 10, "description": "What a WebAssembly kernel may contain, what its numbers mean, how its memory works, and what is refused."}-->

# Kernels

What a kernel may contain, what its numbers mean, and what the module written for it does.

## What it may contain

A kernel is a function over numbers and typed arrays. Its body is JavaScript, but only this much of it:

- `let`, assignment (`+=`, `-=`, `*=`, `/=`, `++` and `--` too)
- `if` and `else`, `? :`, `&&`, `||`, `!`
- `for`, `while`, `do while`, `break`, `continue`, `return`
- arithmetic and comparisons
- reading and writing an array parameter: `xs[i]`
- `Math.sqrt`, `abs`, `floor`, `ceil`, `trunc`, `min`, `max`
- calls to the other kernels of the same module, in any order
- the `f32x4_*` and `f64x2_*` operations

Anything else doesn't compile, and the message names it. **You may miss** `switch`, labels, and `%=` and
the bitwise assignments. Nothing can call out to JavaScript, so there is no `Math.sin` or `Math.pow`. A
kernel returns only with `return`: a last line that is a bare `a + b` is refused.

A kernel can't allocate. The arrays it works on, the one for its results included, are given to it. It
can read and write their elements, and pass one on to another kernel that takes the same kind.

## Parameters

| Type | In the kernel |
| --- | --- |
| `f64`, or `number` | A number, as in JavaScript |
| `f32` | A number in single precision |
| `i32` | A 32-bit integer |
| `Float32Array`, `Float64Array`, `Int8Array`, `Uint8Array`, `Int16Array`, `Uint16Array`, `Int32Array` | The array |

A kernel returns an `f64`, an `f32`, an `i32` or nothing. One that says it returns a number has to, on every
way through. `Uint32Array`, `Uint8ClampedArray` and `i64` are refused for now, because they would give
wrong numbers.

## What its numbers mean

**`f64` is JavaScript's number**, so the same lines give the same answer in both. `/` always divides:
`7 / 2` is `3.5` even for two integers.

**`i32` is WebAssembly's integer**, which is the point of it (hashes, packed colours, random numbers):

| | in a kernel | in JavaScript |
| --- | --- | --- |
| `2e9 + 2e9` | `-294967296` | `4e9` |
| `-7 % 2` | `-1` | `-1` |
| `1 / -n`, where `n` is 0: there is no negative zero | `Infinity` | `-Infinity` |
| `1 % 0` | throws | `NaN` |

`%`, `|`, `&`, `^`, `<<`, `>>` and `>>>` need `i32` on both sides.

**`f32` is single precision**, and an element of a `Float32Array` is one. Arithmetic on `f32`s alone, or
with an `i32`, is done in singles, where JavaScript would do it in doubles. An `f64` on either side makes it
JavaScript's.

**A variable holds what is put in it.** One that starts with a whole number is an `i32` as long as only
whole numbers are put in it, and an `f64` if a fraction may be. So `let s = 0` will do for a sum, and a
counter is still fast. A `let x` with no value is `NaN`.

What counts as whole: an `i32`, `Math.floor`, `ceil` and `trunc`, and `+`, `-`, `*`, `Math.min`, `max` and
`abs` of those. `/` never does. If the value turns out to be `NaN`, or beyond 32 bits, an `i32` can't hold it
and the kernel throws.

**To be sure of a type, say it:** `let n: i32 = 0`, or `f32` or `f64`.

**An `i32` refuses a fraction.** That is a variable or a parameter that says it is one, an index, an offset,
and a kernel that returns one. Drop the fraction with `Math.trunc(x)`: `xs[Math.trunc(n / 2)]`. An argument
from JavaScript that isn't a whole number of 32 bits throws; `n | 0` there makes it one.

Any number can be a condition, as in JavaScript: 0 and `NaN` are false. A comparison gives 1 or 0.

## Four at a time, or two

An `f32x4` is four single-precision numbers handled together, and an `f64x2` is two doubles.

| Operation | |
| --- | --- |
| `f32x4_splat(x)` | four copies of `x` |
| `f32x4_load(xs, offset)`, `f32x4_store(xs, offset, v)` | four elements of a `Float32Array`. **The offset is in bytes:** element `i` is at `i * 4` |
| `f32x4_extract_lane(v, 0)`, `f32x4_replace_lane(v, 0, x)` | one of the four, by a constant number |
| `f32x4_add`, `sub`, `mul`, `div`, `min`, `max` | of two |
| `f32x4_neg`, `abs`, `sqrt`, `floor`, `ceil`, `trunc` | of one |
| `f32x4_eq`, `ne`, `lt`, `le`, `gt`, `ge` | a mask: each of the four, true or false |
| `f32x4_select(mask, a, b)` | from `a` where the mask is true, from `b` where it isn't |
| `f32x4_any_true(mask)` | 1 if any of the four is true, for an `if` |

`f64x2_*` has all of these for two, with a `Float64Array`: there element `i` is at `i * 8`. Each lane gives
what JavaScript gives, to the last bit.

A loop that steps by four needs a length that is a multiple of four. Pad the arrays, or do the last few one
at a time.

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

```typescript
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
