/** src/linalg.kernels.ts, each kernel against plain JavaScript in doubles. */
import { beforeAll, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadFile } from './kernels.probe'

let K: any
beforeAll(async () => {
  K = await loadFile(`
import type { f32, i32 } from 'tosijs-wasm/kernel'
import {
  sum4, load3, store3, dot3, cross, mat4Transform, mat4Compose, quatMultiply, quatRotate, quatSlerp
} from 'tosijs-wasm/linalg.kernels'
export {
  dot, distanceSquared, addScaled, normalizeRows, topMatches, multiply, mat4Multiply, mat4Points, mat4Invert, quatSlerps
} from 'tosijs-wasm/linalg.kernels'

export function sum(v: Float32Array): f32 { return sum4(f32x4_load(v, 0)) }
export function dotOf(a: Float32Array, b: Float32Array): f32 { return dot3(f32x4_load(a, 0), f32x4_load(b, 0)) }
export function crossOf(a: Float32Array, b: Float32Array, out: Float32Array): void {
  f32x4_store(out, 0, cross(f32x4_load(a, 0), f32x4_load(b, 0)))
}
export function third(xs: Float32Array, i: i32, out: Float32Array): void { f32x4_store(out, 0, load3(xs, i)) }
export function put(v: Float32Array, out: Float32Array, i: i32): void { store3(out, i, f32x4_load(v, 0)) }
export function transform(m: Float32Array, i: i32, v: Float32Array, out: Float32Array): void {
  f32x4_store(out, 0, mat4Transform(m, i, f32x4_load(v, 0)))
}
export function compose(p: Float32Array, q: Float32Array, s: Float32Array, out: Float32Array, o: i32): void {
  mat4Compose(load3(p, 0), f32x4_load(q, 0), load3(s, 0), out, o)
}
export function times(a: Float32Array, b: Float32Array, out: Float32Array): void {
  f32x4_store(out, 0, quatMultiply(f32x4_load(a, 0), f32x4_load(b, 0)))
}
export function rotate(q: Float32Array, v: Float32Array, out: Float32Array): void {
  f32x4_store(out, 0, quatRotate(f32x4_load(q, 0), f32x4_load(v, 0)))
}
export function slerp(a: Float32Array, b: Float32Array, t: f32, out: Float32Array): void {
  f32x4_store(out, 0, quatSlerp(f32x4_load(a, 0), f32x4_load(b, 0), t))
}`)
})

let seed = 7
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const numbers = (n: number, size = 1) =>
  Float32Array.from({ length: n }, () => (random() * 2 - 1) * size)
const unit = () => {
  const q = numbers(4)
  const long = Math.hypot(...q)
  return q.map((x) => x / long)
}
/** The same in a longer array, from number `at` on, with others round it. */
const inside = (xs: ArrayLike<number>, at: number) => {
  const all = numbers(xs.length + at + 2, 50)
  all.set(xs, at)
  return all
}
/** What a kernel of `out` arrays gives. */
const got = (size: number, kernel: (out: Float32Array) => void) => {
  const out = new Float32Array(size)
  kernel(out)
  return out
}
/** That each is within `within` of what is wanted. */
function near(got: ArrayLike<number>, want: ArrayLike<number>, within: number) {
  expect(got.length).toBe(want.length)
  for (let i = 0; i < want.length; i++)
    if (!(Math.abs(got[i] - want[i]) <= within))
      expect(got[i], `number ${i}, within ${within}`).toBe(want[i])
}
const sum = (n: number, of: (k: number) => number) => {
  let all = 0
  for (let k = 0; k < n; k++) all += of(k)
  return all
}
const LENGTHS = [...Array(37).keys(), 384, 1000]

