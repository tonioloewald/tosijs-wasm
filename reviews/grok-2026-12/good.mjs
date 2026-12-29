import { mkdirSync, writeFileSync } from 'node:fs'
const w = (n, kernel, solution) => {
  mkdirSync('good/' + n, { recursive: true })
  writeFileSync(`good/${n}/kernel.txt`, kernel)
  writeFileSync(`good/${n}/solution.js`, solution)
}
w(
  'a-search-good-1',
  `import type { i32 } from 'tosijs-wasm/kernel'
export function find(table: Float32Array, query: Float32Array, dims: i32, rows: i32): i32 {
  let best: i32 = -1
  let most = -1.0 / 0.0
  const whole = dims - dims % 4
  for (let row = 0; row < rows; row++) {
    const at = row * dims
    let four = f32x4_splat(0)
    for (let i = 0; i < whole; i += 4) four = f32x4_add(four, f32x4_mul(f32x4_load(table, (at + i) * 4), f32x4_load(query, i * 4)))
    let sum: f64 = f32x4_extract_lane(four, 0) + f32x4_extract_lane(four, 1) + f32x4_extract_lane(four, 2) + f32x4_extract_lane(four, 3)
    for (let i = whole; i < dims; i++) sum += table[at + i] * query[i]
    if (sum > most) { most = sum; best = row }
  }
  return best
}`,
  `import { find, space } from './kernel.wasm.js'
export function createSearch(table, dims) {
  const room = space(); const kept = room.keep(table)
  return { find: (q) => find(kept, q, dims, table.length / dims), dispose: () => room.free() }
}`
)
w(
  'a-blur-good-1',
  `import type { i32 } from 'tosijs-wasm/kernel'
export function pass(from: Float32Array, to: Float32Array, w: i32, h: i32): void {
  for (let y: i32 = 0; y < h; y++) for (let x: i32 = 0; x < w; x++) {
    let sum = 0.0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const cx: i32 = Math.min(w - 1, Math.max(0, x + dx))
      const cy: i32 = Math.min(h - 1, Math.max(0, y + dy))
      sum += from[cy * w + cx]
    }
    to[y * w + x] = sum / 9
  }
}`,
  `import { pass } from './kernel.wasm.js'
export function blur(grid, w, h, times) { let a = grid.slice(), b = new Float32Array(grid.length); for (let t = 0; t < times; t++) { pass(a, b, w, h); [a, b] = [b, a] } grid.set(a) }`
)
w(
  'a-hash-good-1',
  `import type { f64, i32 } from 'tosijs-wasm/kernel'
export function fingerprint(data: Int32Array, n: i32, seed: i32): f64 {
  let h: i32 = seed
  for (let i = 0; i < n; i++) {
    let k: i32 = data[i] * -862048943
    k = (k << 15) | (k >>> 17)
    k = k * 461845907
    h = h ^ k
    h = (h << 13) | (h >>> 19)
    h = h * 5 + -430675100
  }
  h = h ^ n
  h = h ^ (h >>> 16)
  h = h * -2048144789
  h = h ^ (h >>> 13)
  return h >>> 0
}
export function mean(data: Int32Array, n: i32): f64 { let s = 0.0
  for (let i = 0; i < n; i++) s += data[i]
  return s / n }`,
  `import * as k from './kernel.wasm.js'
export const fingerprint = (d, s) => k.fingerprint(d, d.length, s | 0)
export const mean = (d) => k.mean(d, d.length)`
)
w(
  'a-squares-good-1',
  `import type { f64, i32 } from 'tosijs-wasm/kernel'
export function sum(xs: Float32Array, n: i32): f64 {
  let four = f32x4_splat(0)
  const whole = n - n % 4
  for (let i = 0; i < whole; i += 4) { const v = f32x4_load(xs, i * 4)
    four = f32x4_add(four, f32x4_mul(v, v)) }
  let s: f64 = f32x4_extract_lane(four, 0) + f32x4_extract_lane(four, 1) + f32x4_extract_lane(four, 2) + f32x4_extract_lane(four, 3)
  for (let i = whole; i < n; i++) s += xs[i] * xs[i]
  return s
}`,
  `import { sum } from './kernel.wasm.js'
export const sumOfSquares = (xs) => sum(xs, xs.length)`
)
w(
  'b-search-good-1',
  `export function alloc(bytes: i32): usize { return heap.alloc(bytes) }
export function free(p: usize): void { heap.free(p) }
export function find(table: usize, query: usize, dims: i32, rows: i32): i32 {
  let best = -1; let most: f32 = -Infinity; const whole = dims & ~3
  for (let r = 0; r < rows; r++) {
    const at = table + (<usize>(r * dims) << 2)
    let four = f32x4.splat(0)
    for (let i = 0; i < whole; i += 4) four = f32x4.add(four, f32x4.mul(v128.load(at + (<usize>i << 2)), v128.load(query + (<usize>i << 2))))
    let s: f32 = f32x4.extract_lane(four, 0) + f32x4.extract_lane(four, 1) + f32x4.extract_lane(four, 2) + f32x4.extract_lane(four, 3)
    for (let i = whole; i < dims; i++) s += load<f32>(at + (<usize>i << 2)) * load<f32>(query + (<usize>i << 2))
    if (s > most) { most = s; best = r }
  }
  return best
}`,
  `import { alloc, free, find, memory } from './build/release.js'
export function createSearch(table, dims) {
  const t = alloc(table.byteLength), q = alloc(dims * 4); new Float32Array(memory.buffer, t, table.length).set(table)
  return { find(query) { new Float32Array(memory.buffer, q, dims).set(query); return find(t, q, dims, table.length / dims) }, dispose() { free(t); free(q) } }
}`
)
w(
  'b-blur-good-1',
  `export function blur(grid: Float32Array, w: i32, h: i32, times: i32): Float32Array {
  let a = grid, b = new Float32Array(grid.length)
  for (let t = 0; t < times; t++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s: f64 = 0
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += unchecked(a[min(h - 1, max(0, y + dy)) * w + min(w - 1, max(0, x + dx))])
      unchecked(b[y * w + x] = <f32>(s / 9)) }
    const c = a; a = b; b = c
  }
  return a
}`,
  `import { blur as run } from './build/release.js'
export function blur(grid, w, h, times) { grid.set(run(grid, w, h, times)) }`
)
w(
  'b-hash-good-1',
  `export function fingerprint(data: Int32Array, seed: u32): u32 {
  let h: u32 = seed
  for (let i = 0; i < data.length; i++) { let k: u32 = <u32>unchecked(data[i]) * 0xcc9e2d51; k = rotl(k, 15); k *= 0x1b873593; h ^= k; h = rotl(h, 13); h = h * 5 + 0xe6546b64 }
  h ^= data.length; h ^= h >>> 16; h *= 0x85ebca6b; h ^= h >>> 13
  return h
}
export function mean(data: Int32Array): f64 { let s: f64 = 0; for (let i = 0; i < data.length; i++) s += unchecked(data[i]); return s / data.length }`,
  `export { fingerprint, mean } from './build/release.js'`
)
w(
  'b-squares-good-1',
  `export function sumOfSquares(xs: Float32Array): f64 {
  let four = f32x4.splat(0); const n = xs.length, whole = n & ~3, p = xs.dataStart
  for (let i = 0; i < whole; i += 4) { const v = v128.load(p + (<usize>i << 2)); four = f32x4.add(four, f32x4.mul(v, v)) }
  let s: f64 = f32x4.extract_lane(four, 0) + f32x4.extract_lane(four, 1) + f32x4.extract_lane(four, 2) + f32x4.extract_lane(four, 3)
  for (let i = whole; i < n; i++) { const v = unchecked(xs[i]); s += v * v }
  return s
}`,
  `export { sumOfSquares } from './build/release.js'`
)
