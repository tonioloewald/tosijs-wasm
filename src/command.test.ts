/** The command: which files it takes, what it writes, and what it leaves alone. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { run } from './command'

let dir: string
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-cli-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), text)
}
const command = (...args: string[]) => {
  const said: string[] = []
  const code = run(args, dir, (line) => said.push(line))
  return { code, said: said.join('\n') }
}
const twice = (by = 2) =>
  `export function twice(x: f64): f64 { return x * ${by} }`

it('writes a module beside each file of kernels, and only when it changed', async () => {
  put('src/deep/a.kernels.ts', twice())
  put('node_modules/x/b.kernels.ts', twice())
  put('.hidden/c.kernels.ts', twice())
  put('src/other.ts', '')
  expect(command()).toEqual({ code: 0, said: 'wrote src/deep/a.wasm.ts' })
  const { twice: f } = await import(join(dir, 'src/deep/a.wasm.ts'))
  expect(f(21)).toBe(42)
  expect(command().said).toBe('src/deep/a.wasm.ts is up to date')
  expect(existsSync(join(dir, 'node_modules/x/b.wasm.ts'))).toBe(false)
  put('src/deep/a.kernels.ts', twice(3))
  expect(command('src/deep/a.kernels.ts').said).toStartWith('wrote')
  // the text is the same wherever it was run from
  expect(command('src/deep', 'src')).toEqual({
    code: 0,
    said: 'src/deep/a.wasm.ts is up to date',
  })
})

const imports = (from: string, by = 2) =>
  `import { twice } from '${from}'
export function f(x: f64): f64 { return twice(x) + ${by} }`

it('a kernel uses kernels from another file, however the project writes the path', async () => {
  put('lib/b.kernels.ts', twice())
  for (const [i, from] of [
    './lib/b.kernels',
    './lib/b.kernels.ts',
    './lib/b.kernels.js',
  ].entries()) {
    put(`a${i}.kernels.ts`, imports(from))
    expect(command(`a${i}.kernels.ts`).said).toBe(`wrote a${i}.wasm.ts`)
    const module = await import(join(dir, `a${i}.wasm.ts`))
    expect(module.f(20)).toBe(42)
    expect(Object.keys(module).sort()).toEqual(['f', 'ready'])
    expect(readFileSync(join(dir, `a${i}.wasm.ts`), 'utf8')).not.toMatch(
      /^import/m
    )
  }
  // what it uses has changed, so it is old
  put('lib/b.kernels.ts', twice(3))
  expect(command('--check', 'a0.kernels.ts').said).toBe(
    'a0.wasm.ts is not up to date: run tosijs-wasm'
  )
  // a mistake is told where it is
  put('lib/b.kernels.ts', `\n${twice().replace('x *', 'y *')}`)
  expect(command('a0.kernels.ts').said).toStartWith(
    `${join('lib', 'b.kernels.ts')}:2: \`twice\`: `
  )
  put('a0.kernels.ts', `\n${imports('./c.kernels')}`)
  expect(command('a0.kernels.ts').said).toBe(
    'a0.kernels.ts:2: there is no c.kernels.ts'
  )
})

it('and from a package, as its `exports` say', async () => {
  const pack = (json: object) =>
    put('node_modules/vectors/package.json', JSON.stringify(json))
  put('node_modules/vectors/src/v.kernels.ts', imports('./deep/b.kernels'))
  put('node_modules/vectors/src/deep/b.kernels.ts', twice(10))
  put('node_modules/vectors/src/v.kernels.js', '')
  put(
    'src/a.kernels.ts',
    `import { f as tens } from 'vectors/v.kernels'
export function f(x: f64): f64 { return tens(x) }`
  )
  const file = './src/v.kernels'
  const exports = (to: string) => ({
    name: 'vectors',
    exports: { './v.kernels': { types: './v.d.ts', default: to } },
  })
  pack(exports(`${file}.ts`))
  expect(command('src').said).toBe(`wrote ${join('src', 'a.wasm.ts')}`)
  expect((await import(join(dir, 'src/a.wasm.ts'))).f(4)).toBe(42)

  // one that gives JavaScript, one that isn't there
  put(
    'b/a.kernels.ts',
    imports('other/v.kernels').replace('twice', 'f as twice')
  )
  put(
    'node_modules/other/package.json',
    '{"name":"other","exports":{"./v.kernels":"./v.kernels.js"}}'
  )
  put('node_modules/other/v.kernels.js', '')
  expect(command('b').said).toMatch(/a\.kernels\.ts:1: .*v\.kernels\.js/)
  put('b/a.kernels.ts', imports('nowhere/v.kernels'))
  expect(command('b').said).toMatch(
    /a\.kernels\.ts:1: there is no `nowhere\/v\.kernels`.*installed.*`default`/
  )
})

it('a file whose kernels only other kernels can call is checked, and gets no module', () => {
  const half = (v: string) =>
    `export function half(v: f32x4): f32x4 { return f32x4_mul(${v}, f32x4_splat(0.5)) }`
  put('lanes.kernels.ts', half('v'))
  put(
    'a.kernels.ts',
    `import { half } from './lanes.kernels'
export function f(x: f64): f32 { return f32x4_extract_lane(half(f32x4_splat(x)), 0) }`
  )
  expect(command()).toEqual({
    code: 0,
    said: 'wrote a.wasm.ts\nlanes.kernels.ts is only for other kernels, so it gets no module',
  })
  expect(existsSync(join(dir, 'lanes.wasm.ts'))).toBe(false)
  expect(command('--check').code).toBe(0)
  put('lanes.kernels.ts', half('w'))
  expect(command('lanes.kernels.ts').said).toStartWith('lanes.kernels.ts:1: ')
  // one that was written before is out of date
  put('lanes.kernels.ts', twice())
  command('lanes.kernels.ts')
  put('lanes.kernels.ts', half('v'))
  expect(command('lanes.kernels.ts')).toEqual({
    code: 1,
    said: 'lanes.wasm.ts is there, and lanes.kernels.ts is only for other kernels now: delete it',
  })
})

it('--check writes nothing, and fails on what is missing or old', () => {
  put('a.kernels.ts', twice())
  expect(command('--check')).toEqual({
    code: 1,
    said: 'a.wasm.ts is missing: run tosijs-wasm',
  })
  expect(existsSync(join(dir, 'a.wasm.ts'))).toBe(false)
  command()
  expect(command('--check').code).toBe(0)
  const text = readFileSync(join(dir, 'a.wasm.ts'), 'utf8')
  put('a.wasm.ts', text.replace(/\n/g, '\r\n')) // as git may check it out on Windows
  expect(command('--check').code).toBe(0)
  put('a.kernels.ts', twice(3))
  expect(command('--check')).toEqual({
    code: 1,
    said: 'a.wasm.ts is not up to date: run tosijs-wasm',
  })
})

it('one wrong file fails, says where, and doesn’t stop the others', () => {
  put('a.kernels.ts', '\nexport function f(): f64 { return y }')
  put('b.kernels.ts', twice())
  const { code, said } = command()
  expect(code).toBe(1)
  expect(said).toBe(
    'a.kernels.ts:2: `f`: Unknown identifier: y\nwrote b.wasm.ts'
  )
  expect(existsSync(join(dir, 'a.wasm.ts'))).toBe(false)
})

it('never writes over a file it didn’t write', () => {
  put('a.kernels.ts', twice())
  put('a.wasm.ts', 'export const mine = 1')
  const { code, said } = command()
  expect(code).toBe(1)
  expect(said).toMatch(/a\.wasm\.ts is there already/)
  expect(readFileSync(join(dir, 'a.wasm.ts'), 'utf8')).toMatch(/mine/)
})

it('MEMORY in the file is the room its module has', async () => {
  const with_ = (memory: string) =>
    put(
      'a.kernels.ts',
      `const MEMORY = ${memory}\nexport function f(xs: Float32Array): f64 { return xs[0] }`
    )
  with_('64 * 1024')
  command()
  const { f } = await import(join(dir, 'a.wasm.ts'))
  expect(f(new Float32Array(16384).fill(3))).toBe(3)
  expect(() => f(new Float32Array(16385))).toThrow(/of 65536/)
  with_('1.5')
  expect(command().said).toMatch(/^a\.kernels\.ts: memory is a number of bytes/)
})

/** A kernel with this many numbers of its own, each of which takes about 8 bytes, gzipped. */
const large = (name: string, numbers: number) =>
  `export function ${name}(x: f64): f64 {
  let s = 0.0
${Array.from(
  { length: numbers },
  (_, i) => `  s += x * ${Math.abs(Math.sin(i + name.length * 1e4))}`
).join('\n')}
  return s
}
`

