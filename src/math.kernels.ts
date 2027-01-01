/**
 * What `Math` has and WebAssembly doesn't, for other kernels: `sin`, `cos`, `exp`, `log` and `pow`, of a double,
 * and with a 4 at the end, of four singles together.
 *
 *     import { sin, sin4 } from 'tosijs-wasm/math.kernels'
 *
 * JavaScript doesn't say how close its own have to be, and engines differ in the last bit, so these have names of their
 * own, and each says how close it is. src/math.test.ts holds them to it.
 *
 * The methods of `sin`, `cos`, `exp`, `log` and `pow`, and their constants, are from FDLIBM, whose notice is:
 *
 *     Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 *     Developed at SunSoft, a Sun Microsystems, Inc. business.
 *     Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 *     is preserved.
 */
import type { f64, i32 } from './kernel.js'

// ---- the bits of a double

const SPLIT = 134217729

function high(x: f64): i32 {
  return i32x4_extract_lane(i32x4_reinterpret_f64x2(f64x2_splat(x)), 1)
}
function low(x: f64): i32 {
  return i32x4_extract_lane(i32x4_reinterpret_f64x2(f64x2_splat(x)), 0)
}
function double(high: i32, low: i32): f64 {
  const bits = i32x4_replace_lane(i32x4_splat(low), 1, high)
  return f64x2_extract_lane(f64x2_reinterpret_i32x4(bits), 0)
}
/** Its first 21 bits, so that a product of two is exact. */
function first(x: f64): f64 {
  return double(high(x), 0)
}
/**
 * `x * 2 ** n`, for an `x` near 1.
 *
 * @license
 * From FDLIBM:
 * Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 * is preserved.
 */
function scaled(x: f64, n: i32): f64 {
  if (n > 1023) return x * 2 * double((n + 1022) << 20, 0)
  if (n < -1021) return x * double((n + 2023) << 20, 0) * 9.332636185032189e-302
  return x * double((n + 1023) << 20, 0)
}

// ---- sine and cosine

/** Takes `x` from a pair, whose sum is the number: what the first can't hold is in the second. */
function less(pair: f64x2, x: f64): f64x2 {
  const a = f64x2_extract_lane(pair, 0)
  const sum = a - x
  const b = sum - a
  const rest = f64x2_extract_lane(pair, 1) + (a - (sum - b) - (x + b))
  const all = sum + rest
  return f64x2_replace_lane(f64x2_splat(all), 1, rest - (all - sum))
}
/** Takes `a * b` from a pair, all of it. */
function lessProduct(pair: f64x2, a: f64, b: f64): f64x2 {
  const p = a * b
  const a1 = SPLIT * a - (SPLIT * a - a)
  const b1 = SPLIT * b - (SPLIT * b - b)
  const a2 = a - a1
  const b2 = b - b1
  return less(less(pair, p), a1 * b1 - p + a1 * b2 + a2 * b1 + a2 * b2)
}
/** Takes `n` quarter turns from a pair. */
function lessTurns(pair: f64x2, n: f64): f64x2 {
  let left = lessProduct(pair, n, 1.5707963267948966)
  left = lessProduct(left, n, 6.123233995736766e-17)
  return lessProduct(left, n, -1.4973849048591698e-33)
}

/** The sine of `r` and `rest` together, from -π / 4 to π / 4, and so many quarter turns more. */
function sineOf(r: f64, rest: f64, turns: i32): f64 {
  const z = r * r
  const w = z * z
  // both are worked out, because a wrong guess at which would cost more
  const s =
    0.00833333333332249 +
    z * (-0.0001984126982985795 + z * 0.0000027557313707070068) +
    z * w * (-2.5050760253406863e-8 + z * 1.58969099521155e-10)
  const v = z * r
  const sine = r - (z * (0.5 * rest - v * s) - rest - v * -0.16666666666666632)
  const c =
    z *
      (0.0416666666666666 +
        z * (-0.001388888888887411 + z * 0.00002480158728947673)) +
    w *
      w *
      (-2.7557314351390663e-7 +
        z * (2.087572321298175e-9 + z * -1.1359647557788195e-11))
  const half = 0.5 * z
  const near = 1 - half
  const cosine = near + (1 - near - half + (z * c - r * rest))
  const one = turns & 1 ? cosine : sine
  return turns & 2 ? -one : one
}

