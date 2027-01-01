/** Moving lanes about, and between singles and doubles. */
import { describe, expect, it } from 'bun:test'
import { compileKernels } from './compiler'
import { loadFile } from './kernels.probe'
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

describe('shuffle', () => {
  it('takes each lane from where its number says: the first vector, then the second', async () => {
    const orders = [
      [0, 1, 2, 3],
      [7, 6, 5, 4],
      [1, 2, 0, 3],
      [0, 4, 1, 5],
      [3, 3, 7, 7],
    ]
    const kernel = (kind: string, xs: string, size: number, order: number[]) =>
      `export function ${kind}_${order.join(
        ''
      )}(a: ${xs}, b: ${xs}, out: ${xs}): void {
  ${kind}_store(out, 0, ${kind}_shuffle(${kind}_load(a, 0), ${kind}_load(b, 0), ${order.join(
        ', '
      )})) }`
    const pairs = [
      [0, 1],
      [1, 0],
      [3, 0],
      [1, 2],
      [2, 2],
    ]
    const m = await loadFile(
      [
        ...orders.map((o) => kernel('f32x4', 'Float32Array', 4, o)),
        ...orders.map((o) => kernel('i32x4', 'Int32Array', 4, o)),
        ...pairs.map((o) => kernel('f64x2', 'Float64Array', 2, o)),
      ]
        .join('\n')
        .replace(/ (f32x4|i32x4|f64x2)_(\d+)\(/g, ' k$1_$2(')
    )
    for (const [kind, Type, all] of [
      ['f32x4', Float32Array, orders],
      ['i32x4', Int32Array, orders],
      ['f64x2', Float64Array, pairs],
    ] as const)
      for (const order of all) {
        const n = order.length
        const both = Array.from({ length: 2 * n }, (_, i) => 10 + i)
        const out = new Type(n)
        m[`k${kind}_${order.join('')}`](
          Type.from(both.slice(0, n)),
          Type.from(both.slice(n)),
          out
        )
        expect([...out], `${kind} ${order}`).toEqual(order.map((i) => both[i]))
      }
  })

  it('takes constants, and refuses a lane that isn’t there', async () => {
    const { f } = await loadFile(`
const LAST = 3
export function f(x: f32): f32 {
  const v = f32x4_replace_lane(f32x4_splat(1), 3, x)
  return f32x4_extract_lane(f32x4_shuffle(v, v, LAST, 0, 1, 2), 0)
}`)
    expect(f(2.5)).toBe(2.5)
    const shuffled = (kind: string, order: string) =>
      whyNot(
        `export function f(n: i32): void { const v = ${kind}_shuffle(${kind}_splat(1), ${kind}_splat(2), ${order}) }`
      )
    expect(shuffled('f32x4', '0, 1, 2, 8')).toMatch(/from 0 to 7/)
    expect(shuffled('f64x2', '0, 4')).toMatch(/from 0 to 3/)
    expect(shuffled('f32x4', '0, 1, 2, n')).toMatch(/written out/)
    expect(shuffled('f32x4', '0, 1')).toMatch(/takes 6 arguments, got 4/)
  })
})

it('singles become doubles, two at a time, and doubles singles', async () => {
  const m = await loadFile(`
export function wide(a: Float32Array, out: Float64Array): void { f64x2_store(out, 0, f64x2_promote_low_f32x4(f32x4_load(a, 0))) }
export function narrow(a: Float64Array, out: Float32Array): void { f32x4_store(out, 0, f32x4_demote_f64x2_zero(f64x2_load(a, 0))) }`)
  for (const [x, y] of [
    [0.1, -0],
    [Infinity, 1e-45],
    [NaN, 3.5],
    [1e300, -Math.PI],
  ]) {
    const a = Float32Array.of(x, y, 5, 6)
    const wide = new Float64Array(2)
    m.wide(a, wide)
    expect([...wide]).toEqual([a[0], a[1]])
    const narrow = new Float32Array(4).fill(9)
    m.narrow(Float64Array.of(x, y), narrow)
    expect([...narrow]).toEqual([a[0], a[1], 0, 0])
  }
})

describe('copies of a number that is written out', () => {
  const BITS = `
const HALF = 0.5
const MASK = -2147483648
export function singles(out: Int32Array): void {
  i32x4_store(out, 0, i32x4_reinterpret_f32x4(f32x4_splat(VALUE))) }
export function doubles(out: Int32Array): void {
  i32x4_store(out, 0, i32x4_reinterpret_f64x2(f64x2_splat(VALUE))) }`

  it('have its bits, in every lane', async () => {
    const values = [
      '0',
      '-0',
      '1',
      '-1.5',
      '0.1',
      '1e-45',
      '1e300',
      'Infinity',
      '-Infinity',
      'NaN',
      'HALF',
      '5e-324',
      '2147483648',
      '33554433',
    ]
    for (const value of values) {
      const m = await loadFile(BITS.replaceAll('VALUE', value))
      const x = value === 'HALF' ? 0.5 : value === '-0' ? -0 : Number(value)
      const out = new Int32Array(4)
      m.singles(out)
      const single = [...new Int32Array(Float32Array.of(x, x, x, x).buffer)]
      expect([...out], `${value} as singles`).toEqual(single)
      m.doubles(out)
      const double = [...new Int32Array(Float64Array.of(x, x).buffer)]
      expect([...out], `${value} as doubles`).toEqual(double)
    }
  })

  it('whole numbers too', async () => {
    for (const value of [
      '0',
      '-1',
      '63',
      '64',
      '-64',
      '-65',
      '127',
      '128',
      '0x7fffffff',
      'MASK',
      '0x3f3504f3',
      '8388607',
    ]) {
      const { f } = await loadFile(`
const MASK = -2147483648
export function f(out: Int32Array): void { i32x4_store(out, 0, i32x4_splat(${value})) }`)
      const out = new Int32Array(4)
      f(out)
      const x = value === 'MASK' ? -2147483648 : Number(value)
      expect([...out], value).toEqual([x, x, x, x])
    }
  })

  it('are ready made: nothing is copied when the kernel runs', () => {
    const { kernels } = readKernels(`
export function f(xs: Float32Array): void { f32x4_store(xs, 0, f32x4_mul(f32x4_load(xs, 0), f32x4_splat(0.5))) }`)
    const { wat } = compileKernels(kernels).exports[0]
    expect(wat).toMatch(/v128\.const/)
    expect(wat).not.toMatch(/splat/)
  })

  it('but not of a variable that hides a constant', async () => {
    const { f } = await loadFile(`
const SIZE = 2
export function f(x: f32): f32 {
  let SIZE = x * 3
  return f32x4_extract_lane(f32x4_splat(SIZE), 1)
}`)
    expect(f(5)).toBe(15)
  })
})
