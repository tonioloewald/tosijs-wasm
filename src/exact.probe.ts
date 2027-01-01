/**
 * Sine, cosine and tangent and their inverses, exp, log and power with 320 bits after the point, in whole numbers, to say how far off an answer is.
 * `Math`'s own are off by up to a bit as well, and by another bit in another engine. For the tests: it isn't shipped.
 */
const P = 320n
const ONE = 1n << P

const abs = (n: bigint) => (n < 0n ? -n : n)
// (not `>> P`: that makes -1 of any small negative number, and the series below would never end)
const times = (a: bigint, b: bigint) => (a * b) / ONE
const shift = (n: bigint, by: bigint) => (by < 0n ? n >> -by : n << by)
const near = (a: bigint, b: bigint) => {
  // a / b to the nearest whole number
  const twice = 2n * a + b
  const q = twice / (2n * b)
  return twice % (2n * b) < 0n ? q - 1n : q
}

/** A double is `m * 2 ** e`. */
function parts(x: number): [bigint, bigint] {
  const view = new DataView(new ArrayBuffer(8))
  view.setFloat64(0, x)
  const bits = view.getBigUint64(0)
  const e = (bits >> 52n) & 0x7ffn
  const m = (bits & 0xfffffffffffffn) | (e ? 1n << 52n : 0n)
  return [x < 0 ? -m : m, (e || 1n) - 1075n]
}
const fixed = (x: number) => {
  const [m, e] = parts(x)
  return shift(m, P + e)
}

const inverse = (n: bigint, sign: bigint) => {
  // atan(1 / n), or atanh where the sign is 1
  let term = ONE / n
  let sum = term
  for (let k = 3n, s = sign; term; k += 2n, s *= sign)
    sum += (s * (term /= n * n)) / k
  return sum
}
const PI = 4n * (4n * inverse(5n, -1n) - inverse(239n, -1n))
const LN2 = 2n * inverse(3n, 1n)

/**
 * The doubles nearest to the end of a quarter turn: of the sine or the cosine of one, little is left but what others
 * lost. One or two for each power of 2 up to 2 ** 53, from the continued fraction of π / 2.
 */
export function quarterTurns(): number[] {
  const found: number[] = []
  for (let e = -52; e <= 0; e++) {
    // m / k nearest to π / 2 ** (e + 1), where m is a whole number of 53 bits
    let [a, b] = [PI << 52n, ONE << BigInt(e + 53)]
    let [m, k] = [1n, 0n]
    let [m0, k0] = [0n, 1n]
    while (b) {
      const q = a / b
      ;[a, b] = [b, a % b]
      ;[m, m0] = [q * m + m0, m]
      ;[k, k0] = [q * k + k0, k]
      if (m >= 1n << 53n) break
      if (m >= 1n << 46n) found.push(Number(m) * 2 ** e)
    }
  }
  return found
}

/** What a function gives is `value / 2 ** 320 * 2 ** scale`. */
type Exact = [value: bigint, scale: bigint]

function sine(x: bigint): bigint {
  const turns = near(x, PI)
  const r = x - turns * PI
  const z = times(r, r)
  let term = r
  let sum = r
  for (let k = 2n; term; k += 2n) sum += term = -times(term, z) / (k * (k + 1n))
  return turns % 2n ? -sum : sum
}
const root = (n: bigint): bigint => {
  if (n < 2n) return n
  let x = 1n << (BigInt(n.toString(2).length + 1) / 2n)
  for (;;) {
    const next = (x + n / x) / 2n
    if (next >= x) return x
    x = next
  }
}
/** The angle of a direction, whose two parts are in the same units, whatever those are. */
function angleOf(y: bigint, x: bigint): Exact {
  if (y < 0n) {
    const [value, scale] = angleOf(-y, x)
    return [-value, scale]
  }
  if (x <= 0n) {
    const [value, scale] = angleOf(-x, y)
    return [PI / 2n + shift(value, scale), 0n]
  }
  if (y > x) {
    const [value, scale] = angleOf(x, y)
    return [PI / 2n - shift(value, scale), 0n]
  }
  // so small that it is its own tangent, to 200 bits
  const gap = BigInt(x.toString(2).length - y.toString(2).length)
  if (gap > 100n) return [(y << (P + gap)) / x, -gap]
  let t = (y << P) / x
  // half the angle, four times
  for (let k = 0; k < 4; k++) t = (t << P) / (ONE + root((ONE << P) + t * t))
  const z = times(t, t)
  let term = t
  let sum = t
  for (let k = 3n; term; k += 2n) sum += (term = -times(term, z)) / k
  return [16n * sum, 0n]
}
/** Two doubles in the same units. */
function together(y: number, x: number): [bigint, bigint] {
  const [[a, d], [b, e]] = [parts(y), parts(x)]
  const least = d < e ? d : e
  return [a << (d - least), b << (e - least)]
}
/** The other side of a right angle whose longest side is 1. */
const side = (x: bigint) => root((ONE << P) - x * x)

function expOf(x: bigint): Exact {
  const k = near(x, LN2)
  const r = x - k * LN2
  let term = ONE
  let sum = ONE
  for (let n = 1n; term; n++) sum += term = times(term, r) / n
  return [sum, k]
}
function logOf(x: number): bigint {
  const [m, e] = parts(x)
  const size = BigInt(m.toString(2).length)
  const y = m << (P - size) // from a half to 1
  const s = ((y - ONE) << P) / (y + ONE)
  const z = times(s, s)
  let term = s
  let sum = s
  for (let k = 3n; term; k += 2n) sum += (term = times(term, z)) / k
  return 2n * sum + (size + e) * LN2
}

export const exact: Record<string, (x: number, y: number) => Exact> = {
  sin: (x) => [sine(fixed(x)), 0n],
  cos: (x) => [sine(fixed(x) + PI / 2n), 0n],
  tan: (x) => [(sine(fixed(x)) << P) / sine(fixed(x) + PI / 2n), 0n],
  atan: (x) => angleOf(...together(x, 1)),
  atan2: (y, x) => angleOf(...together(y, x)),
  asin: (x) => angleOf(fixed(x), side(fixed(x))),
  acos: (x) => angleOf(side(fixed(x)), fixed(x)),
  exp: (x) => expOf(fixed(x)),
  log: (x) => [logOf(x), 0n],
  pow: (x, y) => {
    const [m, e] = parts(y)
    return expOf(shift(m * logOf(x), e))
  },
}

/** How far `got` is from the exact answer, in units of the last place of a double, or of a single. */
export function off(
  name: string,
  got: number,
  x: number,
  y = 0,
  { bits = 53n, least = -1074n } = {}
): number {
  const [value, scale] = exact[name](x, y)
  const [m, e] = parts(got)
  const top = BigInt(abs(value).toString(2).length) - P + scale
  const last = top - bits > least ? top - bits : least
  // both as `n / 2 ** 320 * 2 ** scale`
  const difference = abs(shift(m, e + P - scale) - value)
  return Number((difference << 30n) / shift(1n, last + P - scale)) / 2 ** 30
}
/** Of a single. */
export const SINGLE = { bits: 24n, least: -149n }
