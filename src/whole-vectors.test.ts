/** `i32x4`, four whole numbers together: each operation gives what JavaScript gives for each of the four. */
import { describe, expect, it } from 'bun:test'
import { loadFile, loadWith } from './kernels.probe'
import { readKernels, writeModule } from './index'

const whyNot = (text: string): string => {
  try {
    const { kernels, options } = readKernels(text, 'a.kernels.ts')
    writeModule(kernels, options)
  } catch (e: any) {
    return e.message
  }
  throw new Error('it was taken')
}

// every pair of these is tried
const WHOLE = [
  0,
  1,
  -1,
  2,
  7,
  -8,
  31,
  33,
  65535,
  65536,
  -65537,
  2 ** 31 - 1,
  -(2 ** 31),
  0x12345678,
]
const pairs = WHOLE.flatMap((a) => WHOLE.map((b) => [a, b] as const))
const four = (at: number, side: 0 | 1) =>
  Int32Array.from({ length: 4 }, (_, k) => pairs[(at + k) % pairs.length][side])

describe('i32x4', () => {
  const two: Record<string, (a: number, b: number) => number> = {
    add: (a, b) => (a + b) | 0,
    sub: (a, b) => (a - b) | 0,
    mul: Math.imul,
    min: Math.min,
    max: Math.max,
    and: (a, b) => a & b,
    or: (a, b) => a | b,
    xor: (a, b) => a ^ b,
  }
  const one: Record<string, (a: number) => number> = {
    neg: (a) => -a | 0,
    abs: (a) => Math.abs(a) | 0,
    not: (a) => ~a,
  }
  const shifts: Record<string, (a: number, n: number) => number> = {
    shl: (a, n) => a << n,
    shr: (a, n) => a >> n,
    shru: (a, n) => (a >>> n) | 0,
  }
  const compared: Record<string, (a: number, b: number) => boolean> = {
    eq: (a, b) => a === b,
    ne: (a, b) => a !== b,
    lt: (a, b) => a < b,
    le: (a, b) => a <= b,
    gt: (a, b) => a > b,
    ge: (a, b) => a >= b,
  }

  it('does to each of the four what JavaScript does to a whole number of 32 bits', async () => {
    const kernel = (name: string, what: string) =>
      `export function ${name}(a: Int32Array, b: Int32Array, out: Int32Array): void { i32x4_store(out, 0, ${what}) }`
    const [a, b] = ['i32x4_load(a, 0)', 'i32x4_load(b, 0)']
    const m = await loadFile(
      [
        ...Object.keys(two).map((n) =>
          kernel(n + '_', `i32x4_${n}(${a}, ${b})`)
        ),
        ...Object.keys(one).map((n) => kernel(n + '_', `i32x4_${n}(${a})`)),
        ...Object.keys(shifts).map((n) =>
          kernel(n + '_', `i32x4_${n}(${a}, b[0])`)
        ),
        ...Object.keys(compared).map((n) =>
          kernel(
            n + '_',
            `i32x4_select(i32x4_${n}(${a}, ${b}), ${a}, i32x4_splat(77))`
          )
        ),
      ].join('\n')
    )
    for (let at = 0; at < pairs.length; at++) {
      const [x, y, out] = [four(at, 0), four(at, 1), new Int32Array(4)]
      const is = (name: string, of: (k: number) => number) => {
        m[name + '_'](x, y, out)
        expect([...out], `${name} ${x} ${y}`).toEqual([0, 1, 2, 3].map(of))
      }
      for (const n in two) is(n, (k) => two[n](x[k], y[k]))
      for (const n in one) is(n, (k) => one[n](x[k]))
      for (const n in shifts) is(n, (k) => shifts[n](x[k], y[0]))
      for (const n in compared)
        is(n, (k) => (compared[n](x[k], y[k]) ? x[k] : 77))
    }
  })

  it('goes to singles and back, and to the bits of singles and doubles and back', async () => {
    const m = await loadFile(`
export function toSingles(a: Int32Array, out: Float32Array): void { f32x4_store(out, 0, f32x4_convert_i32x4(i32x4_load(a, 0))) }
export function toWhole(a: Float32Array, out: Int32Array): void { i32x4_store(out, 0, i32x4_trunc_sat_f32x4(f32x4_load(a, 0))) }
export function bits(a: Float32Array, out: Int32Array): void { i32x4_store(out, 0, i32x4_reinterpret_f32x4(f32x4_load(a, 0))) }
export function ofBits(a: Int32Array, out: Float32Array): void { f32x4_store(out, 0, f32x4_reinterpret_i32x4(i32x4_load(a, 0))) }
export function bits2(a: Float64Array, out: Int32Array): void { i32x4_store(out, 0, i32x4_reinterpret_f64x2(f64x2_load(a, 0))) }
export function ofBits2(a: Int32Array, out: Float64Array): void { f64x2_store(out, 0, f64x2_reinterpret_i32x4(i32x4_load(a, 0))) }
export function high(x: f64): i32 { return i32x4_extract_lane(i32x4_reinterpret_f64x2(f64x2_splat(x)), 1) }`)
    const into = (name: string, from: any, Type: any, length = 4) => {
      const out = new Type(length)
      m[name](from, out)
      return [...out]
    }
    const whole = Int32Array.of(5, -7, 2 ** 31 - 1, 16777217)
    expect(into('toSingles', whole, Float32Array)).toEqual([
      ...Float32Array.from(whole),
    ])
    // as far as it goes, and 0 for NaN: unlike \`| 0\`, which comes round
    expect(
      into('toWhole', Float32Array.of(1.9, -1.9, 3e9, NaN), Int32Array)
    ).toEqual([1, -1, 2 ** 31 - 1, 0])
    expect(
      into(
        'toWhole',
        Float32Array.of(-3e9, -0, Infinity, -Infinity),
        Int32Array
      )
    ).toEqual([-(2 ** 31), 0, 2 ** 31 - 1, -(2 ** 31)])
    const singles = Float32Array.of(1, -0, Infinity, 1e-45)
    expect(into('bits', singles, Int32Array)).toEqual([
      ...new Int32Array(singles.buffer),
    ])
    expect(
      into('ofBits', new Int32Array(singles.buffer), Float32Array)
    ).toEqual([...singles])
    const doubles = Float64Array.of(-Math.PI, 5e-324)
    expect(into('bits2', doubles, Int32Array)).toEqual([
      ...new Int32Array(doubles.buffer),
    ])
    expect(
      into('ofBits2', new Int32Array(doubles.buffer), Float64Array, 2)
    ).toEqual([...doubles])
    expect(m.high(1)).toBe(0x3ff00000)
  })

  it('has lanes, and masks that the singles share', async () => {
    const { f } = await loadFile(`
function twice(v: i32x4): i32x4 { return i32x4_add(v, v) }
export function f(x: i32): i32 {
  let v: i32x4 = i32x4_replace_lane(i32x4_splat(x), 2, 100)
  v = twice(v)
  const mask = i32x4_gt(v, i32x4_splat(150))
  const kept = f32x4_select(mask, f32x4_splat(1), f32x4_splat(0))
  return i32x4_bitmask(mask) * 1000 + i32x4_any_true(mask) * 100 + i32x4_extract_lane(v, 3) + f32x4_bitmask(f32x4_eq(kept, f32x4_splat(1)))
}`)
    expect(f(5)).toBe(4000 + 100 + 10 + 4)
  })

  it('refuses what isn’t a whole number, and the wrong kind of vector or array', () => {
    const f = (what: string) =>
      `export function f(x: f64, xs: Float32Array): i32 { return i32x4_extract_lane(${what}, 0) }`
    expect(whyNot(f('i32x4_splat(x)'))).toMatch(/may have a fraction/)
    expect(whyNot(f('i32x4_splat(1.5)'))).toMatch(/1\.5|whole|i32/)
    expect(whyNot(f('i32x4_shl(i32x4_splat(1), x)'))).toMatch(
      /may have a fraction/
    )
    expect(whyNot(f('i32x4_load(xs, 0)'))).toMatch(
      /takes a Int32Array|takes an Int32Array/
    )
    expect(whyNot(f('i32x4_add(f32x4_splat(1), i32x4_splat(1))'))).toMatch(
      /takes an i32x4, and this is an f32x4/
    )
    expect(whyNot(f('i32x4_splat(1) + i32x4_splat(1)'))).toMatch(
      /use i32x4_add/
    )
    expect(whyNot(f('i32x4_splat(1) >> 1'))).toMatch(/use i32x4_shr/)
    expect(whyNot(f('-i32x4_splat(1)'))).toMatch(/use i32x4_neg/)
    expect(whyNot(f('~i32x4_splat(1)'))).toMatch(/use i32x4_not/)
    expect(whyNot(f('i32x4_div(i32x4_splat(1), i32x4_splat(1))'))).toMatch(
      /i32x4_div/
    )
    expect(whyNot(f('i32x4_extract_lane(i32x4_splat(1), 4)'))).toMatch(
      /from 0 to 3/
    )
    expect(
      whyNot('function i32x4_mine(): void {}\nexport function f(): void {}')
    ).toMatch(/an operation/)
    expect(whyNot('export function f(v: i32x4): void {}')).toMatch(
      /only other kernels can call `f`/
    )
  })

  it('copies its array back, though only a vector wrote it', async () => {
    const { kernels } = readKernels(
      'export function f(xs: Int32Array): void { i32x4_store(xs, 4, i32x4_splat(9)) }'
    )
    const { f } = await loadWith(kernels)
    const xs = new Int32Array(6)
    f(xs)
    expect([...xs]).toEqual([0, 9, 9, 9, 9, 0])
  })
})
