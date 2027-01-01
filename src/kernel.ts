/**
 * The types a file of kernels is written with: `import type { f64, i32 } from 'tosijs-wasm/kernel'`.
 *
 * They are for the editor and `tsc`, and there is nothing here to run. To `tsc` the three are all
 * `number`; the compiler tells them apart. The vector operations are global, because importing them
 * would leave an import behind in what `tsc` writes.
 */

/** A 32-bit integer, with WebAssembly's arithmetic: it wraps round. */
export type i32 = number
/** A number in single precision. */
export type f32 = number
/** A number, as in JavaScript. */
export type f64 = number

/**
 * What a kernel returns, with the JavaScript it has to agree with and how far from it an answer may be:
 *
 *     export function area(xs: Float32Array, n: i32): Checked<f64, typeof areaPlain, 0.001> {
 *
 * It is `Returns` and nothing more. `checkKernels`, from `tosijs-wasm/check`, does the checking in a test.
 */
export type Checked<
  Returns extends number | void,
  _Against extends (...args: never[]) => Returns,
  _Within extends number
> = Returns

declare const lanes: unique symbol
interface Lanes<Kind extends string> {
  readonly [lanes]: Kind
}

declare global {
  /** Four single-precision numbers, handled together. */
  type f32x4 = Lanes<'f32x4'>
  /** Two double-precision numbers, handled together. */
  type f64x2 = Lanes<'f64x2'>
  /** Four whole numbers of 32 bits, handled together. */
  type i32x4 = Lanes<'i32x4'>
  /** Four answers, true or false, from comparing two `f32x4`, or two `i32x4`. */
  type mask32x4 = Lanes<'mask32x4'>
  /** Two answers, true or false, from comparing two `f64x2`. */
  type mask64x2 = Lanes<'mask64x2'>

  /** Four copies of `x`. */
  function f32x4_splat(x: number): f32x4
  /** Four elements of `xs`. The offset is in bytes: element `i` is at `i * 4`. */
  function f32x4_load(xs: Float32Array, offset: number): f32x4
  /** Puts four elements in `xs`. The offset is in bytes: element `i` is at `i * 4`. */
  function f32x4_store(xs: Float32Array, offset: number, v: f32x4): void
  /** One of the four, by a constant number. */
  function f32x4_extract_lane(v: f32x4, lane: number): number
  /** `v` with `x` for one of the four, by a constant number. */
  function f32x4_replace_lane(v: f32x4, lane: number, x: number): f32x4
  /** A lane from each place: 0 to 3 are those of `a`, and 4 to 7 those of `b`. Constant numbers. */
  function f32x4_shuffle(
    a: f32x4,
    b: f32x4,
    first: number,
    second: number,
    third: number,
    fourth: number
  ): f32x4
  /** `-v`. */
  function f32x4_neg(v: f32x4): f32x4
  /** `Math.abs` of each. */
  function f32x4_abs(v: f32x4): f32x4
  /** `Math.sqrt` of each. */
  function f32x4_sqrt(v: f32x4): f32x4
  /** `Math.floor` of each. */
  function f32x4_floor(v: f32x4): f32x4
  /** `Math.ceil` of each. */
  function f32x4_ceil(v: f32x4): f32x4
  /** `Math.trunc` of each. */
  function f32x4_trunc(v: f32x4): f32x4
  /** The nearest whole number to each, and of two as near, the even one: 2 for 2.5. `Math.round` gives 3. */
  function f32x4_nearest(v: f32x4): f32x4
  /** `a + b` of each. */
  function f32x4_add(a: f32x4, b: f32x4): f32x4
  /** `a - b` of each. */
  function f32x4_sub(a: f32x4, b: f32x4): f32x4
  /** `a * b` of each. */
  function f32x4_mul(a: f32x4, b: f32x4): f32x4
  /** `a / b` of each. */
  function f32x4_div(a: f32x4, b: f32x4): f32x4
  /** `Math.min(a, b)` of each. */
  function f32x4_min(a: f32x4, b: f32x4): f32x4
  /** `Math.max(a, b)` of each. */
  function f32x4_max(a: f32x4, b: f32x4): f32x4
  /** `a === b` for each. */
  function f32x4_eq(a: f32x4, b: f32x4): mask32x4
  /** `a !== b` for each. */
  function f32x4_ne(a: f32x4, b: f32x4): mask32x4
  /** `a < b` for each. */
  function f32x4_lt(a: f32x4, b: f32x4): mask32x4
  /** `a <= b` for each. */
  function f32x4_le(a: f32x4, b: f32x4): mask32x4
  /** `a > b` for each. */
  function f32x4_gt(a: f32x4, b: f32x4): mask32x4
  /** `a >= b` for each. */
  function f32x4_ge(a: f32x4, b: f32x4): mask32x4
  /** From `a` where the mask is true, from `b` where it isn’t. */
  function f32x4_select(mask: mask32x4, a: f32x4, b: f32x4): f32x4
  /** 1 if any of the four is true. */
  function f32x4_any_true(mask: mask32x4): number
  /** A bit for each of the four, 1 where the mask is true. The first is the lowest bit. */
  function f32x4_bitmask(mask: mask32x4): number
  /** Two copies of `x`. */
  function f64x2_splat(x: number): f64x2
  /** Two elements of `xs`. The offset is in bytes: element `i` is at `i * 8`. */
  function f64x2_load(xs: Float64Array, offset: number): f64x2
  /** Puts two elements in `xs`. The offset is in bytes: element `i` is at `i * 8`. */
  function f64x2_store(xs: Float64Array, offset: number, v: f64x2): void
  /** One of the two, by a constant number. */
  function f64x2_extract_lane(v: f64x2, lane: number): number
  /** `v` with `x` for one of the two, by a constant number. */
  function f64x2_replace_lane(v: f64x2, lane: number, x: number): f64x2
  /** A lane from each place: 0 and 1 are those of `a`, and 2 and 3 those of `b`. Constant numbers. */
  function f64x2_shuffle(
    a: f64x2,
    b: f64x2,
    first: number,
    second: number
  ): f64x2
  /** `-v`. */
  function f64x2_neg(v: f64x2): f64x2
  /** `Math.abs` of each. */
  function f64x2_abs(v: f64x2): f64x2
  /** `Math.sqrt` of each. */
  function f64x2_sqrt(v: f64x2): f64x2
  /** `Math.floor` of each. */
  function f64x2_floor(v: f64x2): f64x2
  /** `Math.ceil` of each. */
  function f64x2_ceil(v: f64x2): f64x2
  /** `Math.trunc` of each. */
  function f64x2_trunc(v: f64x2): f64x2
  /** The nearest whole number to each, and of two as near, the even one: 2 for 2.5. `Math.round` gives 3. */
  function f64x2_nearest(v: f64x2): f64x2
  /** `a + b` of each. */
  function f64x2_add(a: f64x2, b: f64x2): f64x2
  /** `a - b` of each. */
  function f64x2_sub(a: f64x2, b: f64x2): f64x2
  /** `a * b` of each. */
  function f64x2_mul(a: f64x2, b: f64x2): f64x2
  /** `a / b` of each. */
  function f64x2_div(a: f64x2, b: f64x2): f64x2
  /** `Math.min(a, b)` of each. */
  function f64x2_min(a: f64x2, b: f64x2): f64x2
  /** `Math.max(a, b)` of each. */
  function f64x2_max(a: f64x2, b: f64x2): f64x2
  /** `a === b` for each. */
  function f64x2_eq(a: f64x2, b: f64x2): mask64x2
  /** `a !== b` for each. */
  function f64x2_ne(a: f64x2, b: f64x2): mask64x2
  /** `a < b` for each. */
  function f64x2_lt(a: f64x2, b: f64x2): mask64x2
  /** `a <= b` for each. */
  function f64x2_le(a: f64x2, b: f64x2): mask64x2
  /** `a > b` for each. */
  function f64x2_gt(a: f64x2, b: f64x2): mask64x2
  /** `a >= b` for each. */
  function f64x2_ge(a: f64x2, b: f64x2): mask64x2
  /** From `a` where the mask is true, from `b` where it isn’t. */
  function f64x2_select(mask: mask64x2, a: f64x2, b: f64x2): f64x2
  /** 1 if any of the two is true. */
  function f64x2_any_true(mask: mask64x2): number
  /** A bit for each of the two, 1 where the mask is true. The first is the lowest bit. */
  function f64x2_bitmask(mask: mask64x2): number
  /** Four copies of a whole number. */
  function i32x4_splat(x: number): i32x4
  /** Four elements of `xs`. The offset is in bytes: element `i` is at `i * 4`. */
  function i32x4_load(xs: Int32Array, offset: number): i32x4
  /** Puts four elements in `xs`. The offset is in bytes: element `i` is at `i * 4`. */
  function i32x4_store(xs: Int32Array, offset: number, v: i32x4): void
  /** One of the four, by a constant number. */
  function i32x4_extract_lane(v: i32x4, lane: number): number
  /** `v` with `x` for one of the four, by a constant number. */
  function i32x4_replace_lane(v: i32x4, lane: number, x: number): i32x4
  /** A lane from each place: 0 to 3 are those of `a`, and 4 to 7 those of `b`. Constant numbers. */
  function i32x4_shuffle(
    a: i32x4,
    b: i32x4,
    first: number,
    second: number,
    third: number,
    fourth: number
  ): i32x4
  /** `-v`. It wraps round, as an `i32` does. */
  function i32x4_neg(v: i32x4): i32x4
  /** `Math.abs` of each. Of -2147483648 it is that again. */
  function i32x4_abs(v: i32x4): i32x4
  /** `a + b` of each, and it wraps round, as an `i32` does. */
  function i32x4_add(a: i32x4, b: i32x4): i32x4
  /** `a - b` of each, and it wraps round, as an `i32` does. */
  function i32x4_sub(a: i32x4, b: i32x4): i32x4
  /** `a * b` of each, and it wraps round, as an `i32` does. */
  function i32x4_mul(a: i32x4, b: i32x4): i32x4
  /** `Math.min(a, b)` of each. */
  function i32x4_min(a: i32x4, b: i32x4): i32x4
  /** `Math.max(a, b)` of each. */
  function i32x4_max(a: i32x4, b: i32x4): i32x4
  /** `a === b` for each. */
  function i32x4_eq(a: i32x4, b: i32x4): mask32x4
  /** `a !== b` for each. */
  function i32x4_ne(a: i32x4, b: i32x4): mask32x4
  /** `a < b` for each. */
  function i32x4_lt(a: i32x4, b: i32x4): mask32x4
  /** `a <= b` for each. */
  function i32x4_le(a: i32x4, b: i32x4): mask32x4
  /** `a > b` for each. */
  function i32x4_gt(a: i32x4, b: i32x4): mask32x4
  /** `a >= b` for each. */
  function i32x4_ge(a: i32x4, b: i32x4): mask32x4
  /** From `a` where the mask is true, from `b` where it isn’t. */
  function i32x4_select(mask: mask32x4, a: i32x4, b: i32x4): i32x4
  /** 1 if any of the four is true. */
  function i32x4_any_true(mask: mask32x4): number
  /** A bit for each of the four, 1 where the mask is true. The first is the lowest bit. */
  function i32x4_bitmask(mask: mask32x4): number
  /** `a & b` of each. */
  function i32x4_and(a: i32x4, b: i32x4): i32x4
  /** `a | b` of each. */
  function i32x4_or(a: i32x4, b: i32x4): i32x4
  /** `a ^ b` of each. */
  function i32x4_xor(a: i32x4, b: i32x4): i32x4
  /** `~v` of each. */
  function i32x4_not(v: i32x4): i32x4
  /** `v << n` of each: the same `n` for all four. */
  function i32x4_shl(v: i32x4, n: number): i32x4
  /** `v >> n` of each: the same `n` for all four. */
  function i32x4_shr(v: i32x4, n: number): i32x4
  /** The bits of `v >>> n` of each: the same `n` for all four. */
  function i32x4_shru(v: i32x4, n: number): i32x4
  /** Singles without their fraction. One that doesn't fit gives the nearest that does, and `NaN` gives 0. */
  function i32x4_trunc_sat_f32x4(v: f32x4): i32x4
  /** Whole numbers as singles. */
  function f32x4_convert_i32x4(v: i32x4): f32x4
  /** The bits of four singles. */
  function i32x4_reinterpret_f32x4(v: f32x4): i32x4
  /** The singles that have these bits. */
  function f32x4_reinterpret_i32x4(v: i32x4): f32x4
  /** The bits of two doubles, the low half of each first. */
  function i32x4_reinterpret_f64x2(v: f64x2): i32x4
  /** The doubles that have these bits, the low half of each first. */
  function f64x2_reinterpret_i32x4(v: i32x4): f64x2
  /** The first two singles, as doubles. */
  function f64x2_promote_low_f32x4(v: f32x4): f64x2
  /** Two doubles as the first two singles, and 0 in the others. */
  function f32x4_demote_f64x2_zero(v: f64x2): f32x4
}
