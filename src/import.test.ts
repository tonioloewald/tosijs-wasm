/** Kernels from other files: that each call reaches the one its own file means, and what is refused. */
import { describe, expect, it } from 'bun:test'
import { parse } from 'acorn'
import { loadWith } from './kernels.probe'
import { readKernels, writeModule } from './index'

/** The kernels of `a.kernels.ts`, with these other files beside it. */
const read = (files: Record<string, string>, main = 'a') =>
  readKernels(files[main], `${main}.kernels.ts`, (path) => {
    const name = path.replace(/^\.\/|\.kernels(\.[jt]s)?$/g, '')
    return { text: files[name], from: `${name}.kernels.ts` }
  })
const load = async (files: Record<string, string>) => {
  const { kernels, options } = read(files)
  return loadWith(kernels, options)
}
const whyNot = (files: Record<string, string>): string => {
  try {
    const { kernels, options } = read(files)
    writeModule(kernels, options)
  } catch (e: any) {
    expect(e.name).toBe('KernelError')
    return e.message
  }
  throw new Error('it was taken')
}

describe('a call reaches the kernel its own file means', () => {
  it('though two files have helpers and constants of the same names', async () => {
    const { f } = await load({
      a: `import { total } from './b.kernels'
const SCALE = 2
function helper(x: f64): f64 { return x * SCALE }
export function f(x: f64): f64 { return helper(x) * 1000 + total(x) }`,
      b: `import { total as more } from './c.kernels'
const SCALE = 3
function helper(x: f64): f64 { return x * SCALE }
export function total(x: f64): f64 { return helper(x) * 10 + more(x) }`,
      c: `const SCALE = 5
function helper(x: f64): f64 { return x * SCALE }
export function total(x: f64): f64 { return helper(x) }`,
    })
    expect(f(1)).toBe(2035)
  })

  it('under another name, and with constants, arrays and vectors', async () => {
    const { f, buffer } = await load({
      a: `import { scale as times, WIDE as N, HALF } from './b.kernels'
const TWICE = N * 2
export function f(xs: Float32Array): f64 {
  times(xs, HALF)
  return xs[0] + xs[3] + TWICE
}`,
      b: `export const WIDE = 4
export const HALF: f32 = 0.5
function by(v: f32x4, x: f32): f32x4 { return f32x4_mul(v, f32x4_splat(x)) }
export function scale(xs: Float32Array, x: f32): void { f32x4_store(xs, 0, by(f32x4_load(xs, 0), x)) }`,
    })
    const xs = new Float32Array([2, 0, 0, 6])
    expect(f(xs)).toBe(12)
    // written through the other file's kernel, and so copied back
    expect([...xs]).toEqual([1, 0, 0, 3])
    expect([...buffer(Float32Array, 1)]).toEqual([0])
  })

  it('a whole-number constant stays one, and a double a double', async () => {
    const { f, g } = await load({
      a: `import { I, D } from './b.kernels'
export function f(): f64 { return I * 2000000000 }
export function g(): f64 { return D * 2000000000 }`,
      b: `export const I = 5
export const D = 5.0
export function x(): void {}`,
    })
    const same = await load({
      a: `const I = 5
const D = 5.0
export function f(): f64 { return I * 2000000000 }
export function g(): f64 { return D * 2000000000 }`,
    })
    expect([f(), g()]).toEqual([same.f(), same.g()])
    // an i32 wraps round, and a double doesn't: otherwise this shows nothing
    expect(f()).not.toBe(g())
  })
})