/** The sine of `x` and so many quarter turns more, where `x` is large. */
function farTurned(x: f64, more: i32): f64 {
  // past this a double doesn't tell even and odd numbers apart. (And so for NaN)
  if (!(Math.abs(x) <= 9007199254740992)) return NaN
  let n = Math.floor(x * 0.6366197723675814 + 0.5)
  let left = lessTurns(f64x2_replace_lane(f64x2_splat(x), 1, 0), n)
  // `n` is rounded twice, so it can be one off, or two
  while (Math.abs(f64x2_extract_lane(left, 0)) > 0.7853981633974484) {
    const one = f64x2_extract_lane(left, 0) > 0 ? 1 : -1
    n += one
    left = lessTurns(left, one)
  }
  const turns = Math.trunc(n - 4 * Math.floor(n / 4)) + more
  return sineOf(f64x2_extract_lane(left, 0), f64x2_extract_lane(left, 1), turns)
}

/**
 * The sine of `x` and so many quarter turns more.
 *
 * @license
 * From FDLIBM:
 * Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 * is preserved.
 */
function turned(x: f64, more: i32): f64 {
  const size = Math.abs(x)
  if (!(size < 1647099)) return farTurned(x, more)
  const n = Math.floor(x * 0.6366197723675814 + 0.5)
  // π / 2 in parts of 33 bits, so that `n` times one is exact
  let from = x - n * 1.5707963267341256
  let part = n * 6.077100506506192e-11
  let r = from - part
  // where little is left of `x`, the next part counts, and then the one after it
  if (Math.abs(r) < size * 0.000015) {
    const before = from
    part = n * 6.077100506303966e-11
    from = before - part
    part = n * 2.0222662487959506e-21 - (before - from - part)
    r = from - part
    if (Math.abs(r) < size * 1.7e-15) {
      const earlier = from
      part = n * 2.0222662487111665e-21
      from = earlier - part
      part = n * 8.4784276603689e-32 - (earlier - from - part)
      r = from - part
    }
  }
  return sineOf(r, from - r - part, Math.trunc(n) + more)
}

/**
 * The sine of `x`, in radians, within 0.8 of the last bit. `NaN` if `x` is beyond 2 ** 53 (9007199254740992), where the
 * next double is a third of a turn further.
 */
export function sin(x: f64): f64 {
  return turned(x, 0)
}

/** The cosine of `x`, in radians: as `sin`. */
export function cos(x: f64): f64 {
  return turned(x, 1)
}

// ---- powers

/** e to the power `x`, within one of the last bit. */
export function exp(x: f64): f64 {
  if (x !== x) return x
  if (x > 709.782712893384) return Infinity
  if (x < -745.1332191019411) return 0
  // (the sums below are one bit off)
  if (x === 1) return 2.718281828459045
  const n = Math.floor(x * 1.4426950408889634 + 0.5)
  const from = x - n * 0.6931471803691238
  const part = n * 1.9082149292705877e-10
  const r = from - part
  const z = r * r
  const c =
    r -
    z *
      (0.16666666666666602 +
        z *
          (-0.0027777777777015593 +
            z *
              (0.00006613756321437934 +
                z * (-0.0000016533902205465252 + z * 4.1381367970572385e-8))))
  return scaled(1 - (part - (r * c) / (2 - c) - from), n)
}

/**
 * The natural logarithm of `x`, within one of the last bit.
 *
 * @license
 * From FDLIBM:
 * Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 * is preserved.
 */
