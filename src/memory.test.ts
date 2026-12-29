/**
 * Memory that is given back, and what is copied (board #5964, "Memory first"). A copy that isn't made
 * is only right if nobody can tell, so most of these compare with what plain JavaScript would do.
 */
import { describe, expect, it } from 'bun:test'
import { writeModule } from './module'
import { kernelsIn, loadWith } from './kernels.probe'

const KERNELS = `wasm function sum(xs: Float32Array, n: i32): f64 { let s = 0.0
  for (let i = 0; i < n; i++) { s = s + xs[i] }
  return s }
wasm function double(xs: Float32Array, n: i32): f64 {
  for (let i = 0; i < n; i++) { xs[i] = xs[i] * 2.0 }
  return 0.0 }
wasm function scale(to: Float32Array, from: Float32Array, n: i32): f64 {
  for (let i = 0; i < n; i++) { to[i] = from[i] * 2.0 }
  return 0.0 }
wasm function first(xs: Float32Array): f64 { xs[0] = 9.0
  return 0.0 }
wasm function both(a: Float32Array, b: Float64Array): f64 { a[0] = 1.0
  return b[0] }
wasm function stops(xs: Float32Array, bad: f64): f64 { xs[0] = 5.0
  let i = 0
  i = Math.trunc(bad)
  return 0.0 }`
const MB = 1024 * 1024
const load = (memory = MB) => loadWith(kernelsIn(KERNELS), { memory })

describe('a space', () => {
  it('gives its room back: a thousand bodies in the room of one', async () => {
    const m = await load()
    for (let i = 0; i < 1000; i++) {
      const body = m.space()
      const xs = body.buffer(Float32Array, 150_000)
      expect(xs[0] + xs[149_999]).toBe(0) // not what the last one left
      xs.fill(1)
      expect(m.sum(xs, 4)).toBe(4)
      body.free()
    }
  })

  it('and only its own: what others hold is untouched, and the gap is used', async () => {
    const m = await load()
    const [a, b, c] = [m.space(), m.space(), m.space()]
    const each = 80_000 // three of them fit
    const kept = [a, b, c].map((s, i) => s.buffer(Float32Array, each).fill(i))
    expect(() => m.buffer(Float32Array, each)).toThrow(/no room/)
    b.free()
    const again = m.buffer(Float32Array, each).fill(7)
    expect(m.sum(kept[0], each)).toBe(0)
    expect(m.sum(kept[2], each)).toBe(2 * each)
    expect(m.sum(again, each)).toBe(7 * each)
  })

  it('a buffer isn’t copied: a kernel works in it', async () => {
    const m = await load()
    const xs = m.space().buffer(Float32Array, 200_000) // no room for a copy
    xs[0] = 1
    m.double(xs, 1)
    expect(xs[0]).toBe(2)
  })

  it('after it is freed: its buffers are refused, even once their room is used again', async () => {
    const m = await load()
    const body = m.space()
    const xs = body.buffer(Float32Array, 4)
    body.free()
    body.free() // nothing more to do
    m.buffer(Float32Array, 4).fill(3)
    expect(() => m.sum(xs, 4)).toThrow(
      "'sum' was given 'xs' after the space it was in was freed"
    )
    expect(() => body.buffer(Float32Array, 4)).toThrow('this space was freed')
    expect(() => body.keep(new Float32Array(4))).toThrow('this space was freed')
    expect(() => body.changed(xs)).toThrow('this space was freed')
  })

  it('a view of a buffer is refused: nothing tells whose room it is by then', async () => {
    const m = await load()
    const xs = m.buffer(Float32Array, 8)
    expect(() => m.sum(xs.subarray(4), 4)).toThrow(/a part of a buffer/)
    expect(() => m.space().keep(xs.subarray(4))).toThrow(/memory already/)
  })
})