describe('what is in the module', () => {
  const b = `export const MEMORY = 65536
export function used(x: f64): f64 { return helper(x) }
function helper(x: f64): f64 { return x }
export function unused(x: f64): f64 { return x + 1 }`
  it('is what is used, and only its own file’s exports can be called', async () => {
    const files = {
      a: `import { used } from './b.kernels'
export function f(x: f64): f64 { return used(x) }`,
      b,
    }
    const { kernels, options } = read(files)
    expect(kernels.map((k) => [k.name, k.file])).toEqual([
      ['f', undefined],
      ['used', 'b.kernels.ts'],
      ['helper', 'b.kernels.ts'],
    ])
    expect(Object.keys(await load(files)).sort()).toEqual(['f', 'ready'])
    // the room is the file's own to say
    expect(options.memory).toBeUndefined()
  })

  it('has one of each, however many files lead to it', () => {
    const { kernels } = read({
      a: `import { b } from './b.kernels'
import { c } from './c.kernels.js'
import { d } from './d.kernels.ts'
export function f(x: f64): f64 { return b(x) + c(x) + d(x) }`,
      b: `import { d } from './d.kernels'
export function b(x: f64): f64 { return d(x) }`,
      c: `import { d } from './d.kernels'
export function c(x: f64): f64 { return d(x) }`,
      d: 'export function d(x: f64): f64 { return x }',
    })
    expect(kernels.map((k) => k.name).sort()).toEqual(['b', 'c', 'd', 'f'])
  })

  it('leaves out an exported kernel that only a kernel can call, and says so', async () => {
    const files = {
      a: `export function half(v: f32x4): f32x4 { return f32x4_mul(v, f32x4_splat(0.5)) }
export function f(x: f64): f32 { return f32x4_extract_lane(half(f32x4_splat(x)), 0) }`,
    }
    const module = await load(files)
    expect(Object.keys(module).sort()).toEqual(['f', 'ready'])
    expect(module.f(3)).toBe(1.5)
    const { kernels, options } = read(files)
    expect(writeModule(kernels, options)).toMatch(
      /only for other kernels: half/
    )
  })

  it('has a memory if any kernel in it needs one, though none takes an array from JavaScript', async () => {
    const area = 'export function area(w: f64, h: f64): f64 { return w * h }'
    for (const files of [
      // one that only kernels can call
      {
        a: `export function four(xs: Float32Array, i: i32): f32x4 { return f32x4_load(xs, i * 4) }\n${area}`,
      },
      // one that nothing calls
      {
        a: `function first(xs: Float32Array): f32 { return xs[0] }\n${area}`,
      },
      // one from another file, in a branch that isn't taken
      {
        a: `import { first } from './b.kernels'
function none(xs: Float32Array): f32 { return first(xs) }\n${area}`,
        b: 'export function first(xs: Float32Array): f32 { return xs[0] }',
      },
    ] as Record<string, string>[]) {
      const module = await load(files)
      await module.ready
      expect(module.area(3, 4)).toBe(12)
      expect(Object.keys(module).sort()).toEqual(['area', 'ready'])
    }
  })

  it('is not a kernel that only has the name of a variable', async () => {
    const files = {
      a: `import { scaled, by } from './b.kernels'
export function f(x: f64, length: f64): f64 { const by = length; return (scaled)(x, by) }`,
      b: `export function scaled(x: f64, length: f64): f64 { return x * length }
export function length(xs: Float32Array): f64 { return xs[0] }
export function by(x: f64): f64 { return x }`,
    }
    expect(read(files).kernels.map((k) => k.name)).toEqual(['f', 'scaled'])
    expect((await load(files)).f(3, 4)).toBe(12)
  })

  it('from a package is said at the top, through other files too, and nowhere else', () => {
    const files: Record<string, string> = {
      a: `import { b } from './b.kernels'
export function f(x: f64): f64 { return b(x) }`,
      b: `import { one } from 'some-vectors/v.kernels'
import { TWO } from '@of/numbers/n.kernels.js'
export function b(x: f64): f64 { return one(x) + TWO }`,
      'some-vectors/v': `import { c } from './c.kernels'
export function one(x: f64): f64 { return c(x) }`,
      c: 'export function c(x: f64): f64 { return x }',
      '@of/numbers/n': `export const TWO = 2
export function two(): f64 { return TWO }`,
    }
    const written = (main: string) => {
      const { kernels, options } = read(files, main)
      return writeModule(kernels, options)
    }
    expect(written('a')).toContain(
      '\n// With kernels from: @of/numbers/n.kernels.js, some-vectors/v.kernels\n'
    )
    expect(written('some-vectors/v')).not.toContain('With kernels from')
    const sneaky = writeModule(read(files, 'c').kernels, {
      packages: ['a\nalert(1)', 'b\u2028alert(2)\r\n'],
    })
    for (const line of sneaky.split(/[\n\r\u2028\u2029]/))
      if (/alert/.test(line)) expect(line).toStartWith('// With kernels from: ')
  })

  it('a kernel that is checked in its own file isn’t checked again', () => {
    const { kernels } = read({
      a: `import { b } from './b.kernels'
export function f(x: f64): f64 { return b(x) }`,
      b: `import type { bPlain } from './b-plain'
export function b(x: f64): Checked<f64, typeof bPlain, 0> { return x }`,
    })
    expect(kernels.map((k) => k.checked)).toEqual([undefined, undefined])
  })
})

