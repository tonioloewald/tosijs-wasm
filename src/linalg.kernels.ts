/**
 * Linear algebra for kernels, all of it in singles:
 *
 *     import { dot } from 'tosijs-wasm/linalg.kernels'
 *
 * and for JavaScript, from a file of kernels that passes on what you want:
 *
 *     export { multiply, topMatches } from 'tosijs-wasm/linalg.kernels'
 *
 * After an array comes where to start in it, counted in elements: `dot(table, row * width, query, 0, width)`. A part of
 * an array that stays in the kernels' memory can't be passed as an array of its own.
 *
 * A vector of three is an `f32x4` with x, y and z, whose fourth lane is free. A quaternion is x, y, z, w.
 *
 * A 4 by 4 matrix is 16 numbers, column after column, as in WebGL, WebGPU and three.js: numbers 12, 13 and 14 say how
 * far it moves things. Babylon.js has the same numbers, and names a product the other way round: its `a.multiply(b)`
 * is `b` times `a` here.
 */
import type { f32, f64, i32 } from './kernel.js'

// ---------------------------------------------------------------- vectors of any length

/** The dot product of `n` numbers of `a`, from number `i`, and of `b`, from number `j`. */
export function dot(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  n: i32
): f32 {
  // four sums, so that none has to wait for the one before it
  let p = f32x4_splat(0)
  let q = f32x4_splat(0)
  let r = f32x4_splat(0)
  let s = f32x4_splat(0)
  let k = 0
  for (; k <= n - 16; k += 16) {
    const x = (i + k) * 4
    const y = (j + k) * 4
    p = f32x4_add(p, f32x4_mul(f32x4_load(a, x), f32x4_load(b, y)))
    q = f32x4_add(q, f32x4_mul(f32x4_load(a, x + 16), f32x4_load(b, y + 16)))
    r = f32x4_add(r, f32x4_mul(f32x4_load(a, x + 32), f32x4_load(b, y + 32)))
    s = f32x4_add(s, f32x4_mul(f32x4_load(a, x + 48), f32x4_load(b, y + 48)))
  }
  for (; k <= n - 4; k += 4) {
    const c = f32x4_load(a, (i + k) * 4)
    p = f32x4_add(p, f32x4_mul(c, f32x4_load(b, (j + k) * 4)))
  }
  let sum = sum4(f32x4_add(f32x4_add(p, q), f32x4_add(r, s)))
  for (; k < n; k++) sum += a[i + k] * b[j + k]
  return sum
}

/** How far `n` numbers of `a`, from number `i`, are from those of `b`, from number `j`, squared. */
export function distanceSquared(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  n: i32
): f32 {
  let p = f32x4_splat(0)
  let q = f32x4_splat(0)
  let r = f32x4_splat(0)
  let s = f32x4_splat(0)
  let k = 0
  for (; k <= n - 16; k += 16) {
    const x = (i + k) * 4
    const y = (j + k) * 4
    const c = f32x4_sub(f32x4_load(a, x), f32x4_load(b, y))
    const d = f32x4_sub(f32x4_load(a, x + 16), f32x4_load(b, y + 16))
    const e = f32x4_sub(f32x4_load(a, x + 32), f32x4_load(b, y + 32))
    const f = f32x4_sub(f32x4_load(a, x + 48), f32x4_load(b, y + 48))
    p = f32x4_add(p, f32x4_mul(c, c))
    q = f32x4_add(q, f32x4_mul(d, d))
    r = f32x4_add(r, f32x4_mul(e, e))
    s = f32x4_add(s, f32x4_mul(f, f))
  }
  for (; k <= n - 4; k += 4) {
    const c = f32x4_sub(f32x4_load(a, (i + k) * 4), f32x4_load(b, (j + k) * 4))
    p = f32x4_add(p, f32x4_mul(c, c))
  }
  let sum = sum4(f32x4_add(f32x4_add(p, q), f32x4_add(r, s)))
  for (; k < n; k++) {
    const c = a[i + k] - b[j + k]
    sum += c * c
  }
  return sum
}