describe('vectors of any length', () => {
  it('dot and distanceSquared, from anywhere in an array', () => {
    for (const n of LENGTHS) {
      const [i, j] = [n % 5, n % 3]
      const [a, b] = [numbers(n + 9), numbers(n + 9)]
      near([K.dot(a, i, b, j, n)], [sum(n, (k) => a[i + k] * b[j + k])], 1e-5)
      near(
        [K.distanceSquared(a, i, b, j, n)],
        [sum(n, (k) => (a[i + k] - b[j + k]) ** 2)],
        2e-7 * (n + 1)
      )
    }
  })

  it('addScaled, and it touches nothing else', () => {
    for (const n of LENGTHS) {
      const [i, o] = [n % 3, n % 5]
      const [a, out] = [numbers(n + 9), numbers(n + 9)]
      const want = out.map((x, k) =>
        k >= o && k < o + n ? x + a[i + k - o] * 0.3 : x
      )
      K.addScaled(a, i, 0.3, out, o, n)
      near(out, want, 1.3e-7)
    }
  })

  it('normalizeRows makes each row 1 long, but for one of zeros', () => {
    for (const width of [1, 3, 4, 7, 16, 21]) {
      const table = numbers(width * 5 + 2, 30)
      table.fill(0, width, width * 2)
      const want = table.slice()
      for (const row of [0, 2, 3, 4]) {
        const at = row * width
        const long = Math.hypot(...table.subarray(at, at + width))
        for (let k = at; k < at + width; k++) want[k] = table[k] / long
      }
      const all = inside(table, 3)
      const then = all.slice()
      then.set(want, 3)
      K.normalizeRows(all, 3, 5, width)
      near(all, then, 2e-7)
    }
  })

  it('normalizeRows, of the largest and smallest numbers a single holds', () => {
    for (const size of [1e-43, 1e-38, 1e-22, 1e-19, 1e18, 1e19, 3e38])
      for (const width of [1, 4, 21]) {
        const table = numbers(width, 1).map((x) => (x + 1.1) * 0.4 * size)
        const long = Math.hypot(...table)
        const want = table.map((x) => x / long)
        K.normalizeRows(table, 0, 1, width)
        near(table, want, 2e-7)
      }
  })

  it('topMatches finds what sorting them all finds', () => {
    for (const [rows, width, count] of [
      [50, 8, 5],
      [50, 3, 1],
      [4, 8, 9],
      [300, 2, 40],
      [5, 4, 0],
      [0, 4, 3],
    ]) {
      // whole numbers, so that the products are exact and some are equal
      const whole = (n: number) => numbers(n, 4).map(Math.round)
      const [table, query] = [whole(rows * width), whole(width)]
      if (rows === 50) table[width * 3] = NaN
      const which = new Int32Array(count + 2).fill(-7)
      const scores = new Float32Array(count + 2).fill(-7)
      const want = Array.from({ length: rows }, (_, row) => ({
        row,
        score: sum(width, (k) => table[row * width + k] * query[k]),
      }))
        .filter(({ score }) => score === score)
        .sort((a, b) => b.score - a.score || a.row - b.row)
        .slice(0, count)
      const have = K.topMatches(
        ...[inside(table, 5), 5, rows, width, inside(query, 2), 2],
        ...[count, which, scores]
      )
      expect(have).toBe(want.length)
      const rest = Array(count + 2 - have).fill(-7)
      expect([...which]).toEqual([...want.map((w) => w.row), ...rest])
      expect([...scores].map((x) => x + 0)).toEqual([
        ...want.map((w) => w.score + 0),
        ...rest,
      ])
    }
  })

  it('topMatches keeps the first of those that are equal', () => {
    const table = Float32Array.of(1, 3, 2, 3, 2, 3)
    for (let count = 1; count <= 6; count++) {
      const which = new Int32Array(count)
      const scores = new Float32Array(count)
      K.topMatches(table, 0, 6, 1, table, 0, count, which, scores)
      expect([...which]).toEqual([1, 3, 5, 2, 4, 0].slice(0, count))
    }
  })

  it('multiply, for every shape its blocks leave something over of', () => {
    for (const rows of [0, 1, 3, 4, 5, 9])
      for (const n of [0, 1, 2, 7, 20])
        for (const columns of [1, 2, 3, 4, 5, 7, 8, 9, 12, 14, 16, 21, 33]) {
          const [a, b] = [numbers(rows * n), numbers(n * columns)]
          const out = numbers(rows * columns + 6)
          const want = out.slice()
          for (let r = 0; r < rows; r++)
            for (let c = 0; c < columns; c++)
              want[3 + r * columns + c] = sum(
                n,
                (k) => a[r * n + k] * b[k * columns + c]
              )
          K.multiply(
            ...[inside(a, 1), 1, inside(b, 2), 2, out, 3, rows, n, columns]
          )
          near(out, want, 2e-6)
        }
  })
})

