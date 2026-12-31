// The search of nearest.kernels.ts through a tree of boxes instead of a grid. tosijs-3d's remesh is why: where the
// triangles are small, a cell of a grid holds dozens of them.

import type { Checked, i32 } from '../kernel'
import type { nearestTreePlain } from './nearest-plain'

/**
 * The nearest triangle to each of n points, through a tree of boxes. Inner box k has halves 2k + 1 and 2k + 2,
 * whose six sides are in `sides` from k * 12: the lower x of both, the upper x of both, then y and z. A leaf holds
 * up to four triangles, 28 numbers each side by side, at (k - inner) * 112 in G. `later` and `offs` are room for the
 * boxes still to look at.
 */
export function nearestTree(
  P: Float32Array,
  sides: Float32Array,
  G: Float32Array,
  later: Int32Array,
  offs: Float32Array,
  out: Float32Array,
  tri: Float32Array,
  inner: i32,
  n: i32
): Checked<void, typeof nearestTreePlain, 0.00002> {
  const zero = f32x4_splat(0.0)
  const one = f32x4_splat(1.0)
  let hint = inner
  for (let v = 0; v < n; v++) {
    const X = f32x4_splat(P[v * 3])
    const Y = f32x4_splat(P[v * 3 + 1])
    const Z = f32x4_splat(P[v * 3 + 2])
    let best = 1000000.0
    let who = 0.0 - 1.0
    // The last point's leaf first: its triangles are near this one too. Then the whole tree.
    let node = hint
    later[0] = 0
    offs[0] = 0
    let top = 1
    let off = 0.0
    while (true) {
      if (off < best) {
        if (node < inner) {
          const s = node * 48
          const x = f32x4_max(
            zero,
            f32x4_max(
              f32x4_sub(f32x4_load(sides, s), X),
              f32x4_sub(X, f32x4_load(sides, s + 8))
            )
          )
          const y = f32x4_max(
            zero,
            f32x4_max(
              f32x4_sub(f32x4_load(sides, s + 16), Y),
              f32x4_sub(Y, f32x4_load(sides, s + 24))
            )
          )
          const z = f32x4_max(
            zero,
            f32x4_max(
              f32x4_sub(f32x4_load(sides, s + 32), Z),
              f32x4_sub(Z, f32x4_load(sides, s + 40))
            )
          )
          const both = f32x4_add(
            f32x4_add(f32x4_mul(x, x), f32x4_mul(y, y)),
            f32x4_mul(z, z)
          )
          const l = f32x4_extract_lane(both, 0)
          const r = f32x4_extract_lane(both, 1)
          const right = r < l ? 1 : 0
          later[top] = 2 * node + 2 - right
          offs[top] = Math.max(l, r)
          top += 1
          node = 2 * node + 1 + right
          off = Math.min(l, r)
          continue
        }
        const o = (node - inner) * 448
        const before = best
        let ax = f32x4_sub(X, f32x4_load(G, o))
        let ay = f32x4_sub(Y, f32x4_load(G, o + 16))
        let az = f32x4_sub(Z, f32x4_load(G, o + 32))
        let bx = f32x4_load(G, o + 48)
        let by = f32x4_load(G, o + 64)
        let bz = f32x4_load(G, o + 80)
        let cx = f32x4_load(G, o + 96)
        let cy = f32x4_load(G, o + 112)
        let cz = f32x4_load(G, o + 128)
        let t = f32x4_max(
          zero,
          f32x4_min(
            one,
            f32x4_mul(
              f32x4_add(
                f32x4_add(f32x4_mul(ax, bx), f32x4_mul(ay, by)),
                f32x4_mul(az, bz)
              ),
              f32x4_load(G, o + 144)
            )
          )
        )
        let dx = f32x4_sub(ax, f32x4_mul(t, bx))
        let dy = f32x4_sub(ay, f32x4_mul(t, by))
        let dz = f32x4_sub(az, f32x4_mul(t, bz))
        let d = f32x4_add(
          f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dy, dy)),
          f32x4_mul(dz, dz)
        )
        t = f32x4_max(
          zero,
          f32x4_min(
            one,
            f32x4_mul(
              f32x4_add(
                f32x4_add(f32x4_mul(ax, cx), f32x4_mul(ay, cy)),
                f32x4_mul(az, cz)
              ),
              f32x4_load(G, o + 160)
            )
          )
        )
        dx = f32x4_sub(ax, f32x4_mul(t, cx))
        dy = f32x4_sub(ay, f32x4_mul(t, cy))
        dz = f32x4_sub(az, f32x4_mul(t, cz))
        d = f32x4_min(
          d,
          f32x4_add(
            f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dy, dy)),
            f32x4_mul(dz, dz)
          )
        )
        let qx = f32x4_sub(ax, bx)
        let qy = f32x4_sub(ay, by)
        let qz = f32x4_sub(az, bz)
        let sx = f32x4_sub(cx, bx)
        let sy = f32x4_sub(cy, by)
        let sz = f32x4_sub(cz, bz)
        t = f32x4_max(
          zero,
          f32x4_min(
            one,
            f32x4_mul(
              f32x4_add(
                f32x4_add(f32x4_mul(qx, sx), f32x4_mul(qy, sy)),
                f32x4_mul(qz, sz)
              ),
              f32x4_load(G, o + 176)
            )
          )
        )
        dx = f32x4_sub(qx, f32x4_mul(t, sx))
        dy = f32x4_sub(qy, f32x4_mul(t, sy))
        dz = f32x4_sub(qz, f32x4_mul(t, sz))
        d = f32x4_min(
          d,
          f32x4_add(
            f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dy, dy)),
            f32x4_mul(dz, dz)
          )
        )
        let h = f32x4_add(
          f32x4_add(
            f32x4_mul(ax, f32x4_load(G, o + 192)),
            f32x4_mul(ay, f32x4_load(G, o + 208))
          ),
          f32x4_mul(az, f32x4_load(G, o + 224))
        )
        let u = f32x4_add(
          f32x4_add(
            f32x4_mul(ax, f32x4_load(G, o + 240)),
            f32x4_mul(ay, f32x4_load(G, o + 256))
          ),
          f32x4_mul(az, f32x4_load(G, o + 272))
        )
        let w = f32x4_add(
          f32x4_add(
            f32x4_mul(qx, f32x4_load(G, o + 288)),
            f32x4_mul(qy, f32x4_load(G, o + 304))
          ),
          f32x4_mul(qz, f32x4_load(G, o + 320))
        )
        let y = f32x4_add(
          f32x4_add(
            f32x4_mul(ax, f32x4_load(G, o + 336)),
            f32x4_mul(ay, f32x4_load(G, o + 352))
          ),
          f32x4_mul(az, f32x4_load(G, o + 368))
        )
        let inside = f32x4_ge(f32x4_min(u, f32x4_min(w, y)), zero)
        d = f32x4_select(inside, f32x4_mul(h, h), d)
        let id = Math.trunc(o / 4) + 96
        if (f32x4_extract_lane(d, 0) < best) {
          best = f32x4_extract_lane(d, 0)
          who = G[id]
        }
        if (f32x4_extract_lane(d, 1) < best) {
          best = f32x4_extract_lane(d, 1)
          who = G[id + 1]
        }
        if (f32x4_extract_lane(d, 2) < best) {
          best = f32x4_extract_lane(d, 2)
          who = G[id + 2]
        }
        if (f32x4_extract_lane(d, 3) < best) {
          best = f32x4_extract_lane(d, 3)
          who = G[id + 3]
        }
        if (best < before) hint = node
      }
      if (top === 0) break
      top -= 1
      node = later[top]
      off = offs[top]
    }
    out[v] = best
    tri[v] = who
  }
}