/** Adds `n` numbers of `a`, from number `i`, each times `by`, to those of `out`, from number `o`. */
export function addScaled(
  a: Float32Array,
  i: i32,
  by: f32,
  out: Float32Array,
  o: i32,
  n: i32
): void {
  const all = f32x4_splat(by)
  let k = 0
  for (; k <= n - 8; k += 8) {
    const x = (i + k) * 4
    const y = (o + k) * 4
    const p = f32x4_mul(f32x4_load(a, x), all)
    const q = f32x4_mul(f32x4_load(a, x + 16), all)
    f32x4_store(out, y, f32x4_add(f32x4_load(out, y), p))
    f32x4_store(out, y + 16, f32x4_add(f32x4_load(out, y + 16), q))
  }
  for (; k < n; k++) out[o + k] += a[i + k] * by
}

/**
 * Makes each row of a table 1 long. Then the dot product of two rows is the cosine of the angle between them. A row
 * of nothing but 0 stays as it is.
 */
export function normalizeRows(
  table: Float32Array,
  i: i32,
  rows: i32,
  width: i32
): void {
  for (let row = 0; row < rows; row++) {
    const at = i + row * width
    const square = dot(table, at, table, at, width)
    if (square > 1e-30 && square < 1e38)
      scale(table, at, 1 / Math.sqrt(square), width)
    else normalizeFar(table, at, width)
  }
}

/** Of numbers whose squares are too large or too small for a single. */
function normalizeFar(xs: Float32Array, i: i32, n: i32): void {
  let square = 0.0
  for (let k = i; k < i + n; k++) {
    const x: f64 = xs[k]
    square += x * x
  }
  if (!(square > 0)) return
  const by = 1 / Math.sqrt(square)
  for (let k = i; k < i + n; k++) {
    const x: f64 = xs[k]
    xs[k] = x * by
  }
}

function scale(xs: Float32Array, i: i32, by: f32, n: i32): void {
  const all = f32x4_splat(by)
  let k = i
  for (; k <= i + n - 4; k += 4)
    f32x4_store(xs, k * 4, f32x4_mul(f32x4_load(xs, k * 4), all))
  for (; k < i + n; k++) xs[k] *= by
}

/**
 * The rows of a table with the largest dot product with the query, the largest first: their numbers in `which`, and the
 * products in `scores`. Both are filled from their start, and need room for `count`. Gives how many there are: fewer than `count` if the table has
 * fewer. Of two that are equal the first row comes first, and a row whose product is NaN is left out.
 */
export function topMatches(
  table: Float32Array,
  i: i32,
  rows: i32,
  width: i32,
  query: Float32Array,
  j: i32,
  count: i32,
  which: Int32Array,
  scores: Float32Array
): i32 {
  if (count <= 0) return 0
  let have = 0
  for (let row = 0; row < rows; row++) {
    const score = dot(table, i + row * width, query, j, width)
    if (score !== score) continue
    if (have === count && score <= scores[count - 1]) continue
    let at = have
    if (have < count) have++
    else at = count - 1
    for (; at > 0 && score > scores[at - 1]; at--) {
      scores[at] = scores[at - 1]
      which[at] = which[at - 1]
    }
    scores[at] = score
    which[at] = row
  }
  return have
}

/**
 * The matrix `a`, of `rows` by `n`, times the matrix `b`, of `n` by `columns`. Each is row after row. `out` can't be one of
 * the two. With 1 column it is a matrix times a vector.
 */
export function multiply(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  out: Float32Array,
  o: i32,
  rows: i32,
  n: i32,
  columns: i32
): void {
  if (columns === 1) {
    for (let row = 0; row < rows; row++)
      out[o + row] = dot(a, i + row * n, b, j, n)
    return
  }
  // blocks of 4 rows by 8 columns, whose sums all stay out of memory until they are done
  const wide = columns - (columns % 8)
  let row = 0
  for (; row <= rows - 4; row += 4)
    for (let column = 0; column < wide; column += 8)
      block(
        a,
        i + row * n,
        b,
        j + column,
        out,
        o + row * columns + column,
        n,
        columns
      )
  // the columns that are left over, up to 4 at a time
  for (let column = wide; column < columns; column += 4) {
    const some = Math.min(columns - column, 4)
    const from = j + column
    for (let r = 0; r < row; r += 4)
      fourRows(
        a,
        i + r * n,
        b,
        from,
        out,
        o + r * columns + column,
        n,
        columns,
        some
      )
  }
  // and the rows
  for (; row < rows; row++) {
    const at = i + row * n
    const to = o + row * columns
    if (columns >= 32) wholeRow(a, at, b, j, out, to, n, columns)
    else
      for (let c = 0; c < columns; c += 4) {
        const some = Math.min(columns - c, 4)
        someOfRow(a, at, b, j + c, out, to + c, n, columns, some)
      }
  }
}