export function log(x: f64): f64 {
  if (!(x > 0)) return x === 0 ? -Infinity : NaN
  if (x === Infinity) return x
  const small = x < 2.2250738585072014e-308
  const y = small ? x * 18014398509481984 : x
  // `y` is 2 ** n * (1 + f), with 1 + f from √½ to √2
  const bits = high(y) + 0x95f62
  const n = (bits >> 20) - (small ? 1077 : 1023)
  const f = double((bits & 0xfffff) + 0x3fe6a09e, low(y)) - 1
  const half = 0.5 * f * f
  const s = f / (2 + f)
  const z = s * s
  const w = z * z
  const R =
    z *
      (0.6666666666666735 +
        w *
          (0.2857142874366239 +
            w * (0.1818357216161805 + w * 0.14798198605116586))) +
    w *
      (0.3999999999940942 + w * (0.22222198432149784 + w * 0.15313837699209373))
  return (
    s * (half + R) +
    n * 1.9082149292705877e-10 -
    half +
    f +
    n * 0.6931471803691238
  )
}

/** The base 2 logarithm of `size`, as a pair, whose sum it is. A product with the first is exact. */
function log2Of(size: f64): f64x2 {
  const small = size < 2.2250738585072014e-308
  const a = small ? size * 18014398509481984 : size
  // `a` is 2 ** n * m, with m from √½ to √2
  const bits = high(a) + 0x95f62
  const n = (bits >> 20) - (small ? 1077 : 1023)
  const m = double((bits & 0xfffff) + 0x3fe6a09e, low(a))
  // s = (m - 1) / (m + 1), in two parts
  const u = m - 1
  const v = 1 / (m + 1)
  const s = u * v
  const s1 = first(s)
  const t1 = first(m + 1)
  const s2 = v * (u - s1 * t1 - s1 * (m - (t1 - 1)))
  // log2(m) = 2 / (3 ln 2) * s * (3 + z + …)
  const z = s * s
  const w = z * z
  // in pairs, so that less of it waits for the rest
  const near =
    0.5999999999999996 +
    z * 0.4285714285718535 +
    w * (0.3333333331919252 + z * 0.27272729476260504)
  const far =
    0.2307673719588591 +
    z * 0.20008874168357038 +
    w * (0.1741200899485266 + z * 0.18894367376696694)
  const r = w * (near + w * w * far) + s2 * (s1 + s)
  const q = s1 * s1
  const p1 = first(3 + q + r)
  const p2 = r - (p1 - 3 - q)
  const a1 = s1 * p1
  const a2 = s2 * p1 + p2 * s
  const b1 = first(a1 + a2)
  const b2 = a2 - (b1 - a1)
  const c1 = 0.9617967009544373 * b1
  const c2 = -7.028461650952758e-9 * b1 + b2 * 0.9617966939259756
  const sum = first(c1 + c2 + n)
  return f64x2_replace_lane(f64x2_splat(sum), 1, c2 - (sum - n - c1))
}