/** Column after column. */
const product = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  Array.from({ length: 16 }, (_, i) =>
    sum(4, (k) => a[k * 4 + (i % 4)] * b[i - (i % 4) + k])
  )
const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
const placed = (far = 10) =>
  got(16, (out) =>
    K.compose(
      numbers(3, far),
      unit(),
      numbers(3).map((x) => 1.5 + x),
      out,
      0
    )
  )

describe('three or four numbers', () => {
  it('sum4, dot3, cross, load3 and store3', () => {
    for (let i = 0; i < 50; i++) {
      const [a, b] = [numbers(4), numbers(4)]
      near([K.sum(a)], [a[0] + a[1] + a[2] + a[3]], 3e-7)
      near([K.dotOf(a, b)], [a[0] * b[0] + a[1] * b[1] + a[2] * b[2]], 3e-7)
      const want = [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
      ]
      const c = got(4, (out) => K.crossOf(a, b, out))
      near(c, [...want, 0], 2e-7)
      expect(c[3]).toBe(0)
    }
    const xs = Float32Array.of(1, 2, 3, 4, 5, 6)
    expect([...got(4, (out) => K.third(xs, 3, out))]).toEqual([4, 5, 6, 0])
    K.put(Float32Array.of(7, 8, 9, 10), xs, 1)
    expect([...xs]).toEqual([1, 7, 8, 9, 5, 6])
  })
})

describe('4 by 4 matrices', () => {
  it('mat4Multiply, from anywhere, and over either of the two', () => {
    for (let t = 0; t < 30; t++) {
      const [a, b] = [numbers(20), numbers(36)]
      const want = product(a.slice(4), b.slice(20))
      near(
        got(18, (out) => K.mat4Multiply(a, 4, b, 20, out, 2)),
        [0, 0, ...want],
        4e-7
      )
      for (const over of [a, b]) {
        const [x, y] = [a.slice(), b.slice()]
        const [out, o] = over === a ? [x, 4] : [y, 20]
        K.mat4Multiply(x, 4, y, 20, out, o)
        near(out.subarray(o, o + 16), want, 4e-7)
      }
    }
  })

  it('mat4Transform and mat4Points do the same, and the points can stay where they are', () => {
    for (let n = 0; n < 11; n++) {
      const m = Float32Array.of(9, 9, ...placed())
      const points = numbers(n * 3 + 2)
      const want = points.slice()
      for (let i = 0; i < n; i++) {
        const v = Float32Array.of(...points.subarray(i * 3, i * 3 + 3), 1)
        const one = got(4, (out) => K.transform(m, 2, v, out))
        near(
          one,
          [0, 1, 2, 3].map((r) => sum(4, (k) => m[2 + k * 4 + r] * v[k])),
          2e-6
        )
        want.set(one.subarray(0, 3), i * 3)
      }
      const out = numbers(n * 3 + 7)
      const then = out.slice()
      then.set(want.subarray(0, n * 3), 4)
      const all = inside(points, 1)
      K.mat4Points(m, 2, all, 1, out, 4, n)
      near(out, then, 2e-6)
      then.set(all)
      then.set(out.subarray(4, 4 + n * 3), 1)
      K.mat4Points(m, 2, all, 1, all, 1, n)
      expect([...all]).toEqual([...then.subarray(0, all.length)])
    }
  })

  it('mat4Invert, near and far away', () => {
    for (const far of [1, 100, 10000])
      for (let t = 0; t < 100; t++) {
        const m = placed(far)
        const inverse = new Float32Array(19)
        const det = K.mat4Invert(Float32Array.of(9, ...m), 1, inverse, 3)
        near(product(m, inverse.subarray(3)), ONE, 3e-6 * far)
        near(product(inverse.subarray(3), m), ONE, 3e-6 * far)
        // the size of what it makes of a cube
        const [x, y, z] = [0, 4, 8].map((c) => m.subarray(c, c + 3))
        const volume =
          x[0] * (y[1] * z[2] - y[2] * z[1]) -
          x[1] * (y[0] * z[2] - y[2] * z[0]) +
          x[2] * (y[0] * z[1] - y[1] * z[0])
        near([det], [volume], 4e-6)
        expect(Math.sign(det)).toBe(Math.sign(volume))
      }
    // not only for matrices that place something
    for (let t = 0; t < 100; t++) {
      const m = numbers(16)
      for (let k = 0; k < 16; k += 5) m[k] += 3
      const inverse = new Float32Array(16)
      const det = K.mat4Invert(m, 0, inverse, 0)
      near(product(m, inverse), ONE, 2e-6)
      // and over the matrix itself: it is back where it was, and so is the determinant
      const back = m.slice()
      near([det * K.mat4Invert(back, 0, back, 0)], [det * det], 1e-3)
      near([det * K.mat4Invert(back, 0, back, 0)], [1], 2e-6)
      near(back, m, 3e-6)
    }
  })

  it('mat4Invert writes nothing where there is no inverse, or none a single can hold', () => {
    const flat = Float32Array.from(ONE)
    flat[5] = 0
    for (const m of [
      flat,
      new Float32Array(16),
      Float32Array.from(ONE, (x) => x * 1e-12),
      Float32Array.from(ONE, (x) => x * 1e12),
      Float32Array.from(ONE, (x) => x || NaN),
    ]) {
      const out = new Float32Array(16).fill(5)
      expect(K.mat4Invert(m, 0, out, 0)).toBe(0)
      expect([...out]).toEqual(Array(16).fill(5))
    }
  })

  it('mat4Compose sizes, then turns, then moves', () => {
    for (let t = 0; t < 50; t++) {
      const [p, q, s, v] = [numbers(3), unit(), numbers(3), numbers(4)]
      const m = got(18, (out) => K.compose(p, q, s, out, 2)).subarray(2)
      const sized = Float32Array.from([0, 1, 2], (k) => s[k] * v[k])
      const turned = got(4, (out) =>
        K.rotate(q, Float32Array.of(...sized, 0), out)
      )
      near(
        [0, 1, 2, 3].map((r) => sum(3, (k) => m[k * 4 + r] * v[k]) + m[12 + r]),
        [turned[0] + p[0], turned[1] + p[1], turned[2] + p[2], 1],
        6e-7
      )
    }
  })
})

