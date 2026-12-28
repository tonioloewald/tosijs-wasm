/** What the README and docs/kernels.md say, run. */
import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ARRAY_TYPES } from './compiler'
import { load, refusal } from './kernels.probe'

const page = (path: string) =>
  readFileSync(join(import.meta.dir, '..', path), 'utf8')

it('the README’s kernel compiles and gives the right answer', async () => {
  const code = /```ts\nimport \{ writeModule.*?\n([\s\S]*?)```/.exec(
    page('README.md')
  )![1]
  const kernels = new Function('writeModule', `${code}; return text`)(
    (given: unknown) => given
  )
  const { dot, buffer } = await load(kernels)
  const a = buffer(Float32Array, 1024)
  a.fill(2)
  expect(dot(a, new Float32Array(1024).fill(3), 1024)).toBe(6144)
})

it('the memory example does what its comments say', async () => {
  const code = /```ts\n(const body = space[\s\S]*?)```/.exec(
    page('docs/kernels.md')
  )![1]
  const m = await load(
    'wasm function first(xs: Float32Array): f64 { return xs[0] }'
  )
  const [cells, table] = new Function(
    'space',
    `${code.replace('body.free()', '')}; return [cells, table]`
  )(m.space)
  expect(cells).toHaveLength(1024)
  expect(m.first(table)).toBe(1)
})

const inBody = (line: string) =>
  `wasm function f(a: f64, b: f64, i: i32, j: i32, xs: Float32Array): f64 { let v = f32x4_splat(a)
  let k = 0
  ${line}
  return 0.0 }`

it('everything the page offers compiles', async () => {
  const kernels = page('docs/kernels.md')
  const math = /`Math\.sqrt`, (.*)/.exec(kernels)![1].match(/\w+/g)!
  const line4 = (names: string) => names.match(/`(?:f32x4_)?(\w+)`/g)!
  const four = [...kernels.matchAll(/^\| (`f32x4_(?:add|eq)`.*?) \|/gm)]
    .flatMap((m) => line4(m[1]))
    .map((n) => n.replace(/`|f32x4_/g, ''))
  expect(math).toEqual(['abs', 'floor', 'ceil', 'trunc', 'min', 'max'])
  expect(four).toHaveLength(14)
  const lines = [
    'let x = a\n x += b\n x -= b\n x *= b\n x /= b',
    'if (a > b) { k = 1 } else { k = 2 }',
    ...['sqrt', ...math].map((m) =>
      ['min', 'max'].includes(m)
        ? `let x = Math.${m}(a, b)`
        : `let x = Math.${m}(a)`
    ),
    ...['%', '|', '&', '^', '<<', '>>', '>>>'].map((o) => `k = i ${o} j`),
    ...four.map((o) =>
      ['neg', 'sqrt'].includes(o) ? `v = f32x4_${o}(v)` : `v = f32x4_${o}(v, v)`
    ),
    'v = f32x4_select(f32x4_lt(v, v), v, v)',
    'v = f32x4_replace_lane(v, 2, a)',
    'v = f32x4_load(xs, 0)\n f32x4_store(xs, 0, v)',
  ]
  for (const line of lines)
    await expect(load(inBody(line)), line).resolves.toBeDefined()
})

it('everything it says is missing is refused, by name', () => {
  for (const [line, name] of [
    ['while (k < 3) { k = k + 1 }', /While/],
    ['for (let n = 0; n < 9; n++) { break }', /Break/],
    ['if (a > 0.0 && b > 0.0) { k = 1 }', /Logical/],
    ['if (a > 0.0 || b > 0.0) { k = 1 }', /Logical/],
    ['k = a > b ? 1 : 2', /Conditional/],
    ['let x = Math.sin(a)', /Math\.sin/],
  ] as const)
    expect(refusal(inBody(line))).toMatch(name)
})

it('it lists the arrays a kernel can take', () => {
  const row = /^\| (`Float32Array`.*?) \|/m.exec(page('docs/kernels.md'))![1]
  expect(row.match(/\w+/g)).toEqual([...ARRAY_TYPES])
})
