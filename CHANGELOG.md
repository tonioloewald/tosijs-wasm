<!--{"title": "Changelog", "order": 90, "description": "What changed in each version of tosijs-wasm, and what to change if you used kernels in tjs-lang."}-->

# Changelog

## [0.5.0] - 2027-01-02

Smaller downloads, and a word when a module gets large. **Run `tosijs-wasm` again after the upgrade:** every module it writes has changed, so
`--check` fails until you do. What the kernels do is the same, but for the last bit of some answers of `pow4`.

- **Modules are smaller to download**: our examples by 2 to 18%, minified and gzipped, the more so the larger the kernels. The very smallest
  grow by a few bytes. The WebAssembly is now written as
  hexadecimal. That makes the file longer than base64 did, but gzip and Brotli find what repeats in it, which base64 hides.
- **A warning when a module gets large, and a limit**: more than 8 KB of WebAssembly, gzipped, gets a warning. **BREAKING:** more than
  64 KB isn't written, and the command fails, unless the file says it may be. The whole library of mathematics is 7 KB. The message names the largest kernels and what to do, and
  `const WARN_GZIPPED = 16 * 1024` or `const MAX_GZIPPED = 128 * 1024` in the file of kernels changes them. See
  [How large it is](https://wasm.tosijs.net/kernels/#how-large-it-is).
- **`pow4` takes a quarter less time**, and so as long as the best JavaScript, which can't do 0 or numbers below it. For an `x` below 0 it takes
  a seventh more than before. It is as close as it was.
- **Thousands of calls to small kernels no longer take a gigabyte to compile.** A module grows by about 256 KB at most, before gzip, from
  writing them in place. After that they are called.
- For programs: `readKernels` also gives the file's `limits`, and `compileKernels` the `parts` that a module is made of.

## [0.4.1] - 2027-01-02

If your kernels import `sin` or `cos`, run `tosijs-wasm` again after the upgrade: those modules have changed, so `--check` fails until
you do. No other module changes.

- **Tangent, and from a sine, a cosine, a tangent or a point to its angle**: `tan`, `asin`, `acos`, `atan` and `atan2` in
  `tosijs-wasm/math.kernels`, and `tan4`, `asin4`, `acos4`, `atan4` and `atan2x4` for four singles, which are 5 to 11 times faster than `Math`.
  `quickAtan2x4` is less close, in two thirds of the time. See [Math functions](https://wasm.tosijs.net/math/), which also has an
  `atan2`, an arc cosine and a tangent for JavaScript, two to four times faster than `Math`'s where singles are enough.
- **`sin` and `cos` of one double are a tenth faster.** Each call is now written in place, which adds about 0.6 KB to the module. They are as close as before. Past 100, one answer in 40,000 or fewer differs from that of 0.4.0, in its last bit.

## [0.4.0] - 2027-01-01

A library for kernels to import, and faster kernels. **Run `tosijs-wasm` again after the upgrade:** the modules it writes have
changed, so `--check` fails until you do. What the kernels do is the same.

- **BREAKING:** a kernel's name can't start with `i32x4_`, which is now for operations. Give it another name.
- **Linear algebra**: `tosijs-wasm/linalg.kernels` has dot products, distances, matrix products, the best matches in a table, 4 by 4
  matrices and quaternions. Where there is a lot to do it takes a third to an eighth of the time of the best JavaScript. See
  [Linear algebra](https://wasm.tosijs.net/linear-algebra/).
- **A file of kernels can pass on those of another**: `export { dot } from './vectors.kernels'`. That is how to get a module out of a
  library of kernels, without writing any yourself.
- **Sine, cosine, exp, log and power**: `import { sin, sin4 } from 'tosijs-wasm/math.kernels'`. Each comes for one double, and with
  a 4 for four singles, which are 2.6 to 9 times faster than `Math`. See
  [Math functions](https://wasm.tosijs.net/math/) for how close they are. `Math.sin` in a kernel is still refused, and the message names these.
- **`quickSin4`, `quickCos4`, `quickExp4`, `quickLog4` and `quickPow4`**, for pictures, sound and animation: up to two and a half times as fast again, and within
  0.000003 or less, but for very large and very small powers, which are within 0.00004. The page also has a power and a sine from tables, for JavaScript without a kernel.
- **`i32x4`: four whole numbers together**, with arithmetic, comparisons, shifts and bits. They turn into singles and back, and
  give the bits of singles and doubles. See [Four at a time, or two](https://wasm.tosijs.net/kernels/#four-at-a-time-or-two).
- **Kernels that use others, or vectors, are faster.** A small kernel is written in place of the calls to it, and so a helper
  costs nothing. A number given to every lane, as in `f32x4_splat(0.5)`, is a vector made beforehand. Together that took
  a loop over four sines at a time from 0.92 to 0.57 ns a number, in Chrome on an M5 Max.
- **`f32x4_shuffle`**, and of `i32x4` and `f64x2`: a vector with lanes from any place in two others. And
  `f64x2_promote_low_f32x4` and `f32x4_demote_f64x2_zero`, from singles to doubles and back.
- **A licence goes with its kernel**: what follows `@license` in its comment is put at the top of every module it is in. Modules with
  `sin`, `cos`, `exp`, `log` or `pow` have the notice of FDLIBM, whose methods those are.
- **`f32x4_nearest`** and `f64x2_nearest`: the nearest whole number, and the even one of two as near.
- **Fixed:** a kernel or constant called by a word of JavaScript, such as `delete`, gave a module that doesn't parse. It is refused.
- **Fixed:** a constant of -2147483648 was refused where a whole number is needed. It is taken, as it is when written out.

## [0.3.0] - 2027-01-01

Kernels that worked before give the same modules, byte for byte, so there is nothing to write again. The one exception is
marked BREAKING below.

- **A kernel can use kernels from another file, or from a package**: `import { apart } from './vectors.kernels'`. What it uses
  is compiled into its own module, which still imports nothing. So kernels can be shared, and a library of them is worth
  writing: such a call costs about a nanosecond, and one from JavaScript about fifty. See
  [Kernels from other files](https://wasm.tosijs.net/kernels/#kernels-from-other-files).
- **An exported kernel can take and return vectors**, for the kernels of other files. Its module leaves it out, and says so,
  because JavaScript has no value for a vector.
- **BREAKING:** a kernel named like an operation, such as `f32x4_abs`, is refused. A call of it used the built-in operation
  instead, and so could give a wrong number. Every version before this one is affected. Give it another name.
- **For programs that use `readKernels`, `compileKernels` or `writeModule`:** `readKernels` takes a third argument, a function that
  opens the files that are imported (its type is `Open`). A `Kernel` can say which `file` it is from, which kernels it
  `calls` by which names, and that it is only `forKernels`, and a module can name the `packages` in it. All of them can be
  left out. Where a file imports kernels, the `id` of an imported one is `file#name`.
- **Fixed:** a file with a private kernel that takes an array, which nothing used, and no exported one that does, got a module
  that couldn't run.
- **Corrected:** the times for finding the nearest point on a body, in the README and on two other pages. A kernel was said to be
  6 times faster than good JavaScript. Against the best JavaScript we have since written for it, it is a little over twice as
  fast.

## [0.2.1] - 2026-12-31

Run `tosijs-wasm` again after you upgrade: the modules it writes have changed, so `--check` fails until you do. Kernels
that compiled before still do, and give the same answers, except those marked BREAKING below: they were wrong already, which
is why this is a patch.

- **BREAKING:** `writeModule` refuses an exported constant that isn't a number. Text in one ended up in the module, and
  ran. 0.1.0 and 0.2.0 are affected, if you pass it constants that somebody else wrote. The command never does.
- **BREAKING:** two things are refused by name that gave wrong answers. An index too large for any memory, such as
  `xs[536870912]`, came round to the start of the array. And in a kernel given to `compileKernels` as text, what came after a `}` too
  many was left out. Correct either one; there is nothing else to change.
- **A function without `export` can take and return vectors**: `function sum(v: f32x4): f32`. A variable can say it is one.
- **`xs[i]++`**, and `--`, on an element of an array.
- **`f32x4_bitmask` and `f64x2_bitmask`** make a mask a number, with a bit for each lane, and **`Math.clz32`** finds a bit in
  one. The guide shows how to list which of four pass a test without a branch.
- **`? :` between two short sides has no branch any more**, so `n += far[i] <= limit ? 1 : 0` is as fast as it looks. A
  search for the nearest triangle that does this took 18% less in Chrome. An `if` is still a branch, and so is a `? :`
  with more to do, or whose test needs what it gave on the last turn of the loop.
- **A module loads faster**: it is decoded in half the time, 0.3 ms less for one of 13 kB.
- **Modules are smaller**, one of 13 kB by 7%: a value that nobody reads isn't saved any more, and the place of `xs[2]` is
  worked out when it is compiled. Its first call in Chrome takes 5% less, 10.3 ms instead of 10.8; later calls are the same.
- **Fixed:** some 25 `>>>` or `!` inside one another took seconds to compile, and twice as long for each one more.
- **When a kernel turns out not to be valid WebAssembly, the message names it.** That is always our mistake: please report it.
- **Three new pages**: worked examples, from where each started to where it finished; how we make things faster; and how we
  test on agents.
- **Large kernels start a little faster.** A variable that is done with gives its place to another. One set of kernels with
  many variables took 5% less on its first call in Chrome; later calls are the same.

## [0.2.0] - 2026-12-29

Run `tosijs-wasm` again after you upgrade: the modules it writes have changed, so `--check` fails until you do.

- **`tosijs-wasm --watch -- vite`** runs your dev server, whichever it is, and writes a module again whenever its kernels
  change.
- **A page to start with**: two kernels to edit and run, each beside its JavaScript. And a new example, colliding
  galaxies.
- **`%=` and the bitwise assignments**: `h ^= h >>> 16`.
- **When an operator needs an `i32`, it says what made the variable an `f64`**, such as an `n >>> 0` further up, and what to
  write there.
- **`Infinity` and `NaN`**, also in a constant of the file.
- **`%` and the bitwise operators take any number that can only be whole**: `Math.min(4, n) % 3`. They wanted an
  `i32`, though the guide said otherwise. One past 32 bits throws. With an `f64` among them the result is an `f64`, so
  what comes after doesn't wrap.
- **A kernel can be called `start`, `release`, `memory` and so on.** The module's own names start with a `$` now.
  **BREAKING:** so an exported constant can't start with one.
- **`writeModule` refuses a parameter whose name isn't one.** Code in it ended up in the module, and ran.
- **`xs.length` says what to write instead**, and the guide has a loop by fours for any length.

## [0.1.0] - 2026-12-29

The WebAssembly compiler from tjs-lang 0.14.11, as a package of its own: `compileKernels`, and
`writeModule`, which writes a TypeScript module that loads what was compiled.

- **Kernels are written in a TypeScript file**, `nearest.kernels.ts`. The command, `tosijs-wasm`, writes
  `nearest.wasm.ts` beside it. `tosijs-wasm/kernel` has the types, for your editor and `tsc`.
- **A kernel can use the number constants of its file** by name.
- **A mistake is reported with its line.**
- **A kernel can name the JavaScript it has to agree with, and how closely**: `Checked<f64, typeof plain, 0.001>`.
  `checkKernels`, from `tosijs-wasm/check`, compares the two in a test.

### If you use kernels from tjs-lang

- **`wasm function` becomes `function`**, in a `.kernels.ts` file, and says what it returns, `void` included.
- **A type it doesn't know is refused.** It meant `f64`, so `n: I32` compiled and gave wrong answers.
- **`Int8Array`, `Int16Array` and `Uint16Array` work.** They compiled, but calls read zeros.
- **`Uint32Array` and `Uint8ClampedArray` are refused**, because they would give wrong numbers.
- **Nothing is put on the page.** Each module has its own `space`, `buffer` and `ready`, where tjs-lang
  had the global `wasmBuffer`.
- **`var` is refused**, and so is changing a `const`. A `var` had the scope of a `let`, which gave wrong answers.
- **An array holding a number its kernel can't is refused**: 1.5 for an `Int32Array`, or 300 for a `Uint8Array`.
- **There is no fallback.** A kernel that can't run throws, saying why.
- **A full memory says so**, with how much is left.
- **Memory can be given back**, and its size is chosen: `space()`, and `writeModule(kernels, { memory })`.
- **An array is copied back only if the kernel may write it.** A search of 10,000 rows in ordinary arrays
  takes 0.5 ms where it took 2.0 (Chrome, M5 Max). Elements the kernel didn't write stay exactly as they
  were, also in a plain array or one of another kind.
- **The same array given twice is one array.** It was two copies, and what was written could be lost.
  Different arrays that share memory are refused if the kernel writes to one.
- **A part of a `buffer` is refused.** Pass the buffer, and where to start as a number.
- **New:** `while`, `do while`, `break`, `continue`, `&&`, `||`, `? :`, any number as a condition, `f64x2_*`,
  `f32x4_abs`, `floor`, `ceil`, `trunc` and `any_true`, and results that are `i32` or `f32`.
- **`&&` and `||` between cheap tests don't branch.** A test that reads no array and calls nothing is worked
  out at once with the one before it. The starfield's frame takes a sixth less time (Chrome, M5 Max).
- **`let s = 0` can hold a fraction.** It was an `i32` for good, and `s = s + 0.5` three times gave 0. Now a
  variable is an `i32` only while whole numbers are put in it, and an `f32` only while singles are. `let n: i32 = 0` says which it is.
- **A fraction isn't dropped unless you say so**, with `Math.trunc(x)`: in an `i32` variable or parameter, an
  index, an offset, or what a kernel returns. An `i32` argument from JavaScript has to be a whole number of 32
  bits.
- **`n >>> 0` is never negative**, as in JavaScript. It was read as an `i32`, so a random number made with it could be
  below 0.
- **`-0` is -0**, and a single is compared with a whole number as doubles: 16777216 isn't 16777217.
- **A select works out its mask first**, also when the other two change what the mask reads.
- **A variable can't be used before its own `let`**, and what a kernel that returns nothing gives can't be used.
- **`xs[i] /= 2` divides.** It added. `xs[i] *= 0.5` in an array of whole numbers gave 0.
- **`Math.min` and `Math.max` look at every argument**, not the last two.
- **`xs[i] = value` works out `i` first**, as JavaScript does.
- **`let x` with no value is `NaN`** on every turn of a loop. It kept what the last turn left there.
- **A kernel that returns a number says so, and always does.** Anything else is refused.
- **Vectors of different kinds don't mix.** A mask isn't a vector, and four singles aren't two doubles.
- **An array in a kernel is only an array.** Used as a number it was its address, and one handed to a
  kernel that takes another kind was read as that kind. Both are refused, and so are assigning to an
  array parameter and `f32x4_load` from anything but a `Float32Array`.