function block(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  out: Float32Array,
  o: i32,
  n: i32,
  columns: i32
): void {
  let p0 = f32x4_splat(0)
  let p1 = f32x4_splat(0)
  let q0 = f32x4_splat(0)
  let q1 = f32x4_splat(0)
  let r0 = f32x4_splat(0)
  let r1 = f32x4_splat(0)
  let s0 = f32x4_splat(0)
  let s1 = f32x4_splat(0)
  for (let k = 0; k < n; k++) {
    const at = (j + k * columns) * 4
    const u = f32x4_load(b, at)
    const v = f32x4_load(b, at + 16)
    const p = f32x4_splat(a[i + k])
    const q = f32x4_splat(a[i + n + k])
    const r = f32x4_splat(a[i + n * 2 + k])
    const s = f32x4_splat(a[i + n * 3 + k])
    p0 = f32x4_add(p0, f32x4_mul(p, u))
    p1 = f32x4_add(p1, f32x4_mul(p, v))
    q0 = f32x4_add(q0, f32x4_mul(q, u))
    q1 = f32x4_add(q1, f32x4_mul(q, v))
    r0 = f32x4_add(r0, f32x4_mul(r, u))
    r1 = f32x4_add(r1, f32x4_mul(r, v))
    s0 = f32x4_add(s0, f32x4_mul(s, u))
    s1 = f32x4_add(s1, f32x4_mul(s, v))
  }
  const to = o * 4
  const line = columns * 4
  f32x4_store(out, to, p0)
  f32x4_store(out, to + 16, p1)
  f32x4_store(out, to + line, q0)
  f32x4_store(out, to + line + 16, q1)
  f32x4_store(out, to + line * 2, r0)
  f32x4_store(out, to + line * 2 + 16, r1)
  f32x4_store(out, to + line * 3, s0)
  f32x4_store(out, to + line * 3 + 16, s1)
}

/** The first `some` numbers from number `i` on, and 0. */
function loadSome(xs: Float32Array, i: i32, some: i32): f32x4 {
  if (some === 4) return f32x4_load(xs, i * 4)
  if (some === 3) return load3(xs, i)
  const v = f32x4_replace_lane(f32x4_splat(0), 0, xs[i])
  if (some === 1) return v
  return f32x4_replace_lane(v, 1, xs[i + 1])
}

/** Puts the first `some` from number `i` on. */
function storeSome(xs: Float32Array, i: i32, v: f32x4, some: i32): void {
  if (some === 4) {
    f32x4_store(xs, i * 4, v)
    return
  }
  xs[i] = f32x4_extract_lane(v, 0)
  if (some > 1) xs[i + 1] = f32x4_extract_lane(v, 1)
  if (some > 2) xs[i + 2] = f32x4_extract_lane(v, 2)
}

/**
 * `some` columns of four rows, at most 4. Of fewer it loads 4 all the same, with the start of the next row of `b`, which
 * goes nowhere. Only in the last row is there none, so that one is loaded by itself.
 */
function fourRows(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  out: Float32Array,
  o: i32,
  n: i32,
  columns: i32,
  some: i32
): void {
  let p = f32x4_splat(0)
  let q = f32x4_splat(0)
  let r = f32x4_splat(0)
  let s = f32x4_splat(0)
  const last = n - 1
  for (let k = 0; k < last; k++) {
    const u = f32x4_load(b, (j + k * columns) * 4)
    p = f32x4_add(p, f32x4_mul(f32x4_splat(a[i + k]), u))
    q = f32x4_add(q, f32x4_mul(f32x4_splat(a[i + n + k]), u))
    r = f32x4_add(r, f32x4_mul(f32x4_splat(a[i + n * 2 + k]), u))
    s = f32x4_add(s, f32x4_mul(f32x4_splat(a[i + n * 3 + k]), u))
  }
  if (n > 0) {
    const u = loadSome(b, j + last * columns, some)
    p = f32x4_add(p, f32x4_mul(f32x4_splat(a[i + last]), u))
    q = f32x4_add(q, f32x4_mul(f32x4_splat(a[i + n + last]), u))
    r = f32x4_add(r, f32x4_mul(f32x4_splat(a[i + n * 2 + last]), u))
    s = f32x4_add(s, f32x4_mul(f32x4_splat(a[i + n * 3 + last]), u))
  }
  storeSome(out, o, p, some)
  storeSome(out, o + columns, q, some)
  storeSome(out, o + columns * 2, r, some)
  storeSome(out, o + columns * 3, s, some)
}