describe('a module that is large to download', () => {
  const all = large('most', 1100) + large('less', 400) + large('tiny', 3)

  it('is written, with what makes it large and what to do about it', () => {
    put('src/a.kernels.ts', all)
    const { code, said } = command()
    expect(code).toBe(0)
    const [wrote, warning, which, what, set] = said.split('\n')
    expect(wrote).toBe('wrote src/a.wasm.ts')
    expect(warning).toMatch(
      /^warning: src\/a\.wasm\.ts has 1\d\.\d KB of WebAssembly, gzipped, and more than 8 KB is a lot/
    )
    expect(which).toMatch(
      /`most` \d+\.\d KB; `less` \d\.\d KB; `tiny` \d+ bytes/
    )
    expect(what).toMatch(/file of their own/)
    // in CI, and when there is nothing to write, it is said again, and nothing fails
    expect(command('--check')).toEqual({
      code: 0,
      said: said.replace('wrote src/a.wasm.ts', 'src/a.wasm.ts is up to date'),
    })
    // what it says to do is all there is to do
    const line = /`(const WARN_GZIPPED = .*?)`.* src\/a\.kernels\.ts/.exec(set)
    put('src/a.kernels.ts', `${line![1]}\n${all}`)
    expect(command()).toEqual({ code: 0, said: 'src/a.wasm.ts is up to date' })
  })

  it('isn’t written when it is larger than the most, unless its file says it may be', () => {
    put('a.kernels.ts', twice())
    command()
    const before = readFileSync(join(dir, 'a.wasm.ts'), 'utf8')
    put('a.kernels.ts', large('huge', 9000))
    for (const args of [[], ['--check']]) {
      const { code, said } = command(...args)
      expect(code).toBe(1)
      expect(said).toMatch(
        /^a\.kernels\.ts: its module would have \d\d\.\d KB of WebAssembly, gzipped, and 64 KB is the most/
      )
      expect(said).toMatch(/`huge` \d\d\.\d KB/)
      expect(said).not.toMatch(/file of their own/) // there is only one
      expect(readFileSync(join(dir, 'a.wasm.ts'), 'utf8')).toBe(before)
      if (args.length) continue
      const line = /`(const MAX_GZIPPED = .*?)`/.exec(said)![1]
      put('b.kernels.ts', `${line}\n${large('huge', 9000)}`)
      expect(command('b.kernels.ts').said).toMatch(
        /^wrote b\.wasm\.ts\nwarning: b\.wasm\.ts has/
      )
    }
  })

  it('is as large as its file says', () => {
    const f = large('f', 100)
    for (const [settings, code, says] of [
      ['', 0, /^wrote a.wasm.ts$/],
      ['const WARN_GZIPPED = 500', 0, /^warning: .* than 500 bytes is a lot/m],
      ['const MAX_GZIPPED = 512 + 88', 1, / 600 bytes is the most/],
      // the other one has nothing to say then
      ['const MAX_GZIPPED = 2048', 0, /^(wrote a.wasm.ts|.* up to date)$/],
      ['const WARN_GZIPPED = 0', 1, /^a.kernels.ts: WARN_GZIPPED is a number/],
      ['const MAX_GZIPPED = 1.5', 1, /^a.kernels.ts: MAX_GZIPPED is a number/],
    ] as const) {
      put('a.kernels.ts', `${settings}\n${f}`)
      const did = command()
      expect([settings, did.code]).toEqual([settings, code])
      expect(did.said).toMatch(says)
    }
  })

  it('is as large as its own file says, and not one that it imports', () => {
    const b = `const WARN_GZIPPED = 90000\n${large('big', 100)}`
    const a = `import { big } from './b.kernels'
export function f(x: f64): f64 { return big(x) }`
    put('b.kernels.ts', b)
    put('a.kernels.ts', `const WARN_GZIPPED = 300\n${a}`)
    expect(command('a.kernels.ts').said).toMatch(
      /than 300 bytes is a lot.*\n.*`big` \d+ bytes; `f` \d+ bytes\.\n.*as a loop\.\n/
    )
    put('b.kernels.ts', b.replace('90000', '1'))
    put('a.kernels.ts', a)
    expect(command('a.kernels.ts').said).toBe('a.wasm.ts is up to date')
  })

  it('says which call is written in it again and again', () => {
    const root = `function root(x: f64): f64 { return Math.sqrt(x * x + 2) }\n`
    put(
      'a.kernels.ts',
      `const WARN_GZIPPED = 100
${root}export function f(x: f64): f64 { return ${Array.from(
        { length: 40 },
        (_, i) => `root(x + ${i})`
      ).join(' + ')} }`
    )
    expect(command().said).toMatch(
      /`f` \d+ bytes, with `root` written in it 40 times[.;].*\n.*, call `root` in a loop\.\n/
    )
  })
})

it('says what is wrong with how it was called', () => {
  expect(command()).toEqual({
    code: 2,
    said: 'there is no file that ends in .kernels.ts here',
  })
  put('a.ts', '')
  for (const [arg, why] of [
    ['--chekc', /there is no --chekc/],
    ['gone', /there is no gone/],
    ['a.ts', /has to end in \.kernels\.ts/],
  ] as const) {
    const { code, said } = command(arg)
    expect(code).toBe(2)
    expect(said).toMatch(why)
  }
  expect(command('--help').code).toBe(0)
})

it('doesn’t write through a link to a file that isn’t there', () => {
  put('a.kernels.ts', twice())
  symlinkSync(join(dir, 'elsewhere.ts'), join(dir, 'a.wasm.ts'))
  const { code, said } = command()
  expect(code).toBe(1)
  expect(said).toMatch(/a\.wasm\.ts is a link/)
  expect(existsSync(join(dir, 'elsewhere.ts'))).toBe(false)
})
