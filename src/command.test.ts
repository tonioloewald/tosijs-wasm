/** The command: which files it takes, what it writes, and what it leaves alone. */
import { afterEach, beforeEach, expect, it } from 'bun:test'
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
