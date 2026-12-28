/**
 * Real kernels, against the plain JavaScript each one stands in for.
 *
 * `nearest` is the one this package is being built for (board #5964): tosijs-3d's search for the point
 * of a body nearest to each of thousands of points, which has to agree with its JavaScript to 0.02 mm.
 */
import { describe, expect, it } from 'bun:test'
import { compileKernels } from './compiler'
import { corpus, kernelsIn, load, loadFile } from './kernels.probe'

let seed = 1
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const floats = (n: number) =>
  Float32Array.from({ length: n }, () => random() * 2 - 1)

for (const name of ['linalg', 'resident', 'heat-and-noise'])
  it(`${name}: every kernel compiles, with no warnings`, () => {
    const { results, warnings } = compileKernels(
      kernelsIn(corpus(`${name}.kernels`))
    )
    expect(results.filter((r) => !r.success)).toEqual([])
    expect(warnings).toEqual([])
  })

describe('linalg', () => {
  const dot = (a: Float32Array, b: Float32Array) =>
    a.reduce((sum, x, i) => sum + x * b[i], 0)

  it('dot and norm_sq, and the same on a part of a longer array', async () => {
    const m = await load(corpus('linalg.kernels'))
    for (const n of [4, 16, 64, 256]) {
      const a = floats(n)
      const b = floats(n)
      expect(m.dot(a, b, n)).toBeCloseTo(dot(a, b), 3)
      expect(m.norm_sq(a, n)).toBeCloseTo(dot(a, a), 3)
      const long = floats(n * 3)
      const part = long.subarray(n, n * 2)
      expect(m.dot_at(long, n, a, n)).toBeCloseTo(dot(part, a), 3)
      expect(m.norm_sq_at(long, n, n)).toBeCloseTo(dot(part, part), 3)
    }
  })
})

describe('resident', () => {
  it('dots: every row of a table against one query', async () => {
    const m = await load(corpus('resident.kernels'))
    const [rows, width] = [50, 64]
    const table = m.buffer(Float32Array, rows * width)
    table.set(floats(rows * width))
    const query = floats(width)
    const out = new Float32Array(rows)
    m.dots(table, query, out, rows, width)
    out.forEach((got, r) => {
      let want = 0
      for (let k = 0; k < width; k++) want += table[r * width + k] * query[k]
      expect(got).toBeCloseTo(want, 3)
    })
  })
})

type Point = [number, number, number]
const minus = (a: Point, b: Point): Point => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
const dot3 = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/** The squared distance from a point to a triangle, the long way. */
function toTriangle(p: Point, [A, B, C]: Point[]): number {
  const toEdge = (from: Point, to: Point) => {
    const e = minus(to, from)
    const v = minus(p, from)
    const t = Math.max(0, Math.min(1, dot3(v, e) / dot3(e, e)))
    const d: Point = [v[0] - t * e[0], v[1] - t * e[1], v[2] - t * e[2]]
    return dot3(d, d)
  }
  const n = cross(minus(B, A), minus(C, A))
  const inside = [
    [A, B],
    [B, C],
    [C, A],
  ].every(([u, v]) => dot3(cross(n, minus(v, u)), minus(p, u)) >= 0)
  return inside
    ? dot3(n, minus(p, A)) ** 2 / dot3(n, n)
    : Math.min(toEdge(A, B), toEdge(B, C), toEdge(C, A))
}

/** A lumpy ball about a metre and a half across: a stand-in for a body. */
function body(steps: number): Point[][] {
  const at = (i: number, j: number): Point => {
    const [u, v] = [(i / steps) * Math.PI, (j / steps) * 2 * Math.PI]
    const r = 0.7 + 0.15 * Math.sin(3 * u) * Math.cos(4 * v)
    return [
      r * Math.sin(u) * Math.cos(v),
      r * Math.cos(u),
      r * Math.sin(u) * Math.sin(v),
    ]
  }
  const triangles: Point[][] = []
  for (let i = 0; i < steps; i++)
    for (let j = 0; j < steps; j++) {
      const [a, b, c, d] = [
        at(i, j),
        at(i + 1, j),
        at(i + 1, j + 1),
        at(i, j + 1),
      ]
      if (i < steps - 1) triangles.push([a, b, c])
      if (i > 0) triangles.push([a, c, d])
    }
  return triangles
}

/**
 * Packs a body as `nearest` reads it: for each cell of a grid its triangles in fours, 28 numbers each,
 * four of a kind side by side. Its comments give the order; this is it, written out.
 */
