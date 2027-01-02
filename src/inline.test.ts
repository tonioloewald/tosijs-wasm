/** Small kernels are written in place of their calls: nothing but the speed may show it. */
import { describe, expect, it } from 'bun:test'
import { compileKernels } from './compiler'
import { loadFile } from './kernels.probe'
import { readKernels } from './index'

/** How many kernels its module holds, and how many of them JavaScript can see. */
function sizes(text: string): { functions: number; exports: number } {
  const { kernels } = readKernels(text, 'a.kernels.ts')
  const { bytes } = compileKernels(kernels)
  const sections: Record<number, number> = {}
  for (let i = 8; i < bytes.length; ) {
    const id = bytes[i++]
    let size = 0
    for (let shift = 0; ; shift += 7) {
      size |= (bytes[i] & 127) << shift
      if (bytes[i++] < 128) break
    }
    sections[id] = bytes[i]
    i += size
  }
  return { functions: sections[3], exports: sections[7] }
}

describe('a small kernel is written in place of its calls', () => {
  it('and leaves the module, if JavaScript can’t call it', () => {
    const square = 'function square(x: f64): f64 { return x * x }\n'
    const f = 'export function f(x: f64): f64 { return square(x) + square(2) }'
    expect(sizes(square + f)).toEqual({ functions: 1, exports: 1 })
    expect(sizes('export ' + square + f)).toEqual({ functions: 2, exports: 2 })
    // one that nothing calls isn't there either
    expect(sizes(square + 'export function g(): f64 { return 1 }')).toEqual({
      functions: 1,
      exports: 1,
    })
  })

  it('and one with a loop isn’t: there the call costs nothing that counts', () => {
    const text = `
function sum(xs: Float64Array, n: i32): f64 { let s = 0.0; for (let i = 0; i < n; i++) s += xs[i]; return s }
export function f(xs: Float64Array, n: i32): f64 { return sum(xs, n) + sum(xs, 2) }`
    expect(sizes(text)).toEqual({ functions: 2, exports: 1 })
  })

  it('and after a while isn’t, so that thousands of calls don’t take a gigabyte', async () => {
    const long = (x: number) => {
      let s = x
      for (let i = 1; i <= 20; i++) s = s * 0.5 + i
      return s
    }
    const calls = Array.from({ length: 3000 }, (_, i) => `s += long(x + ${i})`)
    const text = `
function long(x: f64): f64 {
  let s = x
  ${Array.from({ length: 20 }, (_, i) => `s = s * 0.5 + ${i + 1}`).join('\n  ')}
  return s
}
export function f(x: f64): f64 {
  let s = 0.0
  ${calls.join('\n  ')}
  return s
}`
    // nor as text, wherever the kernel stands: in a call, the number of the one it calls isn't an operation
    const lengths = [0, 1, 2, 3, 4].map((before) => {
      const others = Array.from(
        { length: before },
        (_, i) => `export function g${i}(x: f64): f64 { return x }`
      )
      const { kernels } = readKernels(others.join('\n') + text, 'a.kernels.ts')
      return compileKernels(kernels).exports.at(-1)!.wat.length
    })
    expect(new Set(lengths).size).toBe(1)
    const { bytes } = compileKernels(readKernels(text, 'a.kernels.ts').kernels)
    // all of them in place take 1.3 MB
    expect(bytes.length).toBeGreaterThan(200_000)
    expect(bytes.length).toBeLessThan(400_000)
    let expected = 0
    for (let i = 0; i < 3000; i++) expected += long(0.1 + i)
    const { f } = await loadFile(text)
    expect(f(0.1)).toBe(expected)
  })

  it('from wherever it returns', async () => {
    const { f } = await loadFile(`
function sign(x: f64): i32 {
  if (x > 0) { if (x > 100) { return 2 } return 1 }
  else if (x < 0) return -1
  return 0
}
function both(x: f64): f64 { if (x > 5) { return 1 } else { return 2 } }
export function f(x: f64, n: i32): f64 {
  let all = 0.0
  for (let i = 0; i < n; i++) {
    if (i === 3) continue
    all = all * 10 + sign(x - i * 50) + 3
    if (all > 1e6) break
  }
  return all + both(x) / 10
}`)
    const sign = (x: number) => (x > 100 ? 2 : Math.sign(x))
    for (const x of [-7, 0, 20, 50, 130, 260])
      for (const n of [0, 1, 4, 12]) {
        let all = 0
        for (let i = 0; i < n; i++) {
          if (i === 3) continue
          all = all * 10 + sign(x - i * 50) + 3
          if (all > 1e6) break
        }
        expect(f(x, n)).toBe(all + (x > 5 ? 1 : 2) / 10)
      }
  })

  it('without touching the variables of the kernel that calls it', async () => {
    const { f } = await loadFile(`
function halved(x: f64): f64 { let y = x; x = x / 2; y = y - x; return y }
export function f(x: f64): f64 {
  let y = x + 1
  const a = halved(x)
  const b = halved(halved(y) + halved(a))
  return x * 1000 + y * 100 + a * 10 + b
}`)
    const halved = (x: number) => x / 2
    for (const x of [0, 1, 7.5, -3])
      expect(f(x)).toBe(
        x * 1000 +
          (x + 1) * 100 +
          halved(x) * 10 +
          halved(halved(x + 1) + halved(halved(x)))
      )
  })

  it('and what it starts with is new each time', async () => {
    const { f } = await loadFile(`
function first(x: f64): f64 { let y; if (x > 2) y = x; return y }
export function f(n: i32): i32 {
  let empty = 0
  for (let i = 0; i < n; i++) { const y = first(5 - i); if (y !== y) empty++ }
  return empty
}`)
    expect(f(6)).toBe(3)
  })

  it('with its arguments worked out first, in order, and once', async () => {
    const m = await loadFile(`
function next(xs: Float64Array): f64 { xs[0] += 1; return xs[0] }
function put(xs: Float64Array, i: i32, x: f64): void { if (x < 0) return; xs[i] = x }
function less(a: f64, b: f64): f64 { return b * 10 - a }
export function f(xs: Float64Array): f64 {
  put(xs, 1, less(next(xs), next(xs)))
  put(xs, 2, -1)
  return less(next(xs), xs[1])
}`)
    const xs = Float64Array.of(0, 0, 9)
    expect(m.f(xs)).toBe(19 * 10 - 3)
    expect([...xs]).toEqual([3, 19, 9])
  })

  it('and not where kernels call themselves, or each other', async () => {
    const text = `
export function down(n: f64): f64 { return n < 1 ? 0 : 1 + even(n - 1) }
function even(n: f64): f64 { return n < 1 ? 0 : 1 + odd(n - 1) }
function odd(n: f64): f64 { return n < 1 ? 0 : 1 + even(n - 1) }
function fact(n: f64): f64 { if (n < 2) return 1; return n * fact(n - 1) }
export function f(n: f64): f64 { return fact(n) + fact(3) }`
    const m = await loadFile(text)
    expect(m.down(101)).toBe(101)
    expect(m.f(5)).toBe(126)
  })

  it('with vectors, lanes, masks and constants as they were', async () => {
    const { f } = await loadFile(`
const LIMIT = 300
function bits(v: f32x4): i32x4 { return i32x4_shr(i32x4_reinterpret_f32x4(v), 23) }
function turn(v: i32x4): i32x4 { return i32x4_shuffle(v, v, 3, 0, 1, 2) }
function kept(m: mask32x4, v: i32x4): i32x4 { return i32x4_select(m, v, i32x4_splat(-1)) }
export function f(a: Float32Array, out: Int32Array): i32 {
  const v = bits(f32x4_load(a, 0))
  const few = kept(i32x4_lt(v, i32x4_splat(LIMIT)), turn(v))
  i32x4_store(out, 0, few)
  return i32x4_extract_lane(few, 2)
}`)
    const a = Float32Array.of(1, 2, 0.1, 1e30)
    const e = [...new Int32Array(a.buffer)].map((b) => b >> 23)
    const out = new Int32Array(4)
    expect(f(a, out)).toBe(e[1])
    expect([...out]).toEqual([e[3], e[0], e[1], e[2]])
  })

  it('and the kernel that it is in has the memory it needs', async () => {
    const text = `
function at(xs: Float64Array, i: i32): f64 { return xs[i] }
export function f(xs: Float64Array): f64 { return at(xs, 1) - at(xs, 0) }`
    expect(sizes(text)).toEqual({ functions: 1, exports: 1 })
    const { f } = await loadFile(text)
    expect(f(Float64Array.of(2, 5))).toBe(3)
  })

  it('with variables of its own, however many were used before', async () => {
    const { f } = await loadFile(`
function one(x: f64): f64 { x += 1; return x }
function two(a: f64, b: f64): f64 { let c = a; a = b; b = c; c = a * 10; return c + b }
export function f(x: f64): f64 { const a = one(x); const b = two(a, x); return two(b, two(x, a)) }`)
    const two = (a: number, b: number) => b * 10 + a
    for (const x of [0, 3, -2.5])
      expect(f(x)).toBe(two(two(x + 1, x), two(x, x + 1)))
  })

  it('with constants whose bytes look like instructions', async () => {
    // the last byte: a block, its end, a jump, a return, a call, a variable, and what starts one on vectors
    const bytes = [0x02, 0x0b, 0x0c, 0x0f, 0x10, 0x20, 0x21, 0x41, 0x44, 0xfd]
    for (const byte of bytes) {
      const number = (byte << 24) | (byte << 8) | byte
      const { f } = await loadFile(`
function plus(v: i32x4): i32x4 { return i32x4_xor(i32x4_add(v, i32x4_splat(${number})), i32x4_shuffle(v, v, 0, 0, 0, 0)) }
export function f(x: i32): i32 { return i32x4_extract_lane(plus(i32x4_splat(x)), 1) + ${number} }`)
      for (const x of [0, 77])
        expect(f(x), `${byte}`).toBe((((x + number) ^ x) + number) | 0)
    }
  })

  it('with lanes whose numbers look like instructions', async () => {
    const text = `
function last(v: i32x4, x: i32): i32 {
  if (x > i32x4_extract_lane(v, 2)) return i32x4_extract_lane(v, 3)
  return i32x4_extract_lane(i32x4_replace_lane(v, 2, x), 2)
}
export function f(a: Int32Array, x: i32): i32 { return last(i32x4_load(a, 0), x) * 10 + 1 }`
    expect(sizes(text)).toEqual({ functions: 1, exports: 1 })
    const { f } = await loadFile(text)
    const a = Int32Array.of(1, 2, 30, 4)
    expect([f(a, 29), f(a, 31)]).toEqual([291, 41])
  })
})