describe('an array that is kept', () => {
  it('is copied once, until it is said to have changed', async () => {
    const m = await load()
    const body = m.space()
    const xs = new Float32Array([1, 2])
    expect(body.keep(xs)).toBe(xs)
    expect(m.sum(xs, 2)).toBe(3)
    xs[0] = 10
    expect(m.sum(xs, 2)).toBe(3) // not told yet
    body.changed(xs)
    expect(m.sum(xs, 2)).toBe(12)
    body.free()
    xs[0] = 20
    expect(m.sum(xs, 2)).toBe(22) // an ordinary array again
  })

  it('what a kernel writes to it is in both, also when it was converted', async () => {
    const m = await load()
    const body = m.space()
    const xs = body.keep(new Float32Array([1, 2]))
    m.double(xs, 2)
    expect([...xs]).toEqual([2, 4])
    expect(m.sum(xs, 2)).toBe(6)
    const wide = body.keep(new Float64Array([1, 2]))
    m.double(wide, 2) // takes a Float32Array, so this call has a copy of its own
    expect([...wide]).toEqual([2, 4])
    expect(m.both(new Float32Array(1), wide)).toBe(2)
  })

  it('takes no room for a call', async () => {
    const m = await load()
    const xs = m.space().keep(new Float32Array(200_000))
    m.double(xs, 1)
    expect(() => m.double(new Float32Array(200_000), 1)).toThrow(
      /no room for the copy of 'xs' that 'double' needs/
    )
  })

  it('is refused twice, and for a kind no kernel takes', async () => {
    const m = await load()
    const xs = m.space().keep(new Float32Array(1))
    expect(() => m.space().keep(xs)).toThrow(/memory already/)
    expect(() => m.space().keep(new Uint32Array(1))).toThrow(/can be kept/)
    expect(() => m.space().changed(xs)).toThrow(/doesn't keep/)
  })
})

describe('any other array', () => {
  it('is copied back only if the kernel may write it', async () => {
    const m = await load()
    let sets = 0
    class Watched extends Float32Array {
      set(from: ArrayLike<number>, at?: number) {
        sets++
        super.set(from, at)
      }
    }
    m.sum(new Watched(4), 4)
    expect(sets).toBe(0)
    m.double(new Watched(4), 4)
    expect(sets).toBe(1)
  })

  it('of another kind: what the kernel didn’t write stays as it was', async () => {
    const m = await load()
    const plain = [1.1, 1.1]
    m.first(plain)
    expect(plain).toEqual([9, 1.1])
    const wide = new Float64Array([1.1, 1.1])
    m.first(wide)
    expect([...wide]).toEqual([9, 1.1])
  })

  it('given twice, is one array', async () => {
    const m = await load()
    const xs = new Float32Array([1, 2])
    m.scale(xs, xs, 2)
    expect([...xs]).toEqual([2, 4])
  })

  it('two that share memory are refused if the kernel writes there, and fine if it doesn’t', async () => {
    const m = await load()
    const xs = new Float32Array([1, 2, 3, 4])
    expect(() => m.scale(xs.subarray(1), xs, 2)).toThrow(
      "'scale' was given 'to' and 'from' that share memory, and writes to it"
    )
    m.scale(xs.subarray(2), xs.subarray(0, 2), 2) // side by side
    expect([...xs]).toEqual([1, 2, 2, 4])
    const plain = [3]
    expect(() => m.both(plain, plain)).toThrow(/share memory/)
    // kept, and a part of it as well
    m.space().keep(xs)
    expect(() => m.scale(xs, xs.subarray(1), 2)).toThrow(/share memory/)
  })

  it('leaves no room taken, whatever goes wrong', async () => {
    const m = await load()
    const xs = new Float32Array(200_000)
    for (let i = 0; i < 3; i++) {
      expect(() => m.stops(xs, NaN)).toThrow()
      expect(xs[0]).toBe(5) // as far as it got, as in JavaScript
      expect(() => m.scale(xs, null, 1)).toThrow(/expects a Float32Array/)
      expect(() => m.sum(new BigInt64Array(20_000), 1)).toThrow()
      expect(() => m.sum(new DataView(new ArrayBuffer(8)), 1)).toThrow(
        /expects a Float32Array/
      )
    }
    m.double(xs, 1)
    expect(xs[0]).toBe(10)
  })

  it('an empty one', async () => {
    const m = await load()
    expect(m.sum(new Float32Array(0), 0)).toBe(0)
    expect(m.sum(m.buffer(Float32Array, 0), 0)).toBe(0)
  })
})

describe('the room', () => {
  it('is what the module was made with, to the next 64 KB', async () => {
    const m = await load(65537)
    m.buffer(Float32Array, 32768)
    expect(() => m.buffer(Float32Array, 1)).toThrow(/of 131072$/)
  })

  it('has to be a size there can be', () => {
    for (const memory of [0, -1, 1.5, NaN, 2 ** 31 + 1])
      expect(() => writeModule(kernelsIn(KERNELS), { memory })).toThrow(
        /memory is a number of bytes/
      )
  })

  it('that the device hasn’t got: it loads, and `ready` says why', async () => {
    const real = WebAssembly.Memory
    try {
      ;(WebAssembly as any).Memory = function () {
        throw new RangeError('could not allocate memory')
      }
      const m = await load()
      await expect(m.ready).rejects.toThrow('could not allocate memory')
      const body = m.space()
      expect(body.keep(new Float32Array(1))).toHaveLength(1)
      expect(() => m.sum(body.buffer(Float32Array, 1), 1)).toThrow(
        "'sum' can't run here: RangeError: could not allocate memory"
      )
      body.free()
    } finally {
      WebAssembly.Memory = real
    }
  })
})

it('a parameter may have any name but one with a $', async () => {
  const names = 'memory call kernel take space given at Float32Array'.split(' ')
  const m = await loadWith(
    kernelsIn(`wasm function f(xs: Float32Array, ${names
      .map((n) => `${n}: f64`)
      .join(', ')}): f64 { return xs[0] + ${names.join(' + ')} }
wasm function g(call: f64, kernel: f64): f64 { return call - kernel }`)
  )
  expect(m.f(new Float32Array([1]), 1, 2, 3, 4, 5, 6, 7, 8)).toBe(37)
  expect(m.g(5, 3)).toBe(2)
  expect(() =>
    writeModule(kernelsIn('wasm function f($x: f64): f64 { return $x }'))
  ).toThrow(/can't start with a \$/)
})

it('each exported kernel says what it writes', () => {
  const text = writeModule(kernelsIn(KERNELS))
  expect(text).toContain('/** Only reads its arrays. */\nexport function sum(')
  expect(text).toContain('/** Writes `to`. */\nexport function scale(')
})

describe('arrays that share memory with one that is kept (board #6100)', () => {
  const KERNELS = `wasm function put(xs: Float32Array, x: f64) { xs[0] = x }
wasm function first(xs: Float32Array): f64 { return xs[0] }`

  it('can’t be kept too, or written to', async () => {
    const m = await loadWith(kernelsIn(KERNELS))
    const all = new Float32Array(4)
    const part = all.subarray(0, 2)
    const [one, two] = [m.space(), m.space()]
    one.keep(all)
    expect(() => two.keep(part)).toThrow(/shares memory with one that is kept/)
    expect(() => m.put(part, 7)).toThrow(/shares memory with one that is kept/)
    expect(m.first(part)).toBe(0) // reading is fine
    m.put(all, 7)
    expect(m.first(part)).toBe(7)
    const apart = new Float32Array(all.buffer, 0, 0)
    two.keep(apart)
    one.free()
    m.put(part, 8) // it isn't kept any more
    expect(all[0]).toBe(8)
    two.keep(part)
  })
})

it('doubles given for singles keep their digits, and a write that equals the rounded one is not seen (documented)', async () => {
  const m = await loadWith(
    kernelsIn(`wasm function f(xs: Float32Array) { xs[0] = 0
  xs[1] = 2 }`)
  )
  const given = new Float64Array([1e-50, 1.1, 1.1])
  m.f(given)
  expect([...given]).toEqual([1e-50, 2, 1.1])
  const own = new Float32Array([1, 1, 1])
  m.f(own)
  expect([...own]).toEqual([0, 2, 1])
})