/** `x` to the power `y`, within one of the last bit. What `Math.pow` makes of 0, `Infinity` and `NaN`, this does. */
export function pow(x: f64, y: f64): f64 {
  if (y === 0) return 1
  if (x !== x || y !== y) return NaN
  const size = Math.abs(x)
  const negative = high(x) < 0
  const whole = Math.trunc(y) === y
  const odd =
    whole && Math.abs(y) <= 9007199254740992 && y !== 2 * Math.trunc(y / 2)
  if (Math.abs(y) === Infinity) {
    if (size === 1) return NaN
    return size > 1 === y > 0 ? Infinity : 0
  }
  if (size === 0 || size === Infinity) {
    const grows = size === 0 ? y < 0 : y > 0
    const result = grows ? Infinity : 0.0
    return negative && odd ? -result : result
  }
  if (negative && !whole) return NaN
  const sign = negative && odd ? -1.0 : 1.0
  if (size === 1) return sign
  if (y === 1) return x

  const log2 = log2Of(size)
  const l1 = f64x2_extract_lane(log2, 0)
  const l2 = f64x2_extract_lane(log2, 1)

  // times `y`, and 2 to the power of that
  const y1 = first(y)
  const p2 = (y - y1) * l1 + y * l2
  const p1 = y1 * l1
  const all = p2 + p1
  if (all >= 1024 && (all > 1024 || p2 + 8.008566259537294e-17 > all - p1))
    return sign * Infinity
  if (all <= -1075 && (all < -1075 || p2 <= all - p1)) return sign * 0
  const n = Math.floor(all + 0.5)
  const q1 = p1 - n
  const t = first(p2 + q1)
  const u = t * 0.6931471824645996
  const v = (p2 - (t - q1)) * 0.6931471805599453 + t * -1.904654299957768e-9
  const z = u + v
  const w = v - (z - u)
  const zz = z * z
  const c =
    z -
    zz *
      (0.16666666666666602 +
        zz * -0.0027777777777015593 +
        zz *
          zz *
          (0.00006613756321437934 +
            zz * -0.0000016533902205465252 +
            zz * zz * 4.1381367970572385e-8))
  return sign * scaled(1 - ((z * c) / (c - 2) - (w + z * w) - z), n)
}

// ---- four singles together

/** 2 to the power of each, from -126 to 127. */
function twoTo(n: i32x4): f32x4 {
  return f32x4_reinterpret_i32x4(i32x4_shl(i32x4_add(n, i32x4_splat(127)), 23))
}

/** e to the power `r`, from -0.35 to 0.35, times 2 to the power `n`. */
function expOf(r: f32x4, n: i32x4): f32x4 {
  let e = f32x4_splat(0.001395060236805405)
  e = f32x4_add(f32x4_splat(0.008368953504343853), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.04166620413765707), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.16666518306107764), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.500000009570114), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(1), f32x4_add(r, f32x4_mul(f32x4_mul(r, r), e)))
  // in two steps, because 2 ** n alone may be past what a single holds
  const half = i32x4_shr(n, 1)
  return f32x4_mul(f32x4_mul(e, twoTo(half)), twoTo(i32x4_sub(n, half)))
}

/** The sine of `size`, less `k` half turns, and the other way up for each. `NaN` where `size` is too large. */
function sineLess(size: f32x4, k: f32x4, turns: i32x4): f32x4 {
  // π in parts of 8 bits, so that `k` times one is exact
  let r = f32x4_sub(size, f32x4_mul(k, f32x4_splat(3.140625)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(0.000965118408203125)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(0.0000025331974029541016)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(1.984187258941006e-9)))
  const z = f32x4_mul(r, r)
  let s = f32x4_splat(0.000002605765689184881)
  s = f32x4_add(f32x4_splat(-0.00019809596512528527), f32x4_mul(z, s))
  s = f32x4_add(f32x4_splat(0.008333066164554082), f32x4_mul(z, s))
  s = f32x4_add(f32x4_splat(-0.16666659547506965), f32x4_mul(z, s))
  s = f32x4_add(r, f32x4_mul(f32x4_mul(r, z), s))
  s = f32x4_reinterpret_i32x4(
    i32x4_xor(i32x4_reinterpret_f32x4(s), i32x4_shl(turns, 31))
  )
  return f32x4_select(f32x4_le(size, f32x4_splat(102900)), s, f32x4_splat(NaN))
}

/** The sine of each, in radians, within 0.00000013. `NaN` for one beyond 102900. */
export function sin4(v: f32x4): f32x4 {
  const size = f32x4_abs(v)
  const k = f32x4_nearest(f32x4_mul(size, f32x4_splat(0.3183098861837907)))
  const s = sineLess(size, k, i32x4_trunc_sat_f32x4(k))
  // the sine of -x is minus that of x
  const sign = i32x4_and(i32x4_reinterpret_f32x4(v), i32x4_splat(-2147483648))
  return f32x4_reinterpret_i32x4(i32x4_xor(i32x4_reinterpret_f32x4(s), sign))
}

