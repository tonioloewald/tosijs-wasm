/**
 * `nearest` in plain JavaScript, the slow and sure way: every triangle, one at a time, in doubles. It is what
 * `nearest.kernels.ts` is checked against, so it takes the same arguments and writes the same arrays.
 */
export function nearestPlain(
  P: Float32Array,
  start: Int32Array,
  G: Float32Array,
  _box: Float32Array,
  _dims: Int32Array,
  out: Float32Array,
  tri: Float32Array,
  n: number
): number {
  const groups = start[start.length - 1]
  for (let v = 0; v < n; v++) {
    const p: Point = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    let best = Infinity
    for (let g = 0; g < groups; g++)
      for (let lane = 0; lane < 4; lane++) {
        const at = (slot: number) => G[g * 112 + slot * 4 + lane]
        const A: Point = [at(0), at(1), at(2)]
        const d = toTriangle(p, [
          A,
          [A[0] + at(3), A[1] + at(4), A[2] + at(5)],
          [A[0] + at(6), A[1] + at(7), A[2] + at(8)],
        ])
        if (d < best) {
          best = d
          tri[v] = at(24)
        }
      }
    out[v] = best
  }
  return 0
}

/** The same for `nearest-tree.kernels.ts`, whose triangles are packed alike. */
export function nearestTreePlain(
  P: Float32Array,
  _sides: Float32Array,
  G: Float32Array,
  _later: Int32Array,
  _offs: Float32Array,
  out: Float32Array,
  tri: Float32Array,
  inner: number,
  n: number
): void {
  nearestPlain(P, Int32Array.of(inner + 1), G, P, _later, out, tri, n)
}

export type Point = [number, number, number]
export const minus = (a: Point, b: Point): Point => [
  a[0] - b[0],
  a[1] - b[1],
  a[2] - b[2],
]
export const dot3 = (a: Point, b: Point) =>
  a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Point, b: Point): Point => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/** The squared distance from a point to a triangle, the long way. */
export function toTriangle(p: Point, [A, B, C]: Point[]): number {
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