function pack(triangles: Point[][], cells: number, room: any) {
  const all = triangles.flat()
  const low = [0, 1, 2].map((k) => Math.min(...all.map((p) => p[k])))
  const high = [0, 1, 2].map((k) => Math.max(...all.map((p) => p[k])))
  const cell = Math.max(...high.map((h, k) => h - low[k])) / cells
  const size = high.map((h, k) => Math.floor((h - low[k]) / cell) + 1)
  const inCell: number[][] = Array.from(
    { length: size[0] * size[1] * size[2] },
    () => []
  )
  triangles.forEach((t, id) => {
    const [lo, hi] = [Math.min, Math.max].map((f) =>
      [0, 1, 2].map((k) =>
        Math.floor((f(...t.map((p) => p[k])) - low[k]) / cell)
      )
    )
    for (let z = lo[2]; z <= hi[2]; z++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let x = lo[0]; x <= hi[0]; x++)
          inCell[(z * size[1] + y) * size[0] + x].push(id)
  })
  const start = room.buffer(Int32Array, inCell.length + 1)
  const fours = inCell.flatMap((ids, c) => {
    const groups = Array.from({ length: Math.ceil(ids.length / 4) }, (_, g) =>
      ids.slice(g * 4, g * 4 + 4)
    )
    start[c + 1] = start[c] + groups.length
    return groups
  })
  const G = room.buffer(Float32Array, fours.length * 112)
  fours.forEach((ids, g) => {
    for (let lane = 0; lane < 4; lane++) {
      const id = ids[lane] ?? ids[0]
      const [A, B, C] = triangles[id]
      const [b, c, s] = [minus(B, A), minus(C, A), minus(C, B)]
      const n = cross(b, c)
      const long = Math.sqrt(dot3(n, n))
      const row = [
        ...A,
        ...b,
        ...c,
        1 / dot3(b, b),
        1 / dot3(c, c),
        1 / dot3(s, s),
        ...n.map((x) => x / long),
        ...cross(n, b),
        ...cross(n, s),
        ...cross(c, n),
        id,
      ]
      row.forEach((x, slot) => (G[g * 112 + slot * 4 + lane] = x))
    }
  })
  const box = room.buffer(Float32Array, 4)
  box.set([...low, cell])
  const dims = room.buffer(Int32Array, 4)
  dims.set([...size, Math.max(...size)])
  return { start, G, box, dims }
}

describe('nearest', () => {
  it('agrees with JavaScript to 0.02 mm, near a body, on it and far from it', async () => {
    const m = await loadFile(corpus('nearest.kernels.ts'))
    const triangles = body(24)
    const room = m.space()
    const { start, G, box, dims } = pack(triangles, 8, room)
    const points: Point[] = [
      ...Array.from(
        { length: 300 },
        (): Point => [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1]
      ),
      ...triangles.slice(0, 50).map((t) => t[0]),
      [4, -3, 2],
    ]
    const n = points.length
    const [out, which] = [new Float32Array(n), new Float32Array(n)]
    m.nearest(
      new Float32Array(points.flat()),
      start,
      G,
      box,
      dims,
      out,
      which,
      n
    )
    const metres = points.map((p, i) => {
      const want = Math.sqrt(
        Math.min(...triangles.map((t) => toTriangle(p, t)))
      )
      // the distance it gives, and the distance to the triangle it names
      return [
        Math.sqrt(out[i]) - want,
        Math.sqrt(toTriangle(p, triangles[which[i]])) - want,
      ]
    })
    expect(Math.max(...metres.flat().map(Math.abs))).toBeLessThan(0.00002)

    // and its memory comes back when the body goes
    room.free()
    const { nearest } = m
    expect(() => nearest(out, start, G, box, dims, out, which, 1)).toThrow(
      /after the space it was in was freed/
    )
    m.buffer(Float32Array, 16 * 1024 * 1024) // all 64 MB
  })

  it('many bodies, one after another, in room for one', async () => {
    const triangles = body(24)
    const m = await loadFile(corpus('nearest.kernels.ts'), {
      memory: 1024 * 1024,
    })
    const far = new Float32Array([4, -3, 2])
    const want = Math.sqrt(
      Math.min(...triangles.map((t) => toTriangle([4, -3, 2], t)))
    )
    for (let i = 0; i < 20; i++) {
      const room = m.space()
      const { start, G, box, dims } = pack(triangles, 8, room)
      const [out, which] = [new Float32Array(1), new Float32Array(1)]
      m.nearest(far, start, G, box, dims, out, which, 1)
      expect(Math.abs(Math.sqrt(out[0]) - want)).toBeLessThan(0.00002)
      room.free()
    }
  })
})