/** The cosine of each, in radians: as `sin4`. */
export function cos4(v: f32x4): f32x4 {
  const size = f32x4_abs(v)
  const k = f32x4_floor(f32x4_mul(size, f32x4_splat(0.3183098861837907)))
  const turns = i32x4_add(i32x4_trunc_sat_f32x4(k), i32x4_splat(1))
  return sineLess(size, f32x4_add(k, f32x4_splat(0.5)), turns)
}

/** e to the power of each, within 1.1 of the last bit of a single. */
export function exp4(v: f32x4): f32x4 {
  const x = f32x4_min(f32x4_max(v, f32x4_splat(-104)), f32x4_splat(89))
  const k = f32x4_nearest(f32x4_mul(x, f32x4_splat(1.4426950408889634)))
  // ln 2 in two parts, so that `k` times the first is exact
  const from = f32x4_sub(x, f32x4_mul(k, f32x4_splat(0.693359375)))
  const r = f32x4_sub(from, f32x4_mul(k, f32x4_splat(-0.00021219444005469057)))
  return expOf(r, i32x4_trunc_sat_f32x4(k))
}

/** The natural logarithm of each, within one of the last bit of a single. */
export function log4(v: f32x4): f32x4 {
  const small = f32x4_lt(v, f32x4_splat(1.1754943508222875e-38))
  const x = f32x4_select(small, f32x4_mul(v, f32x4_splat(33554432)), v)
  // `x` is 2 ** n * (1 + f), with 1 + f from √½ to √2
  const bits = i32x4_add(i32x4_reinterpret_f32x4(x), i32x4_splat(0x4afb0d))
  const n = f32x4_sub(
    f32x4_convert_i32x4(i32x4_shr(bits, 23)),
    f32x4_select(small, f32x4_splat(152), f32x4_splat(127))
  )
  const m = f32x4_reinterpret_i32x4(
    i32x4_add(i32x4_and(bits, i32x4_splat(0x7fffff)), i32x4_splat(0x3f3504f3))
  )
  const f = f32x4_sub(m, f32x4_splat(1))
  const s = f32x4_div(f, f32x4_add(f32x4_splat(2), f))
  const z = f32x4_mul(s, s)
  let R = f32x4_add(
    f32x4_splat(0.39977536978404477),
    f32x4_mul(z, f32x4_splat(0.29871862300747154))
  )
  R = f32x4_mul(z, f32x4_add(f32x4_splat(0.6666677641512998), f32x4_mul(z, R)))
  const half = f32x4_mul(f32x4_mul(f, f), f32x4_splat(0.5))
  const part = f32x4_add(
    f32x4_mul(s, f32x4_add(half, R)),
    f32x4_mul(n, f32x4_splat(0.000009058000614459161))
  )
  const all = f32x4_sub(
    f32x4_mul(n, f32x4_splat(0.693138122558594)),
    f32x4_sub(f32x4_sub(half, part), f)
  )
  let result = f32x4_select(f32x4_lt(v, f32x4_splat(Infinity)), all, v)
  result = f32x4_select(f32x4_lt(v, f32x4_splat(0)), f32x4_splat(NaN), result)
  return f32x4_select(
    f32x4_eq(v, f32x4_splat(0)),
    f32x4_splat(-Infinity),
    result
  )
}

