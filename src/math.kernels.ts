/**
 * What `Math` has and WebAssembly doesn't, for other kernels: `sin`, `cos`, `tan`, `atan`, `atan2`, `asin`, `acos`, `exp`,
 * `log` and `pow`, of a double, and with a 4 at the end, of four singles together. (`atan2x4`, for `atan2`.)
 *
 *     import { sin, sin4 } from 'tosijs-wasm/math.kernels'
 *
 * JavaScript doesn't say how close its own have to be, and engines differ in the last bit, so these have names of their
 * own, and each says how close it is. src/math.test.ts holds them to it.
 *
 * The methods of those of a double, and their constants, are from FDLIBM, whose notice is:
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

// π / 2 in two parts. The first has 33 bits, so that so many of it are exact
const HALF_PI_HIGH = 1.5707963267341256
const HALF_PI_LOW = 6.077100506506192e-11

function asPair(a: f64, b: f64): f64x2 {
  return f64x2_replace_lane(f64x2_splat(a), 1, b)
}
/** Takes `x` from a pair, whose sum is the number: what the first can't hold is in the second. */
function less(pair: f64x2, x: f64): f64x2 {
  const a = f64x2_extract_lane(pair, 0)
  const sum = a - x
  const b = sum - a
  const rest = f64x2_extract_lane(pair, 1) + (a - (sum - b) - (x + b))
  const all = sum + rest
  return asPair(all, rest - (all - sum))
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

/** How many quarter turns there are in `x`, to the nearest. `NaN` if `x` is too large. */
function turnsIn(x: f64): f64 {
  const near = Math.floor(x * 0.6366197723675814 + 0.5)
  if (Math.abs(x) < 1647099) return near
  // past this a double doesn't tell even and odd numbers apart. (And so for NaN)
  if (!(Math.abs(x) <= 9007199254740992)) return NaN
  let n = near
  let left = lessTurns(asPair(x, 0), n)
  // `n` is rounded twice, so it can be one off, or two
  while (Math.abs(f64x2_extract_lane(left, 0)) > 0.7853981633974484) {
    const one = f64x2_extract_lane(left, 0) > 0 ? 1 : -1
    n += one
    left = lessTurns(left, one)
  }
  return n
}

/**
 * What is left of `x` without `n` quarter turns, as a pair.
 *
 * @license
 * From FDLIBM:
 * Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 * is preserved.
 */
function leftOf(x: f64, n: f64): f64x2 {
  const size = Math.abs(x)
  if (!(size < 1647099)) return lessTurns(asPair(x, 0), n)
  let from = x - n * HALF_PI_HIGH
  let part = n * HALF_PI_LOW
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
  return asPair(r, from - r - part)
}

/** `turned`, where it takes more care. */
function turnedFar(x: f64, more: i32): f64 {
  const n = turnsIn(x)
  if (n !== n) return NaN
  const left = leftOf(x, n)
  const turns = Math.trunc(n - 4 * Math.floor(n * 0.25)) + more
  return sineOf(f64x2_extract_lane(left, 0), f64x2_extract_lane(left, 1), turns)
}
/** The sine of `x` and so many quarter turns more. */
function turned(x: f64, more: i32): f64 {
  const n = Math.floor(x * 0.6366197723675814 + 0.5)
  const from = x - n * HALF_PI_HIGH
  const part = n * HALF_PI_LOW
  const r = from - part
  const size = Math.abs(x)
  if (!(size < 1647099) || Math.abs(r) < size * 1e-7) return turnedFar(x, more)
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

/**
 * The tangent of `r` and `rest` together, from -π / 4 to π / 4, or -1 / that where `odd`.
 *
 * @license
 * From FDLIBM:
 * Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 * is preserved.
 */
function tangentOf(r: f64, rest: f64, odd: i32): f64 {
  // Everything is worked out, and then chosen from: a wrong guess at which is needed would cost more.
  // Near an eighth of a turn it goes by way of what is left to it
  const wide = Math.abs(r) >= 0.6744
  const sign = r < 0 ? -1.0 : 1.0
  const gap =
    0.7853981633974483 - sign * r + (3.061616997868383e-17 - sign * rest)
  const x = wide ? gap : r
  const y = wide ? 0 : rest
  const z = x * x
  const w = z * z
  const odds =
    0.13333333333320124 +
    w *
      (0.021869488294859542 +
        w *
          (0.0035920791075913124 +
            w *
              (0.0005880412408202641 +
                w * (0.00007817944429395571 + w * -0.000018558637485527546))))
  const evens =
    z *
    (0.05396825397622605 +
      w *
        (0.0088632398235993 +
          w *
            (0.0014562094543252903 +
              w *
                (0.0002464631348184699 +
                  w * (0.00007140724913826082 + w * 0.000025907305186363313)))))
  const s = z * x
  const more = y + z * (s * (odds + evens) + y) + 0.3333333333333341 * s
  const t = x + more
  const one = odd ? -1.0 : 1.0
  const top = wide ? t * t : -1
  const q = top / (wide ? t + one : t)
  const last = sign * (one - 2 * (x - (q - more)))
  // -1 / t alone would be two bits off
  const t1 = first(t)
  const q1 = first(q)
  const inverse = q1 + q * (1 + q1 * t1 + q1 * (more - (t1 - x)))
  const some = odd ? inverse : t
  return wide ? last : some
}

/** `tan`, where it takes more care. */
function tanFar(x: f64): f64 {
  if (x === 0) return x // -0 too
  const n = turnsIn(x)
  if (n !== n) return NaN
  const left = leftOf(x, n)
  const odd = n - 2 * Math.floor(n * 0.5) !== 0
  return tangentOf(
    f64x2_extract_lane(left, 0),
    f64x2_extract_lane(left, 1),
    odd ? 1 : 0
  )
}
/** The tangent of `x`, in radians, within one of the last bit. `NaN` beyond 2 ** 53, as `sin`. */
export function tan(x: f64): f64 {
  // as `turned`, and written out again because a call takes time
  const n = Math.floor(x * 0.6366197723675814 + 0.5)
  const from = x - n * HALF_PI_HIGH
  const part = n * HALF_PI_LOW
  const r = from - part
  const size = Math.abs(x)
  if (!(size < 1647099) || Math.abs(r) <= size * 1e-7) return tanFar(x)
  return tangentOf(r, from - r - part, Math.trunc(n) & 1)
}

// ---- and back to the angle

/**
 * The angle from 0 to π / 2 whose tangent is `up / along`. Neither is less than 0, and `along` is not Infinity.
 *
 * @license
 * From FDLIBM:
 * Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 * is preserved.
 */
function angleOf(up: f64, along: f64): f64 {
  // from an angle near it, whose tangent is 0, 0.5, 1, 1.5 or Infinity. Without a branch, as in `tangentOf`
  const a = up >= 0.4375 * along
  const b = up >= 0.6875 * along
  const c = up >= 1.1875 * along
  const far = up >= 2.4375 * along
  let slope = a ? 0.5 : 0.0
  slope = b ? 1 : slope
  slope = c ? 1.5 : slope
  const top = far ? -along : up - slope * along
  const t = top / (far ? up : along + slope * up)
  // that angle, and what its double lacks
  let angle = a ? 0.4636476090008061 : 0.0
  angle = b ? 0.7853981633974483 : angle
  angle = c ? 0.982793723247329 : angle
  angle = far ? 1.5707963267948966 : angle
  let rest = a ? 2.2698777452961687e-17 : 0.0
  rest = b ? 3.061616997868383e-17 : rest
  rest = c ? 1.3903311031230998e-17 : rest
  rest = far ? 6.123233995736766e-17 : rest
  const z = t * t
  const w = z * z
  const evens =
    z *
    (0.3333333333333293 +
      w *
        (0.14285714272503466 +
          w *
            (0.09090887133436507 +
              w *
                (0.06661073137387531 +
                  w * (0.049768779946159324 + w * 0.016285820115365782)))))
  const odds =
    w *
    (-0.19999999999876483 +
      w *
        (-0.11111110405462356 +
          w *
            (-0.0769187620504483 +
              w * (-0.058335701337905735 + w * -0.036531572744216916))))
  return angle - (t * (evens + odds) - rest - t)
}

/** The angle whose tangent is `x`, within one of the last bit. */
export function atan(x: f64): f64 {
  const angle = angleOf(Math.abs(x), 1)
  return high(x) < 0 ? -angle : angle
}

/** The angle of the point `x`, `y`, from -π to π, within 1.6 of the last bit. `y` is first, as for `Math.atan2`. */
export function atan2(y: f64, x: f64): f64 {
  let up = Math.abs(y)
  let along = Math.abs(x)
  const most = Math.max(up, along)
  if (!(most < 1e300 && most > 1e-290)) {
    if (most === Infinity) {
      up = up === most ? 1 : 0
      along = along === most ? 1 : 0
    } else {
      // to where a product is a number, and has all its digits
      const by = most < 1 ? 1.2676506002282294e30 : 7.888609052210118e-31
      up *= by
      along = most === 0 ? 1 : along * by
    }
  }
  const angle = angleOf(up, along)
  const left = 3.141592653589793 - (angle - 1.2246467991473532e-16)
  const turned = high(x) < 0 ? left : angle
  return high(y) < 0 ? -turned : turned
}

/**
 * What `asin(s) / s` has more than 1, for a square of up to a quarter.
 *
 * @license
 * From FDLIBM:
 * Copyright (C) 1993, 2004 by Sun Microsystems, Inc. All rights reserved.
 * Developed at SunSoft, a Sun Microsystems, Inc. business.
 * Permission to use, copy, modify, and distribute this software is freely granted, provided that this notice
 * is preserved.
 */
function arcMore(z: f64): f64 {
  return (
    (z *
      (0.16666666666666666 +
        z *
          (-0.3255658186224009 +
            z *
              (0.20121253213486293 +
                z *
                  (-0.04005553450067941 +
                    z *
                      (0.0007915349942898145 +
                        z * 0.00003479331075960212)))))) /
    (1 +
      z *
        (-2.403394911734414 +
          z *
            (2.0209457602335057 +
              z * (-0.6882839716054533 + z * 0.07703815055590194))))
  )
}
/** The root of `z`: what its first 21 bits leave out. */
function rootRest(z: f64, root: f64, start: f64): f64 {
  return (z - start * start) / (root + start)
}

/** The angle whose sine is `x`, within one of the last bit. `NaN` past 1. */
export function asin(x: f64): f64 {
  const size = Math.abs(x)
  const half = (1 - size) * 0.5
  const s = Math.sqrt(half)
  let angle = 0.0
  if (size >= 0.975) {
    const all = s + s * arcMore(half)
    angle = 1.5707963267948966 - (2 * all - 6.123233995736766e-17)
  } else {
    // from half of what is left to a quarter turn, or as it is. Without a branch, as in `tangentOf`
    const far = size >= 0.5
    const square = size * size
    const more = arcMore(far ? half : square)
    const near = size + size * more
    const start = first(s)
    const rest = 6.123233995736766e-17 - 2 * rootRest(half, s, start)
    const p = 2 * s * more - rest
    const all = 0.7853981633974483 - (p - (0.7853981633974483 - 2 * start))
    angle = far ? all : near
  }
  return high(x) < 0 ? -angle : angle
}

/** The angle whose cosine is `x`, from 0 to π, within one of the last bit. `NaN` past 1. */
export function acos(x: f64): f64 {
  if (x === 1) return 0
  // as in `asin`
  const size = Math.abs(x)
  const far = size >= 0.5
  const half = (1 - size) * 0.5
  const square = size * size
  const more = arcMore(far ? half : square)
  const near = 1.5707963267948966 - (x - (6.123233995736766e-17 - x * more))
  const s = Math.sqrt(half)
  const start = first(s)
  const right = 2 * (start + (more * s + rootRest(half, s, start)))
  const left = 3.141592653589793 - 2 * (s + (more * s - 6.123233995736766e-17))
  const some = x < 0 ? left : right
  return far ? some : near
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

/** e to the power `r`, from -0.35 to 0.35. */
function expNear(r: f32x4): f32x4 {
  let e = f32x4_splat(0.001395060236805405)
  e = f32x4_add(f32x4_splat(0.008368953504343853), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.04166620413765707), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.16666518306107764), f32x4_mul(r, e))
  e = f32x4_add(f32x4_splat(0.500000009570114), f32x4_mul(r, e))
  return f32x4_add(f32x4_splat(1), f32x4_add(r, f32x4_mul(f32x4_mul(r, r), e)))
}

/** The same, times 2 to the power `n`. */
function expOf(r: f32x4, n: i32x4): f32x4 {
  // in two steps, because 2 ** n alone may be past what a single holds
  const half = i32x4_shr(n, 1)
  return f32x4_mul(
    f32x4_mul(expNear(r), twoTo(half)),
    twoTo(i32x4_sub(n, half))
  )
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

const SIGN = -2147483648

function signOf(v: f32x4): i32x4 {
  return i32x4_and(i32x4_reinterpret_f32x4(v), i32x4_splat(SIGN))
}
function signWhere(mask: mask32x4): i32x4 {
  return i32x4_select(mask, i32x4_splat(SIGN), i32x4_splat(0))
}
/** Whether it is less than 0, or -0. */
function isLeft(v: f32x4): mask32x4 {
  return i32x4_lt(i32x4_reinterpret_f32x4(v), i32x4_splat(0))
}
/** The other way up where `signs` has its top bit. */
function flipped(v: f32x4, signs: i32x4): f32x4 {
  return f32x4_reinterpret_i32x4(i32x4_xor(i32x4_reinterpret_f32x4(v), signs))
}

/** The tangent of each, in radians, within 0.0000003 of its size. `NaN` beyond 102900, as `sin4`. */
export function tan4(v: f32x4): f32x4 {
  const size = f32x4_abs(v)
  const k = f32x4_nearest(f32x4_mul(size, f32x4_splat(0.6366197723675814)))
  // π / 2 in parts of 8 bits, and two parts more than a sine needs: near the end of a turn all that counts is what is left
  let r = f32x4_sub(size, f32x4_mul(k, f32x4_splat(1.5703125)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(0.000484466552734375)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(-6.407499313354492e-7)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(9.89530235528946e-10)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(2.5579538487363607e-12)))
  r = f32x4_sub(r, f32x4_mul(k, f32x4_splat(5.390302953474238e-15)))
  const z = f32x4_mul(r, r)
  let t = f32x4_splat(0.009386650389875309)
  t = f32x4_add(f32x4_splat(0.003117838073760796), f32x4_mul(z, t))
  t = f32x4_add(f32x4_splat(0.02443141687546069), f32x4_mul(z, t))
  t = f32x4_add(f32x4_splat(0.053410927333465176), f32x4_mul(z, t))
  t = f32x4_add(f32x4_splat(0.1333880359914903), f32x4_mul(z, t))
  t = f32x4_add(f32x4_splat(0.3333315669639144), f32x4_mul(z, t))
  t = f32x4_add(r, f32x4_mul(f32x4_mul(r, z), t))
  // after an odd number of quarter turns it is -1 / t
  const turns = i32x4_shl(i32x4_trunc_sat_f32x4(k), 31)
  const odd = i32x4_lt(turns, i32x4_splat(0))
  const over = f32x4_select(odd, f32x4_splat(-1), t)
  t = f32x4_div(over, f32x4_select(odd, t, f32x4_splat(1)))
  const fits = f32x4_le(size, f32x4_splat(102900))
  return f32x4_select(fits, flipped(t, signOf(v)), f32x4_splat(NaN))
}

/** `base`, which is 0, π / 2 or π, and `r` more. */
function from(base: f32x4, r: f32x4): f32x4 {
  // with what a single leaves out of π
  return f32x4_add(
    base,
    f32x4_add(r, f32x4_mul(base, f32x4_splat(-2.7827534e-8)))
  )
}

/** The angle of the point `x`, `y` of each, from -π to π, within 0.00000025. `y` is first, as for `Math.atan2`. */
export function atan2x4(y: f32x4, x: f32x4): f32x4 {
  const up = f32x4_abs(y)
  const along = f32x4_abs(x)
  const least = f32x4_min(up, along)
  // two zeros, and two of Infinity, have no quotient. (The least a single holds changes nothing but a 0)
  const most = f32x4_max(f32x4_max(up, along), f32x4_splat(1e-45))
  const q = f32x4_select(
    f32x4_eq(least, most),
    f32x4_splat(1),
    f32x4_div(least, most)
  )
  const z = f32x4_mul(q, q)
  let r = f32x4_splat(0.0029206929395982724)
  r = f32x4_add(f32x4_splat(-0.01636793073785565), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(0.04321186505898802), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(-0.07552214623273698), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(0.10666004783992826), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(-0.14211055336564535), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(0.19993772837078602), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(-0.33333152736075944), f32x4_mul(z, r))
  r = f32x4_add(q, f32x4_mul(f32x4_mul(q, z), r))
  const steep = f32x4_gt(up, along)
  const left = isLeft(x)
  const base = f32x4_select(
    steep,
    f32x4_splat(1.5707963267948966),
    f32x4_select(left, f32x4_splat(3.141592653589793), f32x4_splat(0))
  )
  const back = i32x4_xor(signWhere(steep), signOf(x))
  return flipped(from(base, flipped(r, back)), signOf(y))
}

/** The angle whose tangent is each, within 0.00000015. */
export function atan4(v: f32x4): f32x4 {
  return atan2x4(v, f32x4_splat(1))
}

/** The angle whose sine is `s`, up to 0.71. `z` is its square. */
function arc(s: f32x4, z: f32x4): f32x4 {
  let r = f32x4_splat(0.0421663088122527)
  r = f32x4_add(f32x4_splat(0.02417951451173459), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(0.045470375980589825), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(0.07495297643052824), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(0.16666752482010375), f32x4_mul(z, r))
  return f32x4_add(s, f32x4_mul(f32x4_mul(s, z), r))
}
/** Half of what `size` lacks of 1: the square of the sine of half the angle. */
function halfway(size: f32x4): f32x4 {
  return f32x4_mul(f32x4_sub(f32x4_splat(1), size), f32x4_splat(0.5))
}

/** The angle whose sine is each, within 0.00000015. `NaN` past 1. */
export function asin4(v: f32x4): f32x4 {
  const size = f32x4_abs(v)
  const far = f32x4_gt(size, f32x4_splat(0.5))
  const z = f32x4_select(far, halfway(size), f32x4_mul(size, size))
  const r = arc(f32x4_select(far, f32x4_sqrt(z), size), z)
  const rest = from(
    f32x4_splat(1.5707963267948966),
    f32x4_mul(r, f32x4_splat(-2))
  )
  return flipped(f32x4_select(far, rest, r), signOf(v))
}

/** The angle whose cosine is each, from 0 to π, within 0.00000025. `NaN` past 1. */
export function acos4(v: f32x4): f32x4 {
  const size = f32x4_abs(v)
  const far = f32x4_gt(size, f32x4_splat(0.5))
  const z = f32x4_select(far, halfway(size), f32x4_mul(size, size))
  const r = arc(f32x4_select(far, f32x4_sqrt(z), size), z)
  const left = isLeft(v)
  const base = f32x4_select(
    far,
    f32x4_select(left, f32x4_splat(3.141592653589793), f32x4_splat(0)),
    f32x4_splat(1.5707963267948966)
  )
  const more = f32x4_select(far, f32x4_add(r, r), r)
  const back = i32x4_xor(
    signWhere(far),
    i32x4_xor(signOf(v), i32x4_splat(SIGN))
  )
  return from(base, flipped(more, back))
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
  const wide = f64x2_promote_low_f32x4(m)
  const one = f64x2_splat(1)
  const s = f64x2_div(f64x2_sub(wide, one), f64x2_add(wide, one))
  const z = f64x2_mul(s, s)
  // the polynomial that is nearest to log2(m) / s: what it lacks is less than 2 ** -37 of that
  let R = f64x2_splat(0.34072809939265486)
  R = f64x2_add(f64x2_splat(0.41167282190761967), f64x2_mul(z, R))
  R = f64x2_add(f64x2_splat(0.5770835833488158), f64x2_mul(z, R))
  R = f64x2_add(f64x2_splat(0.9617966733497655), f64x2_mul(z, R))
  R = f64x2_add(f64x2_splat(2.8853900817900797), f64x2_mul(z, R))
  return f64x2_mul(
    f64x2_promote_low_f32x4(y),
    f64x2_add(f64x2_promote_low_f32x4(n), f64x2_mul(s, R))
  )
}

/** Of two pairs, as singles. */
function together(a: f64x2, b: f64x2): f32x4 {
  const first = f32x4_demote_f64x2_zero(a)
  return f32x4_shuffle(first, f32x4_demote_f64x2_zero(b), 0, 1, 4, 5)
}

/** What is left of `a` after the whole number `k`, times ln 2. */
function leftTimesLn2(a: f64x2, k: f64x2): f64x2 {
  return f64x2_mul(f64x2_sub(a, k), f64x2_splat(0.6931471805599453))
}

/** As far as the power of a single goes, and a little over. */
function within(a: f64x2): f64x2 {
  return f64x2_min(f64x2_max(a, f64x2_splat(-160)), f64x2_splat(140))
}

/** `pow4` of any `x` and `y`. `p1` and `p2` are `y` times the logarithm of `x` without its sign. */
function powAny(x: f32x4, y: f32x4, p1: f64x2, p2: f64x2): f32x4 {
  const infinity = f32x4_splat(Infinity)
  const zero = f32x4_splat(0)
  const size = f32x4_abs(x)
  const a1 = within(p1)
  const a2 = within(p2)
  const k1 = f64x2_nearest(a1)
  const k2 = f64x2_nearest(a2)
  let result = expOf(
    together(leftTimesLn2(a1, k1), leftTimesLn2(a2, k2)),
    i32x4_trunc_sat_f32x4(together(k1, k2))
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

/** Each of `x` to the power of each of `y`, within 1.1 of the last bit of a single. 0, `Infinity` and `NaN` as `Math.pow`. */
export function pow4(x: f32x4, y: f32x4): f32x4 {
  const infinity = f32x4_splat(Infinity)
  const zero = f32x4_splat(0)
  const size = f32x4_abs(x)
  const small = f32x4_lt(size, f32x4_splat(1.1754943508222875e-38))
  const a = f32x4_select(small, f32x4_mul(size, f32x4_splat(33554432)), size)
  const bits = i32x4_add(i32x4_reinterpret_f32x4(a), i32x4_splat(0x4afb0d))
  const less = f32x4_select(small, f32x4_splat(152), f32x4_splat(127))
  // the logarithm of 0 is -Infinity
  const n = f32x4_sub(
    f32x4_convert_i32x4(i32x4_shr(bits, 23)),
    f32x4_select(f32x4_eq(x, zero), infinity, less)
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
  const k = together(k1, k2)

  // Nearly always every `x` is a number from 0 up, and every answer is one that a single holds in full, or far outside
  // what it holds. The sign of `rest` is set where one isn't: then it takes longer.
  const far = f32x4_gt(f32x4_abs(k), f32x4_splat(150))
  const power = i32x4_reinterpret_f32x4(f32x4_abs(f32x4_select(far, zero, k)))
  const own = i32x4_reinterpret_f32x4(x)
  const rest = i32x4_or(
    i32x4_or(own, i32x4_sub(i32x4_splat(0x7f7fffff), own)),
    i32x4_sub(i32x4_splat(0x42fa0000), power) // 125, and no NaN
  )
  if (i32x4_any_true(i32x4_lt(rest, i32x4_splat(0))))
    return powAny(x, y, a1, a2)

  const e = expNear(together(leftTimesLn2(a1, k1), leftTimesLn2(a2, k2)))
  return f32x4_select(
    far,
    f32x4_max(zero, f32x4_mul(k, infinity)),
    raised(e, k)
  )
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

/** `sin4` in two thirds of the time, within 0.000002. It can be that much past 1, and -0 gives 0. `NaN` past 102,900, as `sin4`. */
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
 * `pow4` in half the time, for `x` from 0 up: below 0 it is `NaN`, for whole powers too. Within 0.000003 of its size
 * from 0.001 to 1000, and within 0.00004 anywhere. Less than 2 ** -126 counts as 0, of `x` and of the answer.
 */
export function quickPow4(x: f32x4, y: f32x4): f32x4 {
  const result = quickTwoTo(f32x4_mul(y, quickLog2(x)))
  return f32x4_select(f32x4_eq(y, f32x4_splat(0)), f32x4_splat(1), result)
}

/**
 * `atan2x4` in two thirds of the time, within 0.000005. It takes -0 for 0, and two of `Infinity` give `NaN`.
 */
export function quickAtan2x4(y: f32x4, x: f32x4): f32x4 {
  const up = f32x4_abs(y)
  const along = f32x4_abs(x)
  // the least a single holds changes nothing but a 0
  const most = f32x4_max(f32x4_max(up, along), f32x4_splat(1e-45))
  const q = f32x4_div(f32x4_min(up, along), most)
  const z = f32x4_mul(q, q)
  let r = f32x4_splat(-0.013955098923701253)
  r = f32x4_add(f32x4_splat(0.05877025015318057), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(-0.12251500931260371), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(0.19618309286637894), f32x4_mul(z, r))
  r = f32x4_add(f32x4_splat(-0.3330890002511158), f32x4_mul(z, r))
  r = f32x4_add(q, f32x4_mul(f32x4_mul(q, z), r))
  const steep = f32x4_sub(f32x4_splat(1.5707963267948966), r)
  r = f32x4_select(f32x4_gt(up, along), steep, r)
  const left = f32x4_sub(f32x4_splat(3.141592653589793), r)
  r = f32x4_select(f32x4_lt(x, f32x4_splat(0)), left, r)
  return flipped(r, signOf(y))
}