describe('quaternions', () => {
  // q v q*, in doubles
  const mul = (a: ArrayLike<number>, b: ArrayLike<number>) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] + a[1] * b[3] + a[2] * b[0] - a[0] * b[2],
    a[3] * b[2] + a[2] * b[3] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ]
  it('quatMultiply and quatRotate', () => {
    for (let t = 0; t < 100; t++) {
      const [a, b, v] = [unit(), unit(), numbers(4)]
      near(
        got(4, (out) => K.times(a, b, out)),
        mul(a, b),
        3e-7
      )
      const turned = mul(mul(a, [v[0], v[1], v[2], 0]), [
        -a[0],
        -a[1],
        -a[2],
        a[3],
      ])
      near(
        got(4, (out) => K.rotate(a, v, out)),
        [turned[0], turned[1], turned[2], v[3]],
        7e-7
      )
    }
    // a quarter turn about z takes x to y
    const quarter = Float32Array.of(0, 0, Math.SQRT1_2, Math.SQRT1_2)
    near(
      got(4, (out) => K.rotate(quarter, Float32Array.of(1, 0, 0, 0), out)),
      [0, 1, 0, 0],
      1e-7
    )
  })

  /** In doubles, by the angle between them. */
  const slerp = (a: Float32Array, b: Float32Array, t: number) => {
    const cosine = sum(4, (k) => a[k] * b[k])
    const to = cosine < 0 ? b.map((x) => -x) : b
    const angle = 2 * Math.asin(Math.hypot(...a.map((x, k) => x - to[k])) / 2)
    const [p, q] =
      angle < 1e-9
        ? [1 - t, t]
        : [(1 - t) * angle, t * angle].map((x) => Math.sin(x) / Math.sin(angle))
    return Array.from(a, (x, k) => x * p + to[k] * q)
  }
  it('quatSlerp, close to each other and far apart', () => {
    for (let i = 0; i < 300; i++) {
      const a = unit()
      const by = 10 ** -(i % 8)
      let b = unit()
      if (i % 3) {
        b = a.map((x, k) => x + b[k] * by)
        const long = Math.hypot(...b)
        b = b.map((x) => (i % 2 ? x : -x) / long)
      }
      const t = Math.fround(random())
      const at = got(4, (out) => K.slerp(a, b, t, out))
      near(at, slerp(a, b, t), 3e-7)
      near([Math.hypot(...at)], [1], 3e-7)
    }
  })

  it('quatSlerp starts at one, ends at the other, and stays between them', () => {
    for (let i = 0; i < 20; i++) {
      const [a, b] = [unit(), unit()]
      const to = sum(4, (k) => a[k] * b[k]) < 0 ? b.map((x) => -x) : b
      for (const t of [0, -3])
        near(
          got(4, (o) => K.slerp(a, b, t, o)),
          a,
          0
        )
      for (const t of [1, 9])
        near(
          got(4, (o) => K.slerp(a, b, t, o)),
          to,
          0
        )
    }
    const a = unit()
    near(
      got(4, (out) => K.slerp(a, a, 0.3, out)),
      a,
      1.2e-7
    )
    expect(got(4, (out) => K.slerp(a, a, NaN, out))[0]).toBeNaN()
  })

  it('quatSlerps does the same for any number of them, also in place', () => {
    for (let n = 0; n < 11; n++) {
      const all = () =>
        Float32Array.from([...Array(n)].flatMap(() => [...unit()]))
      const [a, b] = [all(), all()]
      const want = new Float32Array(n * 4 + 2).fill(3)
      for (let i = 0; i < n * 4; i += 4)
        want.set(
          got(4, (out) =>
            K.slerp(a.slice(i, i + 4), b.slice(i, i + 4), 0.3, out)
          ),
          i
        )
      const out = new Float32Array(n * 4 + 3).fill(3)
      K.quatSlerps(inside(a, 2), 2, inside(b, 5), 5, 0.3, out, 1, n)
      near(out, [3, ...want], 1.2e-7)
      K.quatSlerps(a, 0, b, 0, 0.3, b, 0, n)
      near(b, want.subarray(0, n * 4), 1.2e-7)
    }
  })
})