/** `y * (n + log2(m))`, of the first two, in doubles. `m` is from √½ to √2. */
function timesLog(m: f32x4, n: f32x4, y: f32x4): f64x2 {
  const f = f64x2_sub(f64x2_promote_low_f32x4(m), f64x2_splat(1))
  const s = f64x2_div(f, f64x2_add(f64x2_splat(2), f))
  const z = f64x2_mul(s, s)
  let R = f64x2_splat(0.1958420438058969)
  R = f64x2_add(f64x2_splat(0.22176184695425316), f64x2_mul(z, R))
  R = f64x2_add(f64x2_splat(0.28572109263609174), f64x2_mul(z, R))
  R = f64x2_add(f64x2_splat(0.3999999562073196), f64x2_mul(z, R))
  R = f64x2_add(f64x2_splat(0.6666666667580461), f64x2_mul(z, R))
  R = f64x2_mul(s, f64x2_add(f64x2_splat(2), f64x2_mul(z, R)))
  const log2 = f64x2_add(
    f64x2_promote_low_f32x4(n),
    f64x2_mul(R, f64x2_splat(1.4426950408889634))
  )
  const all = f64x2_mul(f64x2_promote_low_f32x4(y), log2)
  // as far as a single goes, and a little over
  return f64x2_min(f64x2_max(all, f64x2_splat(-160)), f64x2_splat(140))
}

/** Each of `x` to the power of each of `y`, within 1.1 of the last bit of a single. 0, `Infinity` and `NaN` as `Math.pow`. */
export function pow4(x: f32x4, y: f32x4): f32x4 {
  const infinity = f32x4_splat(Infinity)
  const zero = f32x4_splat(0)
  const size = f32x4_abs(x)
  const small = f32x4_lt(size, f32x4_splat(1.1754943508222875e-38))
  const a = f32x4_select(small, f32x4_mul(size, f32x4_splat(33554432)), size)
  const bits = i32x4_add(i32x4_reinterpret_f32x4(a), i32x4_splat(0x4afb0d))
  const n = f32x4_sub(
    f32x4_convert_i32x4(i32x4_shr(bits, 23)),
    f32x4_select(small, f32x4_splat(152), f32x4_splat(127))
  )
  const m = f32x4_reinterpret_i32x4(
    i32x4_add(i32x4_and(bits, i32x4_splat(0x7fffff)), i32x4_splat(0x3f3504f3))
  )

  // in doubles: what is wrong in the logarithm is multiplied by `y`
  const a1 = timesLog(m, n, y)
  const a2 = timesLog(
    f32x4_shuffle(m, m, 2, 3, 2, 3),
    f32x4_shuffle(n, n, 2, 3, 2, 3),
    f32x4_shuffle(y, y, 2, 3, 2, 3)
  )
  const k1 = f64x2_nearest(a1)
  const k2 = f64x2_nearest(a2)
  const ln2 = f64x2_splat(0.6931471805599453)
  const r1 = f32x4_demote_f64x2_zero(f64x2_mul(f64x2_sub(a1, k1), ln2))
  const r2 = f32x4_demote_f64x2_zero(f64x2_mul(f64x2_sub(a2, k2), ln2))
  const k = f32x4_shuffle(
    f32x4_demote_f64x2_zero(k1),
    f32x4_demote_f64x2_zero(k2),
    0,
    1,
    4,
    5
  )
  let result = expOf(
    f32x4_shuffle(r1, r2, 0, 1, 4, 5),
    i32x4_trunc_sat_f32x4(k)
  )

  // of 0, of Infinity and of NaN
  const way = f32x4_mul(
    y,
    f32x4_select(f32x4_eq(size, zero), f32x4_splat(-Infinity), size)
  )
  const end = f32x4_select(
    f32x4_gt(way, zero),
    infinity,
    f32x4_select(f32x4_lt(way, zero), zero, way)
  )
  result = f32x4_select(f32x4_eq(size, zero), end, result)
  result = f32x4_select(f32x4_lt(size, infinity), result, end)

  // of less than 0: minus that for an odd power, and nothing for a fraction
  const whole = f32x4_eq(f32x4_trunc(y), y)
  const halves = f32x4_mul(y, f32x4_splat(0.5))
  const even = f32x4_eq(f32x4_trunc(halves), halves)
  const none = i32x4_splat(0)
  const sign = i32x4_and(i32x4_reinterpret_f32x4(x), i32x4_splat(-2147483648))
  const flip = i32x4_select(even, none, i32x4_select(whole, sign, none))
  result = f32x4_reinterpret_i32x4(
    i32x4_xor(i32x4_reinterpret_f32x4(result), flip)
  )
  const fraction = f32x4_select(
    f32x4_gt(x, f32x4_splat(-Infinity)),
    f32x4_splat(NaN),
    result
  )
  result = f32x4_select(
    whole,
    result,
    f32x4_select(f32x4_lt(x, zero), fraction, result)
  )
  return f32x4_select(f32x4_eq(y, zero), f32x4_splat(1), result)
}

