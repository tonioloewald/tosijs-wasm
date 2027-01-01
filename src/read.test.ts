/** Files of kernels: what is read out of them, and what is refused, with its line. */
import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadFile } from './kernels.probe'
import { writeModule } from './module'
import { readKernels } from './read'

const written = (text: string) => {
  const { kernels, options } = readKernels(text, 'src/a.kernels.ts')
  return writeModule(kernels, options)
}
const whyNot = (text: string): string => {
  try {
    written(text)
  } catch (e: any) {
    expect(e.name).toBe('KernelError')
    return e.message
  }
  throw new Error('it was taken')
}
/** The value of an expression over the constants of a file. */
const valueIn = async (constants: string, expression: string, type = 'f64') =>
  (
    await loadFile(
      `${constants}\nexport function f(): ${type} { return ${expression} }`
    )
  ).f()

describe('what is read', () => {
  it('functions, with comments, brackets and strings where they can confuse', async () => {
    const m = await loadFile(`// it's a { file
import type { f64, i32 } from 'tosijs-wasm/kernel'
import type {} from "./a;b{"
/* } export function no(): void {} */

export function sum(
  xs: Float64Array, // the numbers :)
  n: i32,
): f64 {
  let s = 0 // don't {
  for (let i: i32 = 0; i < n; i++) { s += xs[i]! / 2 + twice(xs[i]!) / 4 /* } */ }
  return s
}

function twice(x: number): number { return x * 2 }; export function none(): void {}
`)
    expect(m.sum([1, 2.5], 2)).toBe(3.5)
    expect(m.none()).toBeUndefined()
    expect(m.twice).toBeUndefined() // it isn't exported there, so it isn't here
  })

  it('an element with a `!`, and what only looks like one', async () => {
    const m = await loadFile(`export function f(xs: Float64Array, a: f64): f64 {
  let k = 0
  if (xs[0]!== a) { k += 1 }
  if (xs[0]! != a) { k += 2 }
  if (!(xs[0]! > a) && !xs[1]!) { k += 4 }
  xs[1]! += 8
  xs[0]! = 9
  return k
}`)
    const xs = new Float64Array([1, 0])
    expect(m.f(xs, 2)).toBe(7)
    expect([...xs]).toEqual([9, 8])
    xs.set([2, 1])
    expect(m.f(xs, 2)).toBe(0)
  })

  it('a comment for its reader goes with the kernel, and any other doesn’t', () => {
    const text = written(`/** The file. */
import type {} from 'x'
/**
 * Doubles them.
 *
 *   xs: which
 */
export function a(xs: Float32Array): void { xs[0] = 2 }
/** Gives one. */
export function b(): i32 { return 1 }
// Not this
export function c(): i32 { return 1 }`)
    expect(text).toContain(`/**
 * Doubles them.
 *
 *   xs: which
 *
 * Writes \`xs\`.
 */
export function a(`)
    expect(text).toContain('/**\n * Gives one.\n */\nexport function b(')
    expect(text).not.toMatch(/Not this|The file/)
    expect(text).toStartWith('// Written by tosijs-wasm from a.kernels.ts.')
  })
})