it('the slerp in JavaScript of docs/linear-algebra.md is as close', () => {
  const page = readFileSync(
    join(import.meta.dir, '../docs/linear-algebra.md'),
    'utf8'
  )
  const code = page.match(/\/\*\* From rotation[\s\S]*?(?=```)/)![0]
  const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(code)
  const theirs = new Function(`${js}; return slerp`)()
  for (let i = 0; i < 300; i++) {
    const a = unit()
    const b = i % 5 ? unit() : a
    for (const t of [0, 1, random()])
      near(
        got(4, (out) => theirs(a, b, t, out)),
        got(4, (out) => K.slerp(a, b, t, out)),
        4e-7
      )
  }
})

it('the bones of docs/linear-algebra.md end up where their parents take them', async () => {
  const page = readFileSync(
    join(import.meta.dir, '../docs/linear-algebra.md'),
    'utf8'
  )
  const { pose } = await loadFile(
    page.match(/```typescript\n(\/\/ bones[\s\S]*?)```/)![1]
  )
  const n = 12
  const parents = Int32Array.from({ length: n }, (_, i) => (i * 7) % (i || 1))
  const [moves, sizes] = [numbers(n * 3), numbers(n * 3).map((x) => 1 + x / 4)]
  const turns = Float32Array.from([...Array(n)].flatMap(() => [...unit()]))
  const world = new Float32Array(n * 16)
  pose(moves, turns, sizes, parents, world, n)
  const want: number[][] = []
  for (let i = 0; i < n; i++) {
    const own = got(16, (out) =>
      K.compose(
        moves.slice(i * 3, i * 3 + 3),
        turns.slice(i * 4, i * 4 + 4),
        sizes.slice(i * 3, i * 3 + 3),
        out,
        0
      )
    )
    want.push(i ? product(want[parents[i]], own) : [...own])
  }
  near(world, want.flat(), 2e-6)
})