// ---- four singles, sooner and less close: shorter polynomials, and less care at the ends

const PI_HIGH = 3.140625 // π in two parts, and `k` times the first is exact
const PI_LOW = 0.0009676535897932

/** The sine of `v`, less `k` half turns, and the other way up for each. */
function quickSineLess(v: f32x4, k: f32x4, turns: i32x4): f32x4 {
  const near = f32x4_sub(v, f32x4_mul(k, f32x4_splat(PI_HIGH)))
  const r = f32x4_sub(near, f32x4_mul(k, f32x4_splat(PI_LOW)))
  const z = f32x4_mul(r, r)
  let s = f32x4_splat(-0.00018575423220783493)
  s = f32x4_add(f32x4_splat(0.008315430875818675), f32x4_mul(z, s))
  s = f32x4_add(f32x4_splat(-0.16665943552571313), f32x4_mul(z, s))
  s = f32x4_mul(r, f32x4_add(f32x4_splat(1), f32x4_mul(z, s)))
  s = f32x4_reinterpret_i32x4(
    i32x4_xor(i32x4_reinterpret_f32x4(s), i32x4_shl(turns, 31))
  )
  const fits = f32x4_le(f32x4_abs(v), f32x4_splat(102900))
  return f32x4_select(fits, s, f32x4_splat(NaN))
}

/** `sin4` in two thirds of the time, within 0.000002. It can be that much past 1. `NaN` past 102,900, as `sin4`. */
export function quickSin4(v: f32x4): f32x4 {
  const k = f32x4_nearest(f32x4_mul(v, f32x4_splat(0.3183098861837907)))
  return quickSineLess(v, k, i32x4_trunc_sat_f32x4(k))
}

/** `cos4` in two thirds of the time, as `quickSin4`. */
export function quickCos4(v: f32x4): f32x4 {
  const k = f32x4_floor(f32x4_mul(v, f32x4_splat(0.3183098861837907)))
  const turns = i32x4_add(i32x4_trunc_sat_f32x4(k), i32x4_splat(1))
  return quickSineLess(v, f32x4_add(k, f32x4_splat(0.5)), turns)
}

/** `e`, near 1, times 2 to the power `k`, where a single holds that in full. */
function raised(e: f32x4, k: f32x4): f32x4 {
  // `k` more in its exponent
  const more = i32x4_shl(i32x4_trunc_sat_f32x4(k), 23)
  return f32x4_reinterpret_i32x4(i32x4_add(i32x4_reinterpret_f32x4(e), more))
}

/** 2 to the power of each. What is less than 2 ** -126 is 0. */
function quickTwoTo(v: f32x4): f32x4 {
  const least = f32x4_splat(-126)
  const k = f32x4_nearest(v)
  const f = f32x4_sub(v, k)
  let e = f32x4_splat(0.0013264727239633903)
  e = f32x4_add(f32x4_splat(0.00967151263818932), f32x4_mul(f, e))
  e = f32x4_add(f32x4_splat(0.0555073374309927), f32x4_mul(f, e))
  e = f32x4_add(f32x4_splat(0.24022242085407733), f32x4_mul(f, e))
  e = f32x4_add(f32x4_splat(0.693146977599287), f32x4_mul(f, e))
  e = f32x4_add(f32x4_splat(1), f32x4_mul(f, e))
  const some = f32x4_select(
    f32x4_lt(v, f32x4_splat(128)),
    raised(e, k),
    f32x4_add(v, f32x4_splat(Infinity))
  )
  return f32x4_select(f32x4_lt(v, least), f32x4_splat(0), some)
}