/** The same of one row. */
function someOfRow(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  out: Float32Array,
  o: i32,
  n: i32,
  columns: i32,
  some: i32
): void {
  let p = f32x4_splat(0)
  const last = n - 1
  for (let k = 0; k < last; k++) {
    const u = f32x4_load(b, (j + k * columns) * 4)
    p = f32x4_add(p, f32x4_mul(f32x4_splat(a[i + k]), u))
  }
  if (n > 0) {
    const u = loadSome(b, j + last * columns, some)
    p = f32x4_add(p, f32x4_mul(f32x4_splat(a[i + last]), u))
  }
  storeSome(out, o, p, some)
}

/** A row of a wide product, which takes the rows of `b` one after another. */
function wholeRow(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  out: Float32Array,
  o: i32,
  n: i32,
  columns: i32
): void {
  for (let c = 0; c < columns; c++) out[o + c] = 0
  for (let k = 0; k < n; k++)
    addScaled(b, j + k * columns, a[i + k], out, o, columns)
}

// ---------------------------------------------------------------- three or four numbers

/** The four, added up. */
export function sum4(v: f32x4): f32 {
  const pairs = f32x4_add(v, f32x4_shuffle(v, v, 2, 3, 0, 1))
  return f32x4_extract_lane(pairs, 0) + f32x4_extract_lane(pairs, 1)
}

/** Three numbers from number `i` on, and 0. It reads no fourth, which at the end of an array isn't there. */
export function load3(xs: Float32Array, i: i32): f32x4 {
  const x = f32x4_replace_lane(f32x4_splat(0), 0, xs[i])
  return f32x4_replace_lane(f32x4_replace_lane(x, 1, xs[i + 1]), 2, xs[i + 2])
}

/** Puts the first three at number `i` and the two after it. */
export function store3(xs: Float32Array, i: i32, v: f32x4): void {
  xs[i] = f32x4_extract_lane(v, 0)
  xs[i + 1] = f32x4_extract_lane(v, 1)
  xs[i + 2] = f32x4_extract_lane(v, 2)
}

/** The dot product of the first three. */
export function dot3(a: f32x4, b: f32x4): f32 {
  const v = f32x4_mul(a, b)
  return (
    f32x4_extract_lane(v, 0) +
    f32x4_extract_lane(v, 1) +
    f32x4_extract_lane(v, 2)
  )
}

/** The cross product of the first three, and 0. */
export function cross(a: f32x4, b: f32x4): f32x4 {
  const c = f32x4_sub(
    f32x4_mul(a, f32x4_shuffle(b, b, 1, 2, 0, 3)),
    f32x4_mul(f32x4_shuffle(a, a, 1, 2, 0, 3), b)
  )
  return f32x4_shuffle(c, c, 1, 2, 0, 3)
}

// ---------------------------------------------------------------- 4 by 4 matrices

/** The matrix at number `i` of `a` times the one at number `j` of `b`, put at number `o` of `out`, which can be either. */
export function mat4Multiply(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  out: Float32Array,
  o: i32
): void {
  const a0 = f32x4_load(a, i * 4)
  const a1 = f32x4_load(a, i * 4 + 16)
  const a2 = f32x4_load(a, i * 4 + 32)
  const a3 = f32x4_load(a, i * 4 + 48)
  const b0 = f32x4_load(b, j * 4)
  const b1 = f32x4_load(b, j * 4 + 16)
  const b2 = f32x4_load(b, j * 4 + 32)
  const b3 = f32x4_load(b, j * 4 + 48)
  f32x4_store(out, o * 4, combine(a0, a1, a2, a3, b0))
  f32x4_store(out, o * 4 + 16, combine(a0, a1, a2, a3, b1))
  f32x4_store(out, o * 4 + 32, combine(a0, a1, a2, a3, b2))
  f32x4_store(out, o * 4 + 48, combine(a0, a1, a2, a3, b3))
}