describe('constants (board #6050)', () => {
  it('the least whole number is what it is written out, in a sum and as an i32', async () => {
    const least = 'const LEAST = -2147483648'
    for (const LEAST of ['LEAST', '(-2147483648)']) {
      const value = (x: string) => valueIn(least, x.replace('LEAST', LEAST))
      expect(await value('LEAST - 2'), LEAST).toBe(-2147483650)
      expect(await value('LEAST * 2'), LEAST).toBe(-4294967296)
      expect(await value('-LEAST'), LEAST).toBe(2147483648)
      expect(await value('7 | LEAST'), LEAST).toBe(7 | -2147483648)
      expect(
        await value('i32x4_extract_lane(i32x4_splat(LEAST), 1)'),
        LEAST
      ).toBe(-2147483648)
      expect(await valueIn(least, LEAST, 'i32')).toBe(-2147483648)
    }
    // and one past the other end is no i32, either way
    for (const big of ['BIG', '2147483648']) {
      // not toThrow('…'): the engine puts the source of this line in its own errors, and so the text it looks for
      const why = await valueIn('const BIG = 2147483648', big, 'i32').catch(
        (e) => e.name
      )
      expect(why, big).toBe('KernelError')
    }
    const typed = 'const LEAST: i32 = -2147483648'
    expect(await valueIn(typed, 'LEAST & -1')).toBe(-2147483648)
  })

  it('have the value JavaScript gives them, and are exported if they say so', async () => {
    const constants = `export const A = 4 // four
const B: f32 = 0.1; const C = (A + 2) * -A / 5
const D = 1 << 20 | 3, `.replace(', ', '')
    const js = { A: 4, B: Math.fround(0.1), C: -24 / 5, D: (1 << 20) | 3 }
    for (const [name, value] of Object.entries(js))
      expect(await valueIn(constants, name), name).toBe(value)
    expect(await valueIn('const T = Math.PI * 2', 'T')).toBe(Math.PI * 2)
    expect(await valueIn('const Z = -0', '1 / Z')).toBe(-Infinity)
    expect(await valueIn('const X = 0x1e', 'X', 'i32')).toBe(30)
    expect(await valueIn('const L = -2147483648', 'L')).toBe(-2147483648)
    const m = await loadFile(`${constants}
export const N = -1.5
export const Z = -0
export function f(): void {}`)
    expect([m.A, m.N, m.B, m.Z]).toEqual([4, -1.5, undefined, -0])
  })

  it('stand for a number written there: an index, an offset, a lane, and whole or not', async () => {
    const m = await loadFile(`const STEP = 16
const LANE = STEP / 8
export function f(xs: Float32Array): f64 {
  let s = STEP
  s += 0.5
  return s + xs[LANE] + f32x4_extract_lane(f32x4_load(xs, STEP), LANE)
}
const BIG = 2e9
const SAME = BIG
const MADE = 2000000.0 * 1000
const WRAPS = 2000000000
export function big(): f64 { return BIG + BIG }
export function same(): f64 { return SAME + SAME }
export function made(): f64 { return MADE + MADE }
export function wraps(): f64 { return WRAPS + WRAPS }`)
    expect(m.f([0, 1, 2, 3, 4, 5, 6, 7])).toBe(24.5)
    expect([m.big(), m.same(), m.made()]).toEqual([4e9, 4e9, 4e9])
    expect(m.wraps()).toBe(-294967296) // as the same number written there does
  })

  it('a variable or a parameter hides one, and one below a kernel is seen', async () => {
    const m = await loadFile(`export function f(A: f64): f64 {
  let s = A + B
  for (let B = 1; B < 2; B++) { s += B * 100 }
  return s + B
}
const A = 7
const B = 1000`)
    expect(m.f(5)).toBe(2105)
    // and it is the variable that may have a fraction
    expect(
      whyNot(`const A = 7
export function f(xs: Float32Array, A: f64): f64 { return xs[A] }`)
    ).toMatch(/may have a fraction/)
  })

  it('refuses one that isn’t a number, by what is wrong with it', () => {
    const f = '\nexport function f(): void {}'
    for (const [text, why] of [
      ['const A = Math.random()', /`A` has to be .* `Math.random\(\)` isn't/],
      ['const A = B * 2\nconst B = 1', /`B` isn't/],
      ['const A = [1, 2]', /`\[1, 2\]` isn't/],
      ['const A = "a"', /isn't/],
      ['const A = 1, B = 2', /isn't/],
      ['const A = 1 as const', /something after its value/],
      ['const A: i32 = 1.5', /1\.5 isn't a whole number of 32 bits/],
      ['const A: f23 = 1', /`f23`, and a constant is/],
      ['const A = ', /can't be read/],
      ['const f = 1', /`f` is declared twice/],
      ['export const ready = 1', /a `ready` of its own/],
    ] as const)
      expect(whyNot(text + f), text).toMatch(why)
    expect(whyNot('const A = 1\nexport function f(): void { A = 2 }')).toMatch(
      /`A` is a constant/
    )
  })
})

describe('what is refused, and where', () => {
  it('anything a module would silently lack', () => {
    const f = 'export function f(): void {}\n'
    for (const line of [
      'let x = 1',
      'export type T = number',
      'export default function g(): void {}',
      'export { f }',
      'export async function g(): void {}',
      'const g = () => 1',
      'class A {}',
      'f()',
    ])
      expect(whyNot(f + line), line).toStartWith('src/a.kernels.ts:2: ')
    expect(whyNot(f + "import { type a } from './a'")).toMatch(/import type/)
    expect(whyNot('// nothing')).toMatch(/no kernel in this file/)
    expect(whyNot('function f(): void {}')).toMatch(/no kernel is exported/)
  })

  it('a head that doesn’t say all', () => {
    for (const [head, why] of [
      ['f(x)', /`x` is not a parameter/],
      ['f(x?: f64): void', /not a parameter/],
      ['f(x: f64 = 1): void', /not a parameter/],
      ['f({ x }: P): void', /not a parameter/],
      ['f(x: f64)', /has to say what it returns/],
      ['f(x: I32): void', /`I32`, which is not a type a kernel can take/],
      ['f(): string', /it returns `string`/],
      ['f<T>(x: T): void', /a file of kernels holds/],
    ] as const)
      expect(whyNot(`\nexport function ${head} {}`), head).toMatch(why)
    expect(whyNot('export function f(): void {')).toMatch(/never closed/)
  })

  it('every mistake in the kernels, each with its own line', () => {
    expect(
      whyNot(`const A = 1

export function f(xs: Float32Array): f64 {
  // two lines
  let a = b
  if (a > 0) {
    a = Math.sin(a)
  }
  let c: f23 = 0
  return 0
}`)
    ).toBe(
      'src/a.kernels.ts:9: `f`: `c` is a `f23`, and a variable is an i32, f32 or f64 (or number)'
    )
    expect(
      whyNot(`
export function f(): f64 {
  let a = b
  if (a > 0) {
    a = Math.sin(a)
  }
}
export function g(x: f64): f64 {

  return x +* 2
}`).split('\n')
    ).toEqual([
      'src/a.kernels.ts:3: `f`: Unknown identifier: b',
      expect.stringMatching(
        /^src\/a.kernels.ts:5: `f`: WebAssembly has no `Math\.sin`/
      ),
      'src/a.kernels.ts:10: `g`: Parse error: Unexpected token',
    ])
  })
})

it('a file of kernels, its module and the package’s types pass tsc at its strictest', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-file-'))
  try {
    const text = `import type { f32, f64, i32 } from 'tosijs-wasm/kernel'

/** How many go in one. */
export const STEP = 4
const HALF: f32 = 0.5

/** Halves them. */
export function halve(xs: Float32Array, n: i32): void {
  const half = f32x4_splat(HALF)
  for (let i = 0; i < n; i += STEP) {
    f32x4_store(xs, i * 4, f32x4_mul(f32x4_load(xs, i * 4), half))
  }
}

export function first(xs: Float64Array): f64 {
  const v = f64x2_load(xs, 0)
  if (f64x2_any_true(f64x2_lt(v, f64x2_splat(0)))) return inner(xs[0]!)
  return f64x2_extract_lane(v, 0)
}

function inner(x: f64): f64 {
  return -x
}
`
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    writeFileSync(join(dir, 'a.kernels.ts'), text)
    writeFileSync(join(dir, 'a.wasm.ts'), written(text))
    writeFileSync(
      join(dir, 'wrong.kernels.ts'),
      `import type { f64 } from 'tosijs-wasm/kernel'
export function f(xs: Float32Array): f64 {
  // @ts-expect-error a mask is not a vector
  f32x4_neg(f32x4_lt(f32x4_load(xs, 0), f32x4_load(xs, 0)))
  // @ts-expect-error nor are two doubles four singles
  f32x4_neg(f64x2_splat(1))
  // @ts-expect-error a name that isn't there
  return missing
}`
    )
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noUnusedLocals: true,
          noUnusedParameters: true,
          noImplicitReturns: true,
          noUncheckedIndexedAccess: true,
          exactOptionalPropertyTypes: true,
          verbatimModuleSyntax: true,
          isolatedDeclarations: true,
          declaration: true,
          paths: {
            'tosijs-wasm/kernel': [join(import.meta.dir, 'kernel.ts')],
          },
          noEmit: true,
          target: 'es2022',
          module: 'nodenext',
          lib: ['es2022', 'dom'],
          types: [],
        },
        include: ['*.ts'],
      })
    )
    const tsc = Bun.spawnSync(
      [join(import.meta.dir, '../node_modules/.bin/tsc'), '-p', '.'],
      { cwd: dir }
    )
    expect(tsc.stdout.toString()).toBe('')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)

describe('`Checked`', () => {
  const f = (type: string, before = 'export ') =>
    `${before}function f(): ${type} { return 1 }
export function g(): f64 { return 1 }`
  const of = (type: string) => readKernels(f(type)).kernels[0]

  it('says what is returned, the JavaScript, and how close', () => {
    expect(of('Checked<f64, typeof plain, 0.00002>')).toMatchObject({
      returnType: 'f64',
      checked: { against: 'plain', within: 0.00002 },
    })
    expect(
      of('Checked<\n  i32, // whole\n  typeof $p_1,\n  2e-5,\n>')
    ).toMatchObject({
      returnType: 'i32',
      checked: { against: '$p_1', within: 0.00002 },
    })
    expect(of('Checked<void, typeof p, 1_000>')).toMatchObject({
      returnType: undefined,
      checked: { within: 1000 },
    })
    expect(of('f64').checked).toBeUndefined()
  })

  it('changes nothing in the module', () => {
    expect(written(f('Checked<f64, typeof p, 0>'))).toBe(written(f('f64')))
  })

  it('is refused when it can’t be read, or nothing could check it', () => {
    for (const type of [
      'Checked',
      'Checked<f64>',
      'Checked<f64, plain, 0.1>',
      'Checked<f64, typeof plain>',
      'Checked<f64, typeof plain, -1>',
      'Checked<f64, typeof plain, NEAR>',
      'Checked<f64, typeof plain, 1.2.3>',
      'Checked<f64, typeof plain, 1e999>',
    ])
      expect(whyNot(f(type)), type).toMatch(
        /^src\/a\.kernels\.ts:1: `f`: `Checked.* can't be read/
      )
    expect(whyNot(f('Checked<f32x4, typeof p, 0>'))).toMatch(/f32x4/)
    expect(whyNot(f('Checked<f64, typeof p, 0>', ''))).toMatch(
      /`f` isn't exported/
    )
  })
})

it('a long run of spaces is read at once', () => {
  const gap = ' '.repeat(20_000)
  const began = performance.now()
  for (const text of [
    `const X:${gap}`,
    `const X:${gap}f64${gap}5`,
    `export function f():${gap}`,
    `export function f():${gap}f64${gap};`,
    `import type${gap}x`,
    `export${gap}`,
    `export function f(): Checked<${gap}f64${gap}> { return 1 }`,
  ])
    whyNot(text)
  // It took minutes, so this is no measurement: it only has to end.
  expect(performance.now() - began).toBeLessThan(5000)
})

it('an f32 constant is the same number in the module and in its kernels', async () => {
  const m = await loadFile(`export const X: f32 = 0.1
export function f(): f64 { return X }`)
  expect(m.X).toBe(Math.fround(0.1))
  expect(m.f()).toBe(m.X)
})