/** The logarithm of each to base 2. Less than a single holds in full counts as 0. */
function quickLog2(v: f32x4): f32x4 {
  // `v` is 2 ** n * (1 + f), with 1 + f from √½ to √2
  const bits = i32x4_add(i32x4_reinterpret_f32x4(v), i32x4_splat(0x4afb0d))
  const n = f32x4_convert_i32x4(
    i32x4_sub(i32x4_shr(bits, 23), i32x4_splat(127))
  )
  const m = f32x4_reinterpret_i32x4(
    i32x4_add(i32x4_and(bits, i32x4_splat(0x7fffff)), i32x4_splat(0x3f3504f3))
  )
  const f = f32x4_sub(m, f32x4_splat(1))
  const s = f32x4_div(f, f32x4_add(f, f32x4_splat(2)))
  const z = f32x4_mul(s, s)
  let R = f32x4_splat(0.5957967070835815)
  R = f32x4_add(f32x4_splat(0.961587856846071), f32x4_mul(z, R))
  R = f32x4_add(f32x4_splat(2.885390425957383), f32x4_mul(z, R))
  const all = f32x4_add(n, f32x4_mul(s, R))
  const end = f32x4_select(
    f32x4_ge(v, f32x4_splat(0)),
    f32x4_splat(-Infinity),
    f32x4_splat(NaN)
  )
  const some = f32x4_ge(v, f32x4_splat(1.1754943508222875e-38))
  const finite = f32x4_select(f32x4_lt(v, f32x4_splat(Infinity)), all, v)
  return f32x4_select(some, finite, end)
}

/** `exp4` in three quarters of the time, within 0.0000002 of its size. An answer less than 2 ** -126 is 0. */
export function quickExp4(v: f32x4): f32x4 {
  const least = f32x4_splat(-87.33654)
  const k = f32x4_nearest(f32x4_mul(v, f32x4_splat(1.4426950408889634)))
  // ln 2 in two parts, so that `k` times the first is exact
  const near = f32x4_sub(v, f32x4_mul(k, f32x4_splat(0.693359375)))
  const r = f32x4_sub(near, f32x4_mul(k, f32x4_splat(-0.00021219444005469057)))
  let e = f32x4_splat(0.008290314741922445)
  e = f32x4_add(f32x4_splat(0.04189792929045535), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.16667636194343322), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.49999149530775117), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.9999997071896648), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(1), f32x4_mul(r, e))
  const some = f32x4_select(
    f32x4_gt(v, f32x4_splat(88.72283)),
    f32x4_splat(Infinity),
    raised(e, k)
  )
  return f32x4_select(f32x4_lt(v, least), f32x4_splat(0), some)
}

/** `log4` in little over half the time, within 0.0000004 of its size. Less than 2 ** -126 counts as 0. */
export function quickLog4(v: f32x4): f32x4 {
  return f32x4_mul(quickLog2(v), f32x4_splat(0.6931471805599453))
}

/**
 * `pow4` in under half the time, for `x` from 0 up: below 0 it is `NaN`, for whole powers too. Within 0.000003 of its size
 * from 0.001 to 1000, and within 0.00004 anywhere. Less than 2 ** -126 counts as 0, of `x` and of the answer.
 */
export function quickPow4(x: f32x4, y: f32x4): f32x4 {
  const result = quickTwoTo(f32x4_mul(y, quickLog2(x)))
  return f32x4_select(f32x4_eq(y, f32x4_splat(0)), f32x4_splat(1), result)
}