/** The four columns of a matrix, each times its number of `v`, added up. */
function combine(a: f32x4, b: f32x4, c: f32x4, d: f32x4, v: f32x4): f32x4 {
  return f32x4_add(
    f32x4_add(
      f32x4_mul(a, f32x4_shuffle(v, v, 0, 0, 0, 0)),
      f32x4_mul(b, f32x4_shuffle(v, v, 1, 1, 1, 1))
    ),
    f32x4_add(
      f32x4_mul(c, f32x4_shuffle(v, v, 2, 2, 2, 2)),
      f32x4_mul(d, f32x4_shuffle(v, v, 3, 3, 3, 3))
    )
  )
}

/** The matrix at number `i` of `m` times a vector of four. A point has 1 for its fourth, and a direction 0. */
export function mat4Transform(m: Float32Array, i: i32, v: f32x4): f32x4 {
  return combine(
    f32x4_load(m, i * 4),
    f32x4_load(m, i * 4 + 16),
    f32x4_load(m, i * 4 + 32),
    f32x4_load(m, i * 4 + 48),
    v
  )
}

/**
 * Moves `n` points by the matrix at number `i` of `m`. The points are x, y, z, x, y, z and so on, and `out` can be the same
 * array. The last row of the matrix is taken for 0, 0, 0, 1, so this is not for a perspective.
 */
export function mat4Points(
  m: Float32Array,
  i: i32,
  points: Float32Array,
  j: i32,
  out: Float32Array,
  o: i32,
  n: i32
): void {
  const a = f32x4_load(m, i * 4)
  const b = f32x4_load(m, i * 4 + 16)
  const c = f32x4_load(m, i * 4 + 32)
  const d = f32x4_load(m, i * 4 + 48)
  let k = 0
  for (; k <= n - 4; k += 4) {
    const at = (j + k * 3) * 4
    const to = (o + k * 3) * 4
    const u = f32x4_load(points, at) // x y z x
    const v = f32x4_load(points, at + 16) // y z x y
    const w = f32x4_load(points, at + 32) // z x y z
    const p = move(a, b, c, d, u)
    const q = move(a, b, c, d, f32x4_shuffle(u, v, 3, 4, 5, 6))
    const r = move(a, b, c, d, f32x4_shuffle(v, w, 2, 3, 4, 5))
    const s = move(a, b, c, d, f32x4_shuffle(w, w, 1, 2, 3, 0))
    f32x4_store(out, to, f32x4_replace_lane(p, 3, f32x4_extract_lane(q, 0)))
    f32x4_store(
      out,
      to + 16,
      f32x4_shuffle(f32x4_shuffle(q, q, 0, 0, 1, 2), r, 2, 3, 4, 5)
    )
    f32x4_store(
      out,
      to + 32,
      f32x4_shuffle(f32x4_shuffle(r, r, 2, 2, 2, 2), s, 3, 4, 5, 6)
    )
  }
  for (; k < n; k++)
    store3(out, o + k * 3, move(a, b, c, d, load3(points, j + k * 3)))
}

/** `combine`, where the fourth is 1. */
function move(a: f32x4, b: f32x4, c: f32x4, d: f32x4, v: f32x4): f32x4 {
  return f32x4_add(
    f32x4_add(
      f32x4_mul(a, f32x4_shuffle(v, v, 0, 0, 0, 0)),
      f32x4_mul(b, f32x4_shuffle(v, v, 1, 1, 1, 1))
    ),
    f32x4_add(f32x4_mul(c, f32x4_shuffle(v, v, 2, 2, 2, 2)), d)
  )
}

/**
 * The inverse of the matrix at number `i` of `a`, put at number `o` of `out`. Gives the determinant. Where that is 0, or
 * too small or too large for a single, it gives 0 and writes nothing. Rounding can make the determinant of a matrix
 * without an inverse a little more than 0, so compare it with what is small for you.
 */
