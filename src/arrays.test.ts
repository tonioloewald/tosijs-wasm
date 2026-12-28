/**
 * What the compiler knows about a kernel's arrays: which ones it may write, and that an array is only
 * ever used as one. The module copies back what is written and nothing else, so a mistake here is a
 * lost result.
 */
import { describe, expect, it } from 'bun:test'
import { compileKernels } from './compiler'
import { corpus, kernelsIn, load, refusal } from './kernels.probe'
import { readKernels } from './read'

const writes = (text: string) =>
  Object.fromEntries(
    compileKernels(kernelsIn(text)).exports.map((e) => [e.name, e.writes])
  )

describe('which arrays a kernel writes', () => {
  it('by index, by a compound assignment, four at a time, and inside a value', () => {
    expect(
      writes(`wasm function f(a: Float32Array, b: Float32Array, c: Float32Array, d: Float32Array, e: Float32Array): f64 {
  if (e[0] > 0.0) { a[0] = e[1] }
  b[0] += 1.0
  f32x4_store(c, 0, f32x4_load(e, 0))
  let x = 0.0
  x = d[0] = 2.0
  return x
}`)
    ).toEqual({ f: ['a', 'b', 'c', 'd'] })
  })

  it('through the kernels it calls, however far, in any order, and in a circle', () => {
    expect(
      writes(`wasm function top(a: Float32Array, b: Float32Array, n: i32): f64 { return middle(b, a, n) }
wasm function middle(x: Float32Array, y: Float32Array, n: i32): f64 {
  if (n > 0) { return top(y, x, n - 1) }
  return last(x)
}
wasm function last(z: Float32Array): f64 { z[0] = 1.0
  return z[0] }
wasm function reads(z: Float32Array): f64 { return z[0] }`)
    ).toEqual({ top: ['b'], middle: ['x'], last: ['z'], reads: [] })
  })

  it('nearest writes its two results and nothing else', () => {
    const { kernels } = readKernels(corpus('nearest.kernels.ts'))
    expect(compileKernels(kernels).exports[0].writes).toEqual(['out', 'tri'])
  })
})

describe('an array is only used as one', () => {
  const f = (body: string, more = '') =>
    `wasm function f(a: Float32Array, b: Float32Array, i: Int32Array): f64 { ${body}
  return 0.0 }${more}`

  for (const [what, body] of [
    ['in arithmetic', 'let x = a * 2.0'],
    ['under another name', 'let x = a'],
    ['compared', 'if (a == b) { b[0] = 1.0 }'],
    ['as an offset', 'let v = f32x4_load(a, b)'],
    ['stored', 'b[0] = a'],
  ])
    it(`used as a number, ${what}`, () => {
      expect(refusal(f(body))).toMatch(/`[ab]` is an array, used as a number/)
    })

  it('given another array, or counted up', () => {
    expect(refusal(f('a = b'))).toMatch(/`a` is an array.*can't be assigned/)
    expect(refusal(f('a++'))).toMatch(/`a` is an array.*can't be assigned/)
  })

  it('handed to a kernel that takes another kind, or a number', () => {
    const g = (type: string) =>
      `\nwasm function g(xs: ${type}): f64 { return 0.0 }`
    expect(refusal(f('let x = g(a)', g('Float64Array')))).toMatch(
      /`g` takes a Float64Array for `xs`, got `a`, a Float32Array/
    )
    expect(refusal(f('let x = g(a)', g('i32')))).toMatch(/used as a number/)
    expect(refusal(f('let x = g(0)', g('Float32Array')))).toMatch(
      /`g` takes a Float32Array for `xs`/
    )
  })

  it('read four at a time as floats when it holds something else', () => {
    expect(refusal(f('let v = f32x4_load(i, 0)'))).toMatch(
      /f32x4_load.*Float32Array.*`i`.*Int32Array/
    )
    expect(refusal(f('f32x4_store(i, 0, f32x4_splat(1.0))'))).toMatch(
      /f32x4_store.*Float32Array.*`i`.*Int32Array/
    )
  })

  it('but its name can be used again inside a block', async () => {
    const m = await load(`wasm function f(a: Float32Array): f64 { let s = 0.0
  for (let a = 1; a < 4; a++) { s = s + a }
  return s + a[0] }`)
    expect(m.f(new Float32Array([10]))).toBe(16)
  })
})
