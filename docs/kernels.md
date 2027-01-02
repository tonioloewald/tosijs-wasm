<!--{"title": "Kernels", "headTitle": "Kernels: the language, its numbers and its memory", "order": 10, "description": "What a WebAssembly kernel may contain, what its numbers mean, how its memory works, and what is refused."}-->

# Kernels

How to write one, what it may contain, what its numbers mean, and what the module written for it does.

## A file of kernels

Kernels live in a file whose name ends in `.kernels.ts`. `tosijs-wasm` writes a module beside it, and that is
what you import: `nearest.kernels.ts` gives `nearest.wasm.ts`.

```typescript
import type { f64, i32 } from 'tosijs-wasm/kernel'

export const WIDTH = 4 // the module exports it too

/** The length of row `row`. */
export function length(rows: Float32Array, row: i32): f64 {
  let sum = 0
  for (let i = 0; i < WIDTH; i++) sum += square(rows[row * WIDTH + i])
  return Math.sqrt(sum)
}

function square(x: f64): f64 {
  return x * x
}
```

- **Every function is a kernel.** One without `export` can only be called by the others. An exported name can't be
  `ready`, `space` or `buffer`, which every module has, and nothing exported starts with a `$`. No kernel's name starts
  with `f32x4_`, `f64x2_`, `i32x4_` or `v128_`, which are for operations.
- **It says all its types**: each parameter's, and what it returns, `void` included.
- **`const` at the top is a number** with a name: numbers, arithmetic, the constants above it, and `Math.PI`
  and its like. It means what the number would mean written out, so `4` is an `i32` and `4.0` an `f64`. Say
  `const X: f32 = 0.1` to choose.
- **`import type { … } from 'tosijs-wasm/kernel'`** brings the types and the `f32x4_*` operations, for your
  editor and `tsc`. It leaves nothing behind when the program runs.