export function mat4Invert(
  a: Float32Array,
  i: i32,
  out: Float32Array,
  o: i32
): f32 {
  // as Eric Zhang describes it, by four blocks of 2 by 2, each in a vector: | A B |
  //                                                                        | C D |
  const r0 = f32x4_load(a, i * 4)
  const r1 = f32x4_load(a, i * 4 + 16)
  const r2 = f32x4_load(a, i * 4 + 32)
  const r3 = f32x4_load(a, i * 4 + 48)
  const A = f32x4_shuffle(r0, r1, 0, 1, 4, 5)
  const B = f32x4_shuffle(r0, r1, 2, 3, 6, 7)
  const C = f32x4_shuffle(r2, r3, 0, 1, 4, 5)
  const D = f32x4_shuffle(r2, r3, 2, 3, 6, 7)
  const four = f32x4_sub(
    f32x4_mul(
      f32x4_shuffle(r0, r2, 0, 2, 4, 6),
      f32x4_shuffle(r1, r3, 1, 3, 5, 7)
    ),
    f32x4_mul(
      f32x4_shuffle(r0, r2, 1, 3, 5, 7),
      f32x4_shuffle(r1, r3, 0, 2, 4, 6)
    )
  )
  const detA = f32x4_shuffle(four, four, 0, 0, 0, 0)
  const detB = f32x4_shuffle(four, four, 1, 1, 1, 1)
  const detC = f32x4_shuffle(four, four, 2, 2, 2, 2)
  const detD = f32x4_shuffle(four, four, 3, 3, 3, 3)
  const DC = adjugateTimes(D, C)
  const AB = adjugateTimes(A, B)
  const both = f32x4_add(f32x4_mul(detA, detD), f32x4_mul(detB, detC))
  const det =
    f32x4_extract_lane(both, 0) -
    sum4(f32x4_mul(AB, f32x4_shuffle(DC, DC, 0, 2, 1, 3)))
  const over: f32 = 1 / det
  // NaN is neither
  if (!(Math.abs(det) < Infinity && Math.abs(over) < Infinity)) return 0
  const less: f32 = -over
  const by = f32x4_replace_lane(
    f32x4_replace_lane(f32x4_splat(over), 1, less),
    2,
    less
  )
  const x = f32x4_mul(f32x4_sub(f32x4_mul(detD, A), times(B, DC)), by)
  const y = f32x4_mul(f32x4_sub(f32x4_mul(detB, C), timesAdjugate(D, AB)), by)
  const z = f32x4_mul(f32x4_sub(f32x4_mul(detC, B), timesAdjugate(A, DC)), by)
  const w = f32x4_mul(f32x4_sub(f32x4_mul(detA, D), times(C, AB)), by)
  f32x4_store(out, o * 4, f32x4_shuffle(x, y, 3, 1, 7, 5))
  f32x4_store(out, o * 4 + 16, f32x4_shuffle(x, y, 2, 0, 6, 4))
  f32x4_store(out, o * 4 + 32, f32x4_shuffle(z, w, 3, 1, 7, 5))
  f32x4_store(out, o * 4 + 48, f32x4_shuffle(z, w, 2, 0, 6, 4))
  return det
}

/** 2 by 2: a times b. */
function times(a: f32x4, b: f32x4): f32x4 {
  return f32x4_add(
    f32x4_mul(a, f32x4_shuffle(b, b, 0, 3, 0, 3)),
    f32x4_mul(f32x4_shuffle(a, a, 1, 0, 3, 2), f32x4_shuffle(b, b, 2, 1, 2, 1))
  )
}
/** 2 by 2: the adjugate of a times b. */
function adjugateTimes(a: f32x4, b: f32x4): f32x4 {
  return f32x4_sub(
    f32x4_mul(f32x4_shuffle(a, a, 3, 3, 0, 0), b),
    f32x4_mul(f32x4_shuffle(a, a, 1, 1, 2, 2), f32x4_shuffle(b, b, 2, 3, 0, 1))
  )
}
/** 2 by 2: a times the adjugate of b. */
function timesAdjugate(a: f32x4, b: f32x4): f32x4 {
  return f32x4_sub(
    f32x4_mul(a, f32x4_shuffle(b, b, 3, 0, 3, 0)),
    f32x4_mul(f32x4_shuffle(a, a, 1, 0, 3, 2), f32x4_shuffle(b, b, 2, 1, 2, 1))
  )
}

/**
 * The matrix that sizes a thing, then turns it by a quaternion, and then moves it, put at number `o` of `out`. The
 * quaternion has to be 1 long.
 */