describe('a file passes on what another has', () => {
  const b = `/** Twice it. */
export function twice(x: f64): f64 { return by(x) }
function by(x: f64): f64 { return x * N }
export const N = 2
export function both(v: f32x4): f32x4 { return f32x4_mul(v, f32x4_splat(N)) }`
  it('and its module exports them', async () => {
    const files = {
      a: "export { twice, N as TWO, both } from './b.kernels'",
      b,
    }
    const module = await load(files)
    expect(Object.keys(module).sort()).toEqual(['TWO', 'ready', 'twice'])
    expect([module.twice(21), module.TWO]).toEqual([42, 2])
    const { kernels, options } = read(files)
    expect(writeModule(kernels, options)).toMatch(
      /Twice it\.\s+\*\/\nexport function twice\(x: number\): number/
    )
  })

  it('under another name, also through a second file, and beside its own', async () => {
    const files = {
      a: `export { double } from './c.kernels'
import { double as d, both, TWO } from './c.kernels'
export function f(x: f64): f64 { return d(x) * 10 + twice(x) + TWO + f32x4_extract_lane(both(f32x4_splat(1)), 0) }
function twice(x: f64): f64 { return x + x + x }`,
      c: "export { twice as double, both, N as TWO } from './b.kernels'",
      b,
    }
    const module = await load(files)
    expect(Object.keys(module).sort()).toEqual(['double', 'f', 'ready'])
    expect([module.double(3), module.f(1)]).toEqual([6, 27])
    // one of it, though it is exported and called
    const { kernels } = read(files)
    expect(kernels.filter((k) => k.body.includes('by(')).length).toBe(1)
  })

  it('under a name that means something else, or the same, in the file itself', async () => {
    const module = await load({
      a: `export { twice, N as by } from './b.kernels'
import { twice, N } from './b.kernels'
const M = 5
function by(x: f64): f64 { return twice(x) + N + M }
export function f(x: f64): f64 { return by(x) }`,
      b,
    })
    expect([module.twice(3), module.by, module.f(3)]).toEqual([6, 2, 13])
  })

  it('but not into its own kernels, and not twice', () => {
    expect(
      whyNot({
        a: `export { twice } from './b.kernels'
export function f(x: f64): f64 { return twice(x) }`,
        b,
      })
    ).toMatch(/^a\.kernels\.ts:2: `f`: .*`twice`/)
    for (const [line, why] of [
      [
        "export { twice, twice } from './b.kernels'",
        /`twice` is declared twice/,
      ],
      [
        "export { twice, twice as again } from './b.kernels'",
        /`twice` is exported already/,
      ],
      ["export { twice as f } from './b.kernels'", /`f` is declared twice/],
      ["export * from './b.kernels'", /by name/],
      ["export { by } from './b.kernels'", /exports no `by`/],
      ["export { twice } from './b'", /isn't a file of kernels/],
      ['export { f }', /holds functions/],
      ['export const f = 1', /`f` is declared twice/],
      ["export { N as f } from './b.kernels'", /`f` is declared twice/],
    ] as const)
      expect(
        whyNot({ a: `\n${line}\nexport function f(): void {}`, b }),
        line
      ).toMatch(why)
  })
})

describe('what is refused, and where', () => {
  const b = `export function b(x: f64): f64 { return x }
function hidden(x: f64): f64 { return x }
const ALSO = 1`
  const f = 'export function f(x: f64): f64 { return x }'
  it('an import of anything but kernels by name', () => {
    for (const [line, why] of [
      ["import { b } from './b'", /`\.\/b` isn't a file of kernels/],
      ["import { b } from './b.wasm'", /`\.\/b\.kernels`/],
      ["import { b } from 'b/index.js'", /isn't a file of kernels/],
      ["import * as b from './b.kernels'", /by name/],
      ["import b from './b.kernels'", /by name/],
      ["import './b.kernels'", /by name/],
      ["import { type b } from './b.kernels'", /import type/],
      ["import { b.c } from './b.kernels'", /`b\.c`/],
      ["import { c } from './b.kernels'", /b\.kernels\.ts exports no `c`/],
      ["import { hidden } from './b.kernels'", /exports no `hidden`/],
      ["import { ALSO } from './b.kernels'", /exports no `ALSO`/],
      ["import { toString } from './b.kernels'", /exports no `toString`/],
      ["import { b as f } from './b.kernels'", /`f` is declared twice/],
      ["import { b, b } from './b.kernels'", /`b` is declared twice/],
      ["import { b as f32x4_abs } from './b.kernels'", /an operation/],
    ] as const) {
      const said = whyNot({ a: `\n${line}\n${f}`, b })
      expect(said, line).toMatch(why)
      // `f` is the second of its name, one line down
      expect(said, line).toMatch(/^a\.kernels\.ts:[23]: /)
    }
  })

  it('files that import each other, and itself', () => {
    const one = (name: string, from: string) =>
      `import { ${from} } from './${from}.kernels'
export function ${name}(x: f64): f64 { return ${from}(x) }`
    expect(
      whyNot({ a: one('a', 'b'), b: one('b', 'c'), c: one('c', 'b') })
    ).toBe(
      'c.kernels.ts:1: these files import each other: b.kernels.ts → c.kernels.ts → b.kernels.ts'
    )
    expect(whyNot({ a: one('f', 'a') })).toMatch(/import each other/)
  })

  it('a mistake in the other file, in that file and on its line', () => {
    const a = `import { b } from './b.kernels'
export function f(x: f64): f64 { return b(x) }`
    expect(
      whyNot({ a, b: '\n\nexport function b(x: f64): f64 { return y }' })
    ).toBe('b.kernels.ts:3: `b`: Unknown identifier: y')
    expect(whyNot({ a, b: '\nlet x = 1' })).toMatch(/^b\.kernels\.ts:2: /)
    // and a wrong call of it, where the call is
    expect(whyNot({ a: a.replace('b(x)', 'b(x, x)'), b })).toMatch(
      /^a\.kernels\.ts:2: `f`: .*expects 1/
    )
  })

  it('an export of what it imports, and how to write that', () => {
    const b = 'export function f(x: f64): f64 { return x }'
    const a = `import { f } from './b.kernels'\nexport { f };`
    expect(whyNot({ a, b })).toBe(
      "a.kernels.ts:2: a file of kernels holds functions, number constants and imports, not `export { f };`: to export what it imports, write `export { f } from '…'`"
    )
  })

  it('a call of what another file has, without importing it', () => {
    const a = `import { b } from './b.kernels'
export function f(x: f64): f64 { return b(x) + hidden(x) }`
    expect(
      whyNot({ a, b: b.replace('return x }\nf', 'return hidden(x) }\nf') })
    ).toMatch(/^a\.kernels\.ts:2: `f`: there is no kernel `hidden`/)
  })

  it('an import where nothing can open it', () => {
    expect(() =>
      readKernels(`import { b } from './b.kernels'\n${f}`, 'a.kernels.ts')
    ).toThrow(/^a\.kernels\.ts:1: .*can't be opened here/)
  })
})

it('a word of JavaScript is refused as a name, wherever a name is given', () => {
  const b = `export function f(x: f64): f64 { return x }
export const N = 2`
  const words =
    'default delete class await let eval yield static null __proto__'.split(' ')
  // as JavaScript sees it: none of them can be the name of a function in a module
  for (const word of words.slice(0, -1))
    expect(
      () =>
        parse(`export function ${word}() {}`, {
          ecmaVersion: 2022,
          sourceType: 'module',
        }),
      word
    ).toThrow()
  for (const word of words)
    for (const a of [
      `export { f as ${word} } from './b.kernels'`,
      `export { f, N as ${word} } from './b.kernels'`,
      `import { f as ${word} } from './b.kernels'\nexport function g(): f64 { return 1 }`,
      `export function ${word}(): f64 { return 1 }`,
      `export const ${word} = 1\nexport function g(): f64 { return 1 }`,
    ])
      expect(whyNot({ a, b }), a).toContain(
        `nothing can be called \`${word}\`, which is a word of JavaScript`
      )
  for (const name of ['default', '__proto__'])
    expect(() =>
      writeModule([{ id: 'a', name, params: [], body: 'return 1' }])
    ).toThrow('a word of JavaScript')
})

it('a licence goes into every module that a kernel of it is in, once, and can’t leave its comment', () => {
  const notice = '@license\n * (C) Somebody\u2028alert(1)\n *\n * Keep this.'
  const files = {
    a: `import { f, g } from './b.kernels'
/** What it is for. */
export function h(x: f64): f64 { return f(x) + g(x) }`,
    b: `/**
 * Halves.
 *
 * ${notice}
 */
function half(x: f64): f64 { return x / 2 }
export function f(x: f64): f64 { return half(x) }
/** ${notice} */
export function g(x: f64): f64 { return x }
export function free(x: f64): f64 { return x }`,
  }
  const module = (main: string) => {
    const { kernels, options } = read(
      main === 'a' ? files : { ...files, a: main }
    )
    return writeModule(kernels, options)
  }
  const text = module('a')
  expect(text).toContain('//\n// (C) Somebody alert(1)\n//\n// Keep this.\n')
  expect(text.split('Somebody').length).toBe(2)
  expect(text).toContain('/**\n * What it is for.\n */')
  // on a kernel that is passed on it is at the top, and not in its comment too
  expect(
    module("export { g } from './b.kernels'").split('Somebody').length
  ).toBe(2)
  expect(module("export { free } from './b.kernels'")).not.toContain('Somebody')
})

it('a kernel can’t be named like an operation, which would be called in its place', () => {
  const a = (name: string) => `function ${name}(v: f32x4): f32x4 { return v }
export function f(x: f64): f32 { return f32x4_extract_lane(${name}(f32x4_splat(x)), 0) }`
  for (const name of ['f32x4_abs', 'f64x2_mine', 'v128_load'])
    expect(whyNot({ a: a(name) })).toMatch(
      new RegExp(`^a\\.kernels\\.ts:1: \`${name}\` .*an operation`)
    )
  expect(() =>
    writeModule([
      {
        id: 'f',
        name: 'f32x4_abs',
        params: ['x: f64'],
        returnType: 'f64',
        body: 'return x',
      },
    ])
  ).toThrow(/an operation/)
})