- **`import { … }` brings kernels and constants from other files of kernels**, and nothing else. See below.
- **`xs[i]!` is fine**, if your `tsc` asks for it.
- **`const MEMORY = 1024 * 1024`** is the module's room in bytes. See Memory below.
- **`const WARN_GZIPPED = 16 * 1024`** and **`MAX_GZIPPED`** are how large the module may get. See
  [How large it is](#how-large-it-is) below.

Anything else is refused, with its line.

**How to write the import** is up to your project, as for any file: `./nearest.wasm` for a bundler,
`./nearest.wasm.js` with `moduleResolution: nodenext`, and `./nearest.wasm.ts` if Node or Bun runs the
TypeScript itself. `tsc` has to know `WebAssembly`: have `dom` in its `lib`, or `@types/node`.

**In your program, import from `.wasm`, not from `.kernels`.** The source is a real function to your editor, but it fails when
run if it uses the `f32x4_*` operations, and is only JavaScript if it doesn't.

## Kernels from other files

A kernel can use the kernels of another file. This is how to share the small ones:

```typescript
// vectors.kernels.ts
import type { f32, i32 } from 'tosijs-wasm/kernel'

/** All four, added up. */
export function sum(v: f32x4): f32 {
  return (
    f32x4_extract_lane(v, 0) + f32x4_extract_lane(v, 1) +
    f32x4_extract_lane(v, 2) + f32x4_extract_lane(v, 3)
  )
}

/** How far a row is from a point, squared. `width` is a multiple of 4. */
export function apart(
  rows: Float32Array,
  row: i32,
  point: Float32Array,
  width: i32
): f32 {
  const start = row * width
  let all = f32x4_splat(0)
  for (let i = 0; i < width; i += 4) {
    const a = f32x4_load(rows, (start + i) * 4)
    const d = f32x4_sub(a, f32x4_load(point, i * 4))
    all = f32x4_add(all, f32x4_mul(d, d))
  }
  return sum(all)
}
```

```typescript
// search.kernels.ts
import type { f32, i32 } from 'tosijs-wasm/kernel'
import { apart } from './vectors.kernels'

/** The row nearest to a point. */
export function nearestRow(
  rows: Float32Array,
  count: i32,
  point: Float32Array,
  width: i32
): i32 {
  let nearest = 0
  let least: f32 = Infinity
  for (let row = 0; row < count; row++) {
    const far = apart(rows, row, point, width)
    if (far < least) {
      least = far
      nearest = row
    }
  }
  return nearest
}
```

- **What it uses is compiled into its own module**, and what that uses, and nothing more. `search.wasm.ts` still imports
  nothing and has one memory. It exports only what `search.kernels.ts` exports.
- **Write the path as your project does**: `./vectors.kernels`, or with `.js` or `.ts` after it. `as` gives a kernel
  another name. Files can't import each other in a circle.
- **A small kernel costs nothing to call**: it is written in place of the call, until that has added about 256 KB to the module. One with a loop, or of more than some 500
  bytes, is called, which takes about a nanosecond. From JavaScript a call takes about fifty, so put the loop in the kernel.
- **An exported kernel can take and return vectors, for other kernels.** JavaScript has no value for a vector, so the
  module leaves that kernel out, and says so at its top. A file with only such kernels gets no module.
- **`MEMORY`, `WARN_GZIPPED` and `MAX_GZIPPED` are not shared**: a module's room and size are what its own file says.
- **To call another file's kernels from JavaScript**, pass them on. A file with this one line gives a module with it:
  `export { apart as distance } from './vectors.kernels'`. Its own kernels can call it too once it imports it as well.
- **A licence goes with its kernel.** What follows `@license` in the comment above a kernel is put at the top of every module it is in.
- Run `tosijs-wasm` again when a file you import changes. `--check` finds a module that is behind, and `--watch`
  sees to it by itself.

**From a package**, it is `import { apart } from 'some-vectors/vectors.kernels'`. The package ships its `.kernels.ts`, and
gives `tsc` only the types, so that its source isn't judged by your settings:

```json
"exports": {
  "./vectors": "./dist/vectors.wasm.js",
  "./vectors.kernels": {
    "types": "./dist/vectors.kernels.d.ts",
    "default": "./src/vectors.kernels.ts"
  }
}
```

The first is for JavaScript, and the second for kernels, which needs its `default`. The module you write names the packages
whose kernels are in it. Run `tosijs-wasm` again after you update one. `tsc` writes both files in `dist` if `declaration` is on.

## The command

`tosijs-wasm [--check | --watch] [file or folder …] [-- command]`

With no file or folder, it looks through the folder it is run in, but not in `node_modules` or those that start
with a dot. It writes a module only when it changed, and never over a file it didn't write. A mistake is
reported as `file:line`, and it exits with 1.

`--watch` goes on, and writes a module again whenever its kernels change, or a file they import. Give it your dev server and it runs that
too, and ends with it, so there is nothing to remember. In `package.json`, with your own command after the `--`:

```json
"dev": "tosijs-wasm --watch -- vite"
```

A mistake in a kernel is reported there, and the module stays as it was until you put it right.

**Run it again after you upgrade tosijs-wasm.** A module you committed has the old compiler's work in it, and
keeps it until then.

`--check` writes nothing and fails if a module is missing or old, also after an upgrade. It is for CI. If you use a formatter, have it
leave `*.wasm.ts` alone, or `--check` will find the modules changed.

## Checked against JavaScript

A fast kernel is often another method than the JavaScript it stands for, or works in singles, so nothing says
by itself that the two agree. A kernel can name that JavaScript, and how far from it an answer may be:

```typescript
import type { Checked, f64, i32 } from 'tosijs-wasm/kernel'
import type { farthestPlain } from './farthest-plain'

/** How far the farthest of n points is from 0, squared. `n` is a multiple of four. */
export function farthest(
  x: Float32Array,
  y: Float32Array,
  n: i32
): Checked<f64, typeof farthestPlain, 0.0001> {
  let most = f32x4_splat(0)
  for (let i = 0; i < n; i += 4) {
    const a = f32x4_load(x, i * 4)
    const b = f32x4_load(y, i * 4)
    most = f32x4_max(most, f32x4_add(f32x4_mul(a, a), f32x4_mul(b, b)))
  }
  return Math.max(
    f32x4_extract_lane(most, 0), f32x4_extract_lane(most, 1),
    f32x4_extract_lane(most, 2), f32x4_extract_lane(most, 3)
  )
}
```

`farthest-plain.ts` takes the same arguments:

```typescript
export function farthestPlain(x: Float32Array, y: Float32Array, n: number): number {
  let most = 0
  for (let i = 0; i < n; i++) most = Math.max(most, x[i]! ** 2 + y[i]! ** 2)
  return most
}
```

`Checked` is only a type, and changes nothing in the module. **The checking is done by a test**, with any test
runner. You give the calls to try, as real as you can:

```typescript
import { test } from 'node:test'
import { checkKernels } from 'tosijs-wasm/check'
import * as kernels from './farthest.wasm'
import { farthestPlain } from './farthest-plain'

test('the kernels agree with their JavaScript', () => {
  const some = () => Float32Array.from({ length: 1024 }, () => Math.random() * 2 - 1)
  checkKernels({
    file: new URL('./farthest.kernels.ts', import.meta.url),
    kernels,
    javascript: { farthestPlain },
    calls: { farthest: [[some(), some(), 1024], [some(), some(), 4]] },
    compare: { farthest: (_, squared) => [Math.sqrt(squared)] },
  })
})
```

- **It compares what is returned, and every element of every array.** Each side gets its own copies. `NaN`
  agrees only with `NaN`.
- **`compare` is for numbers that can't be compared as they are.** It gets the arguments after the call, and
  the result, and gives the numbers to compare. Here the tolerance is then a distance, not a squared one. If
  two answers are equally right, such as two triangles equally near, compare how near they are.
- **It throws at the first call that is too far off**, with the worst number in it. Otherwise it returns the
  largest difference for each kernel, so you can see how much room is left.
- **What is missing fails too**: a `Checked` kernel with no calls, or a module that is older than its kernels.

## What it may contain

A kernel is a function over numbers and typed arrays. Its body is JavaScript, but only this part of it:

- `let` and `const`, assignment (`+=`, `^=`, `>>>=` and the like, `++` and `--` too)
- `if` and `else`, `? :`, `&&`, `||`, `!`
- `for`, `while`, `do while`, `break`, `continue`, `return`
- arithmetic and comparisons, `Infinity` and `NaN`
- reading and writing an array parameter: `xs[i]`
- `Math.sqrt`, `abs`, `floor`, `ceil`, `trunc`, `min`, `max`
- `Math.clz32`, of a whole number
- calls to the other kernels of its file, in any order, and to those it imports
- the `f32x4_*`, `f64x2_*` and `i32x4_*` operations

Anything else doesn't compile, and the message names it. **You may miss** `var`, `switch`,
labels and `**`. Nothing can call out to JavaScript, so there is no `Math.sin` or `Math.pow`:
[the library has them](https://wasm.tosijs.net/math/), to import. A
kernel returns only with `return`: a last line that is a bare `a + b` is refused.

A kernel can't allocate. The arrays it works on, the one for its results included, are given to it. It
can read and write their elements, and pass one on to another kernel that takes the same kind.

**An array doesn't know its length.** `xs.length` is refused: take it as a parameter, `(xs: Float32Array, n: i32)`,
and pass `xs.length` in the call.

**An index is not checked.** Reading past the end of an array is `undefined` in JavaScript. A kernel reads
whatever is there in the module's memory, often another array, and writing there changes that array. A negative
index does the same backwards. The kernel throws only when the place is outside the module's memory
altogether. (One of 2 ** 29 or more, in a `Float64Array`, comes round to the start of the array.) Checking every index would cost the speed, so the loop has to be right: `Checked`, above, helps to
find out.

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

| what you write | in a kernel | in JavaScript |
| --- | --- | --- |
| `n + n`, where `n` is 2000000000 | `-294967296` | `4000000000` |
| `-7 % 2` | `-1` | `-1` |
| `1 / -n`, where `n` is 0: there is no negative zero | `Infinity` | `-Infinity` |
| `1 % 0` | throws | `NaN` |

An index outside its array is different too: see above.

**Arithmetic on `i32`s that passes 32 bits wraps round, and nothing is said.** That goes for a sum of whole
numbers too: `let s = 0` with the elements of an `Int32Array` added is an `i32`. If it may pass 2147483647,
start with `0.0`.

`%`, `|`, `&`, `^`, `<<`, `>>` and `>>>` work on whole numbers: an `i32`, or anything below that counts as whole. One
that is past 32 bits throws, and so it is with `Math.clz32`. Of `i32`s they give an `i32`. With an `f64` among them they give an `f64`, so
`Math.floor(x) % 1000 * 1e8` doesn't wrap. `n >>> 0` is never negative, as in
JavaScript, so it is an `f64`, unless it moves by a number written out that is 1 to 31. So end a hash with
`return h >>> 0`. Putting `n >>> 0` in `h` makes `h` an `f64`, and the next `h ^= k` is refused: put `(n >>> 0) | 0` in it.

**`f32` is single precision**, and an element of a `Float32Array` is one. Arithmetic on `f32`s alone, or
with an `i32`, is done in singles, where JavaScript would do it in doubles. An `f64` on either side makes it
JavaScript's.

A number given for an `f32` parameter becomes a single too. With `limit: f32`, `xs[i] < limit` for a limit of 0.95 compares with
0.94999999, so an element that is exactly that isn't under it. To compare with JavaScript, give both
`Math.fround(limit)`, or say `limit: f64`.

**A variable holds what is put in it.** One that starts with a whole number is an `i32` as long as only
whole numbers are put in it, and an `f64` if a fraction may be. So `let s = 0` will do for a sum, and a
counter is still fast. In the same way one that starts with an element of a `Float32Array` is an `f32` until
an `f64` is put in it. A `let x` with no value is `NaN`.

What counts as whole: an `i32`, `Math.floor`, `ceil` and `trunc`, what `%` and the bitwise operators give, and `+`, `-`, `*`, `Math.min`, `max` and
`abs` of those. `/` never does. If a number made an `i32` turns out to be `NaN`, or beyond 32 bits, an `i32` can't hold it
and the kernel throws. So does putting one in an element of an array of whole numbers.

**To be sure of a type, say it:** `let n: i32 = 0`, or `f32`, `f64`, `f32x4`, `f64x2` or `i32x4`.

**An `i32` refuses a fraction.** That is a variable or a parameter that says it is one, an index, an offset,
and a kernel that returns one. Drop the fraction with `Math.trunc(x)`: `xs[Math.trunc(n / 2)]`. An argument
from JavaScript that isn't a whole number of 32 bits throws; `n | 0` there makes it one.

Any number can be a condition, as in JavaScript: 0 and `NaN` are false. A comparison gives 1 or 0.

**`? :` doesn't branch when both sides are short**: variables, numbers, and no more than four `+`, `-`, `*`, comparisons
and further `? :` between them. An `if`
always does. A processor guesses which way a branch goes, and a wrong guess costs more than a few sums. So where the
answer is hard to foresee, count without an `if`. This keeps the elements within a limit:

```typescript
kept[n] = i
n += far[i] <= limit ? 1 : 0
```

Where it nearly always goes one way, an `if` is as fast, or faster when there is more to skip.

**In a loop, `? :` does branch when its test needs what it gave on the last turn**, as in
`s = s + x > 1000 ? 0 : s + x`. Without a branch each turn would have to wait for the one before it. That goes for elements of
an array too.

## Four at a time, or two

An `f32x4` is four single-precision numbers handled together, an `f64x2` is two doubles, and an `i32x4` is four whole
numbers.

| Operation | |
| --- | --- |
| `f32x4_splat(x)` | four copies of `x` |
| `f32x4_load(xs, offset)`, `f32x4_store(xs, offset, v)` | four elements of a `Float32Array`. **The offset is in bytes:** element `i` is at `i * 4` |
| `f32x4_extract_lane(v, 0)`, `f32x4_replace_lane(v, 0, x)` | one of the four, by a number written out or a constant |
| `f32x4_add`, `sub`, `mul`, `div`, `min`, `max` | of two |
| `f32x4_neg`, `abs`, `sqrt`, `floor`, `ceil`, `trunc`, `nearest` | of one. `nearest` gives the even one of two as near: 2 for 2.5 |
| `f32x4_shuffle(a, b, 1, 2, 0, 3)` | a lane from each place, by numbers written out or constants: 0 to 3 are those of `a`, and 4 to 7 those of `b` |
| `f32x4_eq`, `ne`, `lt`, `le`, `gt`, `ge` | a mask: each of the four, true or false |
| `f32x4_select(mask, a, b)` | from `a` where the mask is true, from `b` where it isn't |
| `f32x4_any_true(mask)` | 1 if any of the four is true, for an `if` |
| `f32x4_bitmask(mask)` | a number with a bit for each of the four, 1 where it is true. The first is the lowest bit |

`f64x2_*` has all of these for two, with a `Float64Array`: there element `i` is at `i * 8`. Each lane gives
what JavaScript gives, to the last bit.

`i32x4_*` is for an `Int32Array`, and has them too, except `div`, `sqrt` and the rounding. Each lane is an `i32`, so it
wraps round where one does. It has these besides:

| Operation | |
| --- | --- |
| `i32x4_and`, `or`, `xor`, `not` | the bits, as `&`, `\|`, `^` and `~` |
| `i32x4_shl(v, n)`, `shr`, `shru` | as `<<`, `>>` and `>>>`, all four by the same `n` |
| `f32x4_convert_i32x4(v)` | whole numbers as singles |
| `f64x2_promote_low_f32x4(v)` | the first two singles, as doubles |
| `f32x4_demote_f64x2_zero(v)` | two doubles as the first two singles, and 0 in the others |
| `i32x4_trunc_sat_f32x4(v)` | singles without their fraction. One that doesn't fit gives the nearest `i32`, and `NaN` gives 0 |
| `i32x4_reinterpret_f32x4(v)`, `f32x4_reinterpret_i32x4(v)` | the bits of four singles, and back |
| `i32x4_reinterpret_f64x2(v)`, `f64x2_reinterpret_i32x4(v)` | the bits of two doubles, the low half of each first, and back |

Comparing two `i32x4` gives the same mask as comparing two `f32x4`, so either kind can be selected by it.

A kernel can take and return an `f32x4`, an `f64x2`, an `i32x4` or a mask (`mask32x4`, `mask64x2`), such as one that adds
up the four. Then only other kernels can call it, because JavaScript has no value for them.

**To list those of the four that are true**, put each in the list and move on only if its bit is 1:

```typescript
const bits = f32x4_bitmask(f32x4_le(f32x4_load(far, i * 4), limits))
kept[n] = i
n += bits & 1
kept[n] = i + 1
n += (bits >> 1) & 1
kept[n] = i + 2
n += (bits >> 2) & 1
kept[n] = i + 3
n += (bits >> 3) & 1
```

It writes one element past the last it keeps, so give `kept` room for that. Of a million numbers in Chrome this took
0.3 ms however many were kept, and the best JavaScript 0.5. That is with both arrays in the
kernels' memory; with ordinary ones the copies take what it saves. If nearly always none of the four is true, put
`if (bits)` round it.

When there is a lot to do for each, take the lowest bit until none is left. `31 - Math.clz32(bits & -bits)` is its
place, and `bits & (bits - 1)` is the rest.

**For any length, do the fours, and then the last few one at a time:**

```typescript
import type { f64, i32 } from 'tosijs-wasm/kernel'

/** The dot product of the first n elements. */
export function dot(a: Float32Array, b: Float32Array, n: i32): f64 {
  const fours = n - (n % 4)
  let sums = f32x4_splat(0)
  for (let i = 0; i < fours; i += 4)
    sums = f32x4_add(sums, f32x4_mul(f32x4_load(a, i * 4), f32x4_load(b, i * 4)))
  let sum: f64 = 0
  for (let i = fours; i < n; i++) sum += a[i] * b[i]
  return (
    sum +
    f32x4_extract_lane(sums, 0) + f32x4_extract_lane(sums, 1) +
    f32x4_extract_lane(sums, 2) + f32x4_extract_lane(sums, 3)
  )
}
```

It adds in singles, so the last digits differ from JavaScript's. A loop like this is where most of the speed is.

## The module

What is written is a TypeScript file that imports nothing. It exports:

- **each kernel** the file exports, as an ordinary function. Above it is your `/** comment */`, and which arrays
  it writes
- **each constant** the file exports
- **`space()`**: room for arrays that belong together, which can be given back
- **`buffer(Type, length)`**: an array in the kernels' memory for good
- **`ready`**: a promise. Kernels can usually be called at once, but a browser may refuse to load a
  large module without waiting, so a page should await this first. It rejects where kernels can never
  run: no WebAssembly, less memory than the module asks for, or a page whose security policy allows
  neither `'wasm-unsafe-eval'` nor `'unsafe-eval'`. A call then throws, saying why.

`space` and `buffer` are there when a kernel takes an array.

## How large it is

What counts is what there is to download, so sizes here are gzipped. The WebAssembly of a usual module is 0.3 to 1.6 KB,
and the whole library of mathematics is 7 KB. Around it a module has about 2 KB more once it is minified, and 0.5 KB if no
kernel takes an array. Modules in one bundle have most of that in common, so the second adds less.

**The command warns when a module has more than 8 KB of WebAssembly, and writes none with more than 64 KB.** It names the
largest kernels, and what you can do. A warning fails nothing, in `--check` either.
Above the limit both fail, and the module that is there stays as it was. If your kernels are worth their size, say so
in their file, in bytes:

```typescript
const WARN_GZIPPED = 16 * 1024
const MAX_GZIPPED = 128 * 1024
```

Lower ones keep a small module small. Leave a little room: Bun's gzip makes about a tenth more of the same bytes than Node's,
which the command runs in.

The WebAssembly is in the module as hexadecimal, which looks long and isn't: gzipped, it is up to a fifth larger than a `.wasm` file,
and there is no second file to find, load and wait for. Base64 is shorter, but gzip can't see what repeats in it.

## Memory

A kernel works in its module's own memory, so an array has to be in there. **You can pass any typed
array, or a plain one.** It is copied in for the call. If the kernel's array is of whole numbers and yours
holds one that can't be in it, such as 1.5, or 300 for a `Uint8Array`, the call throws. It is copied back only if the kernel may write it,
which the compiler finds out by itself, so there is nothing to declare.

If yours holds doubles and the kernel's is a `Float32Array`, only the elements that changed are copied back, so that
the others keep their digits. An element the kernel sets to exactly what yours was rounded to counts as not changed:
0 written over 1e-50 leaves 1e-50. Give the kernel an array of its own kind where that matters.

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
  writes to it needs no telling. Say it before the next call: if the kernel writes to that array, all of it is
  copied back, and a change it wasn't told of is lost.
- After `free`, the arrays made by `buffer` are refused. The room will hold something else, so don't read
  them either. Kept arrays are ordinary ones again.
- A space that is never freed keeps its room.

**Refused, because the answer could be wrong:**

- A part of a buffer (`cells.subarray(4)`). Pass the buffer, and where to start as a number.
- Two different arrays that share memory, when the kernel writes to one. The same array twice is fine.
- Keeping an array that shares memory with one that is kept, or a kernel writing to one that does.

**`MEMORY` is the module's room in bytes**, 64 MB unless the file says, and 2 GB at most. It never grows. When
an array doesn't fit, the call or `buffer` throws a `RangeError` that says how large the largest free
piece is.

## From a program

`readKernels(text, name)` reads the text of such a file, and `writeModule(kernels, options)` gives the text of
its module. The examples on this site do that in the page:

```typescript
import { readKernels, writeModule } from 'tosijs-wasm'

const { kernels, options } = readKernels(source, 'nearest.kernels.ts')
const module = writeModule(kernels, options)
```

Only the command looks at a module's size. `readKernels` gives what the file says about it as `limits`.

If the file imports others, give `readKernels` a third argument: a function that takes the path as the import says it
and the name of the file it is in, and gives `{ text, from }`, where `from` is the one name that file has.
