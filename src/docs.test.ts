/** What the README and docs/kernels.md say, run. */
import { expect, it } from 'bun:test'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { run } from './command'
import { ARRAY_TYPES, OPERATIONS } from './compiler'
import { load, loadFile, refusal } from './kernels.probe'

const page = (path: string) =>
  readFileSync(join(import.meta.dir, '..', path), 'utf8')

/** The files of kernels a page shows. */
const filesIn = (path: string) =>
  [...page(path).matchAll(/```typescript\n(import type[\s\S]*?)```/g)].map(
    (m) => m[1]
  )

it('the logo has its animation, and an image where that can not play', () => {
  const [, file, start, image] = page('README.md').match(
    /data-lottie="\/(.*?)" data-lottie-start="(\d+)".* src="https:\/\/wasm\.tosijs\.net\/(.*?)"/
  )!
  const animation = JSON.parse(page(`demo/static/${file}`))
  expect(Number(start)).toBeLessThan(animation.op)
  expect(page(`demo/static/${image}`)).toContain('<svg')
})

it('the page on linear algebra says when a function gives a wrong number', () => {
  const source = page('src/linalg.kernels.ts')
  const rows = page('docs/linear-algebra.md').match(/^\| `.*$/gm)!
  const limit = /can't be|(has|have) to be|not for|is 1 long|writes nothing/i
  const limited = [
    ...source.matchAll(
      /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\nexport function (\w+)/g
    ),
  ].filter(([, comment]) => limit.test(comment.replace(/\s+\*?\s*/g, ' ')))
  expect(limited.length).toBeGreaterThan(5)
  const silent = limited
    .map(([, , name]) => name)
    .filter((name) => {
      const row = rows.find((row) => row.split('|')[1].includes(`${name}(`))
      return !row || !limit.test(row)
    })
  expect(silent).toEqual([])
})

it('llms.txt names every page', () => {
  const docs = readdirSync(join(import.meta.dir, '../docs'))
  const missing = docs.filter(
    (file) => file.endsWith('.md') && !page('llms.txt').includes(`docs/${file}`)
  )
  // the examples run only on the site
  expect(missing).toEqual([])
})

it('the file of kernels in docs/kernels.md does what it says', async () => {
  const m = await loadFile(filesIn('docs/kernels.md')[0])
  expect(m.WIDTH).toBe(4)
  expect(m.length([9, 9, 9, 9, 3, 0, 4, 0], 1)).toBe(5)
  expect(m.square).toBeUndefined()
})

it('the README’s kernel compiles and gives the right answer', async () => {
  const { dot, buffer } = await loadFile(filesIn('README.md')[0])
  const a = buffer(Float32Array, 1024)
  a.fill(2)
  expect(dot(a, new Float32Array(1024).fill(3), 1024)).toBe(6144)
})

it('the memory example does what its comments say', async () => {
  const code = /```typescript\n(const body = space[\s\S]*?)```/.exec(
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
  `wasm function f(a: f64, b: f64, i: i32, j: i32, xs: Float32Array, ds: Float64Array): f64 { let v = f32x4_splat(a)
  let w = f64x2_splat(a)
  let k = 0
  ${line}
  return 0.0 }`

it('everything the page offers compiles', async () => {
  const kernels = page('docs/kernels.md')
  const math = /`Math\.sqrt`, (.*)/.exec(kernels)![1].match(/\w+/g)!
  const line4 = (names: string) => names.match(/`(?:f32x4_)?(\w+)`/g)!
  const row = (first: string) =>
    line4(
      new RegExp(`^\\| (\`f32x4_${first}\`.*?) \\|`, 'm').exec(kernels)![1]
    ).map((n) => n.replace(/`|f32x4_/g, ''))
  const [two, one, compare] = [row('add'), row('neg'), row('eq')]
  expect(math).toEqual(['abs', 'floor', 'ceil', 'trunc', 'min', 'max'])
  expect([two.length, one.length, compare.length]).toEqual([6, 7, 6])
  const lines = [
    'let x = a\n x += b\n x -= b\n x *= b\n x /= b',
    'if (a > b) { k = 1 } else { k = 2 }',
    ...['sqrt', ...math].map((m) =>
      ['min', 'max'].includes(m)
        ? `let x = Math.${m}(a, b)`
        : `let x = Math.${m}(a)`
    ),
    ...['%', '|', '&', '^', '<<', '>>', '>>>'].map((o) => `k = i ${o} j`),
    'k = Math.clz32(i)',
    'while (k < 3) { k++ }\n do { k-- } while (k > 0)',
    'for (let n = 0; n < 9; n++) { if (n == 1) { continue }\n break }',
    'if (a > 0 && b > 0 || !(a < b)) { k = 1 }',
    'let x = a > b ? a : b',
    ...['f32x4', 'f64x2'].flatMap((lanes) => {
      const x = lanes === 'f32x4' ? 'v' : 'w'
      return [
        ...one.map((o) => `${x} = ${lanes}_${o}(${x})`),
        ...two.map((o) => `${x} = ${lanes}_${o}(${x}, ${x})`),
        ...compare.map((o) => `let m = ${lanes}_${o}(${x}, ${x})`),
        `${x} = ${lanes}_select(${lanes}_lt(${x}, ${x}), ${x}, ${x})`,
        `if (${lanes}_any_true(${lanes}_lt(${x}, ${x}))) { k = 1 }`,
        `k = ${lanes}_bitmask(${lanes}_lt(${x}, ${x}))`,
      ]
    }),
    'w = f64x2_load(ds, 0)\n f64x2_store(ds, 0, f64x2_replace_lane(w, 1, f64x2_extract_lane(w, 0)))',
    'v = f32x4_replace_lane(v, 2, a)',
    'v = f32x4_load(xs, 0)\n f32x4_store(xs, 0, v)',
  ]
  for (const line of lines)
    await expect(load(inBody(line)), line).resolves.toBeDefined()
})

it('everything it says is missing is refused, by name', () => {
  for (const [line, name] of [
    ['switch (k) { case 1: k = 2 }', /Switch/],
    ['out: for (;;) { break out }', /label/],
    ['k **= 2', /\*\*=/],
    ['let x = xs.length', /xs\.length/],
    ['let x = Math.sin(a)', /Math\.sin/],
    ['let x = Math.pow(a, b)', /Math\.pow/],
  ] as const)
    expect(refusal(inBody(line))).toMatch(name)
})

it('it lists the arrays a kernel can take', () => {
  const row = /^\| (`Float32Array`.*?) \|/m.exec(page('docs/kernels.md'))![1]
  expect(row.match(/\w+/g)).toEqual([...ARRAY_TYPES])
})

it('the types offer the operations the compiler has, and no other', () => {
  const declared = page('src/kernel.ts').match(/(?<=^  function )\w+(?=\()/gm)!
  expect([...declared].sort()).toEqual([...OPERATIONS].sort())
})

it('the test shown in docs/kernels.md passes, and fails where it should', async () => {
  const [source, plain, test] = [
    ...page('docs/kernels.md').matchAll(/```typescript\n([\s\S]*?)```/g),
  ]
    .map((m) => m[1])
    .filter((code) => /farthestPlain/.test(code))
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-docs-'))
  try {
    const put = (name: string, text: string) =>
      writeFileSync(join(dir, name), text)
    put('farthest.kernels.ts', source)
    expect(run([], dir, () => {})).toBe(0)
    put('farthest-plain.ts', plain)
    put('wrong-plain.ts', plain.replace('let most = 0', 'let most = 9'))
    const here = test
      .replace(
        /import .* from 'node:test'/,
        'const test = (_: string, f: () => void) => f()'
      )
      .replace(
        "'tosijs-wasm/check'",
        JSON.stringify(join(import.meta.dir, 'check.ts'))
      )
    put('right.ts', here)
    put('wrong.ts', here.replace("'./farthest-plain'", "'./wrong-plain'"))
    await import(join(dir, 'right.ts'))
    await expect(import(join(dir, 'wrong.ts'))).rejects.toThrow(
      /`farthest`, call 1: .*and 3 in `farthestPlain`/
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('the two files shown in docs/kernels.md, one of which imports the other', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-docs-'))
  try {
    for (const [, name, text] of page('docs/kernels.md').matchAll(
      /```typescript\n\/\/ (\w+\.kernels\.ts)\n([\s\S]*?)```/g
    ))
      writeFileSync(join(dir, name), text)
    const said: string[] = []
    expect(run([], dir, (line) => said.push(line))).toBe(0)
    expect(said).toEqual(['wrote search.wasm.ts', 'wrote vectors.wasm.ts'])
    const { nearestRow, ...others } = await import(join(dir, 'search.wasm.ts'))
    const rows = Float32Array.from({ length: 80 }, (_, i) => (i * 37) % 23)
    for (let row = 0; row < 10; row++)
      expect(
        nearestRow(
          rows,
          10,
          rows.slice(row * 8, row * 8 + 8).map((x) => x + 0.25),
          8
        )
      ).toBe(row)
    expect(Object.keys(others).sort()).toEqual(['buffer', 'ready', 'space'])
    const vectors = readFileSync(join(dir, 'vectors.wasm.ts'), 'utf8')
    expect(vectors).toContain('only for other kernels: sum')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('the loop by fours shown in docs/kernels.md is right for any length', async () => {
  const source = [
    ...page('docs/kernels.md').matchAll(/```typescript\n([\s\S]*?)```/g),
  ]
    .map((m) => m[1])
    .find((code) => /function dot\(/.test(code))!
  const { dot } = await loadFile(source)
  for (const n of [0, 1, 3, 4, 5, 8, 11]) {
    const [a, b] = [2, 3].map((k) =>
      Float32Array.from({ length: n }, (_, i) => i + k)
    )
    expect(dot(a, b, n)).toBe(a.reduce((sum, x, i) => sum + x * b[i], 0))
  }
})