export function mat4Compose(
  position: f32x4,
  rotation: f32x4,
  size: f32x4,
  out: Float32Array,
  o: i32
): void {
  const x = f32x4_extract_lane(rotation, 0)
  const y = f32x4_extract_lane(rotation, 1)
  const z = f32x4_extract_lane(rotation, 2)
  const w = f32x4_extract_lane(rotation, 3)
  const x2 = x + x
  const y2 = y + y
  const z2 = z + z
  const sx = f32x4_extract_lane(size, 0)
  const sy = f32x4_extract_lane(size, 1)
  const sz = f32x4_extract_lane(size, 2)
  out[o] = (1 - (y * y2 + z * z2)) * sx
  out[o + 1] = (x * y2 + w * z2) * sx
  out[o + 2] = (x * z2 - w * y2) * sx
  out[o + 3] = 0
  out[o + 4] = (x * y2 - w * z2) * sy
  out[o + 5] = (1 - (x * x2 + z * z2)) * sy
  out[o + 6] = (y * z2 + w * x2) * sy
  out[o + 7] = 0
  out[o + 8] = (x * z2 + w * y2) * sz
  out[o + 9] = (y * z2 - w * x2) * sz
  out[o + 10] = (1 - (x * x2 + y * y2)) * sz
  out[o + 11] = 0
  f32x4_store(out, o * 4 + 48, f32x4_replace_lane(position, 3, 1))
}

// ---------------------------------------------------------------- quaternions: x, y, z, w

/** The rotation `b`, and then `a`. */
export function quatMultiply(a: f32x4, b: f32x4): f32x4 {
  const p = f32x4_mul(f32x4_shuffle(a, a, 3, 3, 3, 3), b)
  const q = f32x4_mul(
    f32x4_shuffle(a, a, 0, 1, 2, 0),
    f32x4_shuffle(b, b, 3, 3, 3, 0)
  )
  const r = f32x4_mul(
    f32x4_shuffle(a, a, 1, 2, 0, 1),
    f32x4_shuffle(b, b, 2, 0, 1, 1)
  )
  const s = f32x4_mul(
    f32x4_shuffle(a, a, 2, 0, 1, 2),
    f32x4_shuffle(b, b, 1, 2, 0, 2)
  )
  const qr = f32x4_add(q, r)
  const turned = f32x4_replace_lane(qr, 3, -f32x4_extract_lane(qr, 3))
  return f32x4_sub(f32x4_add(p, turned), s)
}

/** Turns a vector by a quaternion that is 1 long. The fourth of the vector stays what it is. */
export function quatRotate(q: f32x4, v: f32x4): f32x4 {
  const half = cross(q, v)
  const t = f32x4_add(half, half)
  return f32x4_add(
    f32x4_add(v, f32x4_mul(t, f32x4_shuffle(q, q, 3, 3, 3, 3))),
    cross(q, t)
  )
}

/**
 * From the rotation `a` to `b` at an even pace, the short way round: `a` where `t` is 0, `b` where it is 1. A `t` outside
 * those is taken for the nearest of them. Both have to be 1 long.
 */
export function quatSlerp(a: f32x4, b: f32x4, t: f32): f32x4 {
  const share = between(t)
  const cosine = f32x4_splat(sum4(f32x4_mul(a, b)))
  const angle = angleOf(cosine)
  const whole = sineOver(angle, f32x4_splat(1))
  const p = f32x4_div(sineOver(angle, f32x4_sub(f32x4_splat(1), share)), whole)
  const q = f32x4_div(sineOver(angle, share), whole)
  return f32x4_add(f32x4_mul(a, p), f32x4_mul(b, signed(q, cosine)))
}

/**
 * The same of `n` pairs of rotations after each other in `a` and `b`, four pairs at a time. `out` can be one of the two.
 */
export function quatSlerps(
  a: Float32Array,
  i: i32,
  b: Float32Array,
  j: i32,
  t: f32,
  out: Float32Array,
  o: i32,
  n: i32
): void {
  const share = between(t)
  const rest = f32x4_sub(f32x4_splat(1), share)
  let k = 0
  for (; k <= n - 4; k += 4) {
    const x = (i + k * 4) * 4
    const y = (j + k * 4) * 4
    const to = (o + k * 4) * 4
    const a0 = f32x4_load(a, x)
    const a1 = f32x4_load(a, x + 16)
    const a2 = f32x4_load(a, x + 32)
    const a3 = f32x4_load(a, x + 48)
    const b0 = f32x4_load(b, y)
    const b1 = f32x4_load(b, y + 16)
    const b2 = f32x4_load(b, y + 32)
    const b3 = f32x4_load(b, y + 48)
    // the cosine of each pair in a lane
    const cosine = addPairs(
      addPairs(f32x4_mul(a0, b0), f32x4_mul(a1, b1)),
      addPairs(f32x4_mul(a2, b2), f32x4_mul(a3, b3))
    )
    const angle = angleOf(cosine)
    const whole = sineOver(angle, f32x4_splat(1))
    const p = f32x4_div(sineOver(angle, rest), whole)
    const q = signed(f32x4_div(sineOver(angle, share), whole), cosine)
    f32x4_store(
      out,
      to,
      f32x4_add(
        f32x4_mul(a0, f32x4_shuffle(p, p, 0, 0, 0, 0)),
        f32x4_mul(b0, f32x4_shuffle(q, q, 0, 0, 0, 0))
      )
    )
    f32x4_store(
      out,
      to + 16,
      f32x4_add(
        f32x4_mul(a1, f32x4_shuffle(p, p, 1, 1, 1, 1)),
        f32x4_mul(b1, f32x4_shuffle(q, q, 1, 1, 1, 1))
      )
    )
    f32x4_store(
      out,
      to + 32,
      f32x4_add(
        f32x4_mul(a2, f32x4_shuffle(p, p, 2, 2, 2, 2)),
        f32x4_mul(b2, f32x4_shuffle(q, q, 2, 2, 2, 2))
      )
    )
    f32x4_store(
      out,
      to + 48,
      f32x4_add(
        f32x4_mul(a3, f32x4_shuffle(p, p, 3, 3, 3, 3)),
        f32x4_mul(b3, f32x4_shuffle(q, q, 3, 3, 3, 3))
      )
    )
  }
  for (; k < n; k++)
    f32x4_store(
      out,
      (o + k * 4) * 4,
      quatSlerp(
        f32x4_load(a, (i + k * 4) * 4),
        f32x4_load(b, (j + k * 4) * 4),
        t
      )
    )
}

/** `t` in all four, and no less than 0 or more than 1. */
function between(t: f32): f32x4 {
  return f32x4_min(f32x4_max(f32x4_splat(t), f32x4_splat(0)), f32x4_splat(1))
}

/** The sums of the pairs in `a`, and then of those in `b`. */
function addPairs(a: f32x4, b: f32x4): f32x4 {
  return f32x4_add(
    f32x4_shuffle(a, b, 0, 2, 4, 6),
    f32x4_shuffle(a, b, 1, 3, 5, 7)
  )
}

/** `q`, or minus it where the cosine is: then the other way round is shorter. */
function signed(q: f32x4, cosine: f32x4): f32x4 {
  return f32x4_select(f32x4_lt(cosine, f32x4_splat(0)), f32x4_neg(q), q)
}

/** The angle whose cosine, without its sign, this is: twice the arcsine of √z, where z is (1 − cosine) / 2. */
function angleOf(cosine: f32x4): f32x4 {
  const half = f32x4_splat(0.5)
  const z = f32x4_max(
    f32x4_sub(half, f32x4_mul(f32x4_abs(cosine), half)),
    f32x4_splat(0)
  )
  let sum = plus(0.12707468450600662, z, -0.14187557858258407)
  sum = more(sum, z, 0.1118658472213536)
  sum = more(sum, z, -0.008699059161545298)
  sum = more(sum, z, 0.03613849620513562)
  sum = more(sum, z, 0.044063670487649316)
  sum = more(sum, z, 0.07502788575950628)
  sum = more(sum, z, 0.16666621028277062)
  sum = more(sum, z, 1)
  const root = f32x4_sqrt(z)
  return f32x4_mul(f32x4_add(root, root), sum)
}

/** sin(share * angle) / angle, for what is within a quarter turn. At an angle of 0 it is the share. */
function sineOver(angle: f32x4, share: f32x4): f32x4 {
  const r = f32x4_mul(angle, share)
  const z = f32x4_mul(r, r)
  let sum = plus(0.000002605765689184881, z, -0.00019809596512528527)
  sum = more(sum, z, 0.008333066164554082)
  sum = more(sum, z, -0.16666659547506965)
  return f32x4_mul(share, more(sum, z, 1))
}

/** a * z + b */
function plus(a: f32, z: f32x4, b: f32): f32x4 {
  return more(f32x4_splat(a), z, b)
}
function more(sum: f32x4, z: f32x4, b: f32): f32x4 {
  return f32x4_add(f32x4_mul(sum, z), f32x4_splat(b))
}
