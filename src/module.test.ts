/**
 * The module that is written for a set of kernels: what it does with arrays, what it does where there is
 * no WebAssembly, and that it is TypeScript a strict project can commit.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { gzipSync } from 'node:zlib'
import { ARRAY_TYPES, compileKernels } from './compiler'
import { writeModule } from './module'
import { readKernels } from './read'
import { corpus, kernelsIn, load, loadWith } from './kernels.probe'

const DOUBLE = `wasm function double(xs: Float32Array, n: i32): f64 {
  for (let i = 0; i < n; i++) { xs[i] = xs[i] * 2.0 }
  return 0.0
}`

describe('arrays', () => {
  it('one made by buffer is passed as it is; any other is copied in and out', async () => {
    const { double, buffer } = await load(DOUBLE)
    const inside = buffer(Float32Array, 2)
    inside.set([1, 2])
    double(inside, 2)
    expect([...inside]).toEqual([2, 4])
    const outside = new Float32Array([3, 4])
    double(outside, 2)
    expect([...outside]).toEqual([6, 8])
  })

  it('a kernel sees one array under two names as one', async () => {
    const m =
      await load(`wasm function f(to: Float32Array, from: Float32Array): f64 { to[0] = 7.0
  return from[0] }`)
    const inside = m.buffer(Float32Array, 1)
    expect(m.f(inside, inside)).toBe(7)
    const outside = new Float32Array(1)
    expect(m.f(outside, outside)).toBe(7) // one copy, as in JavaScript
    expect(outside[0]).toBe(7)
  })

  it('a plain array, or one of another kind, is converted, and nothing else is touched', async () => {
    const { double, buffer } = await load(DOUBLE)
    const other = buffer(Float32Array, 2)
    other.set([5, 6])
    const plain = [1, 2]
    double(plain, 2)
    expect(plain).toEqual([2, 4])
    // these ints are the bits of 1.0, so reading them as floats would show
    const ints = new Int32Array([1065353216, 4])
    double(ints, 2)
    expect([...ints]).toEqual([2130706432, 8])
    expect([...other]).toEqual([5, 6])
  })

  it('anything else is refused, naming the kernel and the parameter', async () => {
    const { double } = await load(DOUBLE)
    expect(() => double(null, 2)).toThrow(
      "'double' expects a Float32Array for 'xs', got null"
    )
    expect(() => double(7, 2)).toThrow('got number')
  })

  for (const type of ARRAY_TYPES)
    it(`${type}: read, written, in place and copied`, async () => {
      const m =
        await load(`wasm function move(from: ${type}, to: ${type}, n: i32): f64 {
  let sum = 0.0
  for (let i = 0; i < n; i++) { sum = sum + from[i]
    to[i] = from[i] }
  return sum
}`)
      const Type = (globalThis as any)[type]
      const values = type.startsWith('Uint') ? [0, 9, 200] : [0, 9, -100]
      const from = m.buffer(Type, 3)
      from.set(values)
      const to = m.buffer(Type, 3)
      const sum = values[1] + values[2]
      expect(m.move(from, to, 3)).toBe(sum)
      expect([...to]).toEqual(values)
      const copied = new Type(3)
      expect(m.move(new Type(values), copied, 3)).toBe(sum)
      expect([...copied]).toEqual(values)
    })

  it('one the kernel never reads', async () => {
    const m = await load(
      'wasm function f(xs: Float32Array): f64 { return 42.0 }'
    )
    expect(m.f(new Float32Array(4))).toBe(42)
  })

  it('a whole number stored in floats, and a fraction stored in whole numbers', async () => {
    const m =
      await load(`wasm function fill(xs: Float32Array, n: i32): f64 { for (let i = 0; i < n; i++) { let v = i * 2
  xs[i] = v }
  return 0.0 }
wasm function cut(from: Float32Array, to: Int32Array, n: i32): f64 { for (let i = 0; i < n; i++) { to[i] = from[i] }
  return 0.0 }`)
    const xs = new Float32Array(4)
    m.fill(xs, 4)
    expect([...xs]).toEqual([0, 2, 4, 6])
    const to = new Int32Array(2)
    m.cut(new Float32Array([2.75, -1.5]), to, 2)
    expect([...to]).toEqual([2, -1])
  })

  it('when the 64 MB is used up, it says so', async () => {
    const { double, buffer } = await load(DOUBLE)
    buffer(Float32Array, 15 * 1024 * 1024)
    expect(() => buffer(Float32Array, 2 * 1024 * 1024)).toThrow(
      /no room for a buffer: 8388608 bytes, and the largest free piece is 4194304 of 67108864/
    )
    expect(() => double(new Float32Array(2 * 1024 * 1024), 1)).toThrow(
      /no room for the copy of 'xs' that 'double' needs/
    )
    // and what still fits still works
    const small = new Float32Array([1])
    double(small, 1)
    expect(small[0]).toBe(2)
  })
})

it('two modules may each have a kernel of the same name', async () => {
  const a = await load('wasm function f(x: f64): f64 { return x + 1.0 }')
  const b = await load('wasm function f(x: f64): f64 { return x * 100.0 }')
  expect([a.f(2), b.f(2), a.f(2)]).toEqual([3, 200, 3])
})

describe('where WebAssembly does not work', () => {
  const real = globalThis.WebAssembly
  afterEach(() => {
    globalThis.WebAssembly = real
  })
  const NO = 'no WebAssembly compiler available'
  function boom(): never {
    throw new Error(NO)
  }

  it('none at all: it loads, buffer makes ordinary arrays, a call says why', async () => {
    ;(globalThis as any).WebAssembly = undefined
    const m = await load(DOUBLE)
    const xs = m.buffer(Float32Array, 2)
    xs[0] = 1.5
    expect(xs[0]).toBe(1.5)
    await expect(m.ready).rejects.toThrow()
    expect(() => m.double(xs, 2)).toThrow(/'double' can't run here/)
  })

  for (const [how, instantiate] of [
    ['throws from both', boom],
    ['rejects', () => Promise.reject(new Error(NO))],
  ] as const)
    it(`an engine with no compiler to spare: ${how}`, async () => {
      globalThis.WebAssembly = {
        Memory: real.Memory,
        Module: boom,
        Instance: boom,
        instantiate,
      } as any
      const m = await load(DOUBLE)
      await expect(m.ready).rejects.toThrow(NO)
      expect(() => m.double([1], 1)).toThrow(
        `'double' can't run here: Error: ${NO}`
      )
    })

  it('a page that may only compile without blocking: it is ready later', async () => {
    let go = () => {}
    const wait = new Promise<void>((done) => (go = done))
    globalThis.WebAssembly = {
      Memory: real.Memory,
      Module: boom,
      Instance: boom,
      instantiate: async (bytes: any, imports: any) => {
        await wait
        return real.instantiate(bytes, imports)
      },
    } as any
    const { double, ready } = await load(DOUBLE)
    const xs = new Float32Array([1])
    expect(() => double(xs, 1)).toThrow("'double' isn't ready: await `ready`")
    go()
    await ready
    double(xs, 1)
    expect(xs[0]).toBe(2)
  })
})

describe('the text it writes', () => {
  it('names every kernel that does not compile', () => {
    expect(() =>
      writeModule(
        kernelsIn(`wasm function a(x: f64): f64 { return x % 2.0 }
wasm function b(x: f64): f64 { return x }
wasm function c(x: f64): f64 { return Math.sin(x) }`)
      )
    ).toThrow(/^`a` did not compile: .*\n`c` did not compile: .*$/)
  })

  it('refuses a name it uses itself, or one used twice', () => {
    const named = (name: string) => ({
      id: name,
      name,
      params: ['x: f64'],
      returnType: 'f64',
      body: 'return x',
    })
    expect(() => writeModule([named('buffer')])).toThrow(/`buffer`/)
    expect(() => writeModule([named('f'), named('f')])).toThrow(/`f`/)
    expect(() => writeModule([])).toThrow('there are no kernels')
    // names from a program go into the module's text; the compiler refuses most of these itself
    for (const param of ['[a = globalThis.X = 1]', 'a = run()', 'a b', '1a'])
      expect(() =>
        writeModule([{ id: 'f', name: 'f', params: [param], body: '' }])
      ).toThrow(/parameter called|did not compile/)
    const from = 'a\nglobalThis.X = 1;.kernels.ts'
    expect(writeModule([named('f')], { from })).not.toMatch(/^globalThis/m)
  })

  it('an array whose numbers its kernel can’t hold is refused', async () => {
    const m =
      await load(`wasm function first(xs: Int32Array): f64 { return xs[0] }
wasm function byte(xs: Uint8Array): f64 { return xs[0] }
wasm function single(xs: Float32Array): f64 { return xs[0] }`)
    expect(m.first([3])).toBe(3)
    expect(m.first(new Float64Array([-3]))).toBe(-3)
    expect(m.byte(new Int32Array([255]))).toBe(255)
    expect(m.single([0.1])).toBe(Math.fround(0.1)) // what a Float32Array does
    for (const [run, given] of [
      [m.first, [1.5]],
      [m.first, [NaN]],
      [m.first, [2 ** 31]],
      [m.byte, [300]],
      [m.byte, new Int8Array([-1])],
    ] as const)
      expect(() => run(given)).toThrow(/'xs' holds .*\[0\]/)
    m.byte([1]) // and its room was given back
  })

  it('no kernel can take the name of something its module uses', async () => {
    const text = await writeModule([
      {
        id: 'f',
        name: 'f',
        params: ['xs: Float32Array', 'n: i32'],
        body: 'xs[n] = 1',
      },
    ])
    const code = text.replace(/'[^'\n]*'|\/\*[\s\S]*?\*\/|\/\/.*/g, '')
    const used = Object.getOwnPropertyNames(globalThis).filter(
      (name) =>
        new RegExp(`(?<![\\w$.])${name}(?![\\w$:])`).test(code) &&
        name !== 'name'
    )
    expect(used).toContain('Number')
    for (const name of used)
      expect(
        () => writeModule([{ id: name, name, params: [], body: '' }]),
        name
      ).toThrow(/of its own/)
  })

  it('its own names all start with a $, so that a kernel can have any other', async () => {
    const id = (name: string) => ({
      id: name,
      name,
      params: ['xs: Float32Array', 'n: i32'],
      body: 'xs[n] = 1',
    })
    const text = writeModule([id('f')], { constants: { X: 1 } })
    const own = [
      ...text.matchAll(
        /^(?:export )?(?:const|let|function|interface|type|class) ([\w$]+)/gm
      ),
    ].map((m) => m[1])
    const open = [
      'f',
      'X',
      'ready',
      'space',
      'buffer',
      'Space',
      'TypedArray',
      'ArrayType',
    ]
    expect(own.filter((name) => !name.startsWith('$')).sort()).toEqual(
      open.sort()
    )
    for (const name of open.slice().filter((n) => n !== 'f' && n !== 'X'))
      expect(() => writeModule([id(name)]), name).toThrow(/of its own/)

    const words = [
      'start',
      'claim',
      'release',
      'overlap',
      'memory',
      'compute',
      'places',
      'sharesKept',
      'Block',
      'imports',
    ]
    const m = await loadWith(words.map(id))
    for (const name of words) {
      const xs = new Float32Array(3)
      m[name](xs, 1)
      expect([...xs], name).toEqual([0, 1, 0])
    }
    const room = m.space()
    const kept = room.keep(new Float32Array(2))
    m.release(kept, 0)
    expect(kept[0]).toBe(1)
    room.free()
    expect(() => writeModule([id('f')], { constants: { $memory: 1 } })).toThrow(
      /start with a \$/
    )
  })

  it('gzips nearly as well as the WebAssembly would in a file of its own', () => {
    const gzipped = (what: string | Uint8Array) =>
      gzipSync(what, { level: 9 }).length
    for (const name of ['nearest.kernels.ts', 'nearest-tree.kernels.ts']) {
      const { kernels } = readKernels(corpus(name))
      const text = writeModule(kernels)
      const without = text.replace(/(\$BYTES =\s*')[^']*/, '$1')
      const { bytes } = compileKernels(kernels)
      // 1.2 at most. It was 1.45 as base64, whose characters don't begin where the bytes do.
      const ratio = (gzipped(text) - gzipped(without)) / gzipped(bytes)
      expect([name, ratio, ratio < 1.3]).toEqual([name, ratio, true])
    }
  })

  it('a very large file of kernels compiles', async () => {
    const lines = 'x = x * 1.5 + 0.25\n'.repeat(12_000)
    const m = await loadWith([
      {
        id: 'f',
        name: 'f',
        params: ['x: f64'],
        returnType: 'f64',
        body: `if (x > 0) { ${lines} }\n return x`,
      },
    ])
    expect(m.f(-1)).toBe(-1)
  })

  it('compiles operators inside each other in no time, however deep', async () => {
    const deep = (wrap: (inner: string) => string, n = 60) => {
      let text = 'n'
      for (let i = 0; i < n; i++) text = wrap(text)
      return text
    }
    const wraps: [string, (inner: string) => string][] = [
      ...'+ - * / % | & ^ << >> >>>'
        .split(' ')
        .flatMap((op): [string, (inner: string) => string][] => [
          [`x ${op} 3`, (x) => `(${x} ${op} 3)`],
          [`3 ${op} x`, (x) => `(3 ${op} ${x})`],
        ]),
      ...['<', '==', '&&', '||'].map((op): [string, (x: string) => string] => [
        op,
        (x) => `(${x} ${op} 3)`,
      ]),
      ...['-', '!', '~'].map((op): [string, (x: string) => string] => [
        op,
        (x) => `${op}(${x})`,
      ]),
      ['!(n > 1 && x)', (x) => `!(n > 1 && ${x})`],
      ['x ? 1 : 2', (x) => `(${x} ? 1 : 2)`],
      ['n ? x : 2', (x) => `(n ? ${x} : 2)`],
      ['n ? 2 : x', (x) => `(n ? 2 : ${x})`],
      ['a = x', (x) => `(a = ${x})`],
      ['a += x', (x) => `(a += ${x})`],
      ['a >>>= x', (x) => `(a >>>= ${x})`],
      ['xs[x]', (x) => `xs[${x} & 1]`],
      ['xs[0] += x', (x) => `(xs[0] += ${x})`],
      ['xs[0] ^= x', (x) => `(xs[0] ^= ${x})`],
      ['x, 1', (x) => `(${x}, 1)`],
      ['1, x', (x) => `(1, ${x})`],
      ...['abs', 'floor', 'trunc', 'sqrt', 'clz32'].map(
        (f): [string, (x: string) => string] => [f, (x) => `Math.${f}(${x})`]
      ),
      ['min', (x) => `Math.min(${x}, 4)`],
      ['max', (x) => `Math.max(4, ${x})`],
    ]
    for (const [name, wrap] of wraps) {
      const body = `let a = 1; return ${deep(wrap)}`
      const { results } = compileKernels([
        {
          id: 'f',
          name: 'f',
          params: ['xs: Int32Array', 'n: i32'],
          returnType: 'f64',
          body,
        },
      ])
      // some are refused, with a name; none takes for ever, or makes what the engine won't have
      expect(results[0]!.error ?? '', name).not.toContain('compiler bug')
    }
  })

  it('refuses text that would become code', () => {
    const kernel = {
      id: 'f',
      name: 'f',
      params: [],
      returnType: 'f64',
      body: 'return 1.0',
    }
    expect(() => writeModule([kernel], { constants: { 'x=1;//': 1 } })).toThrow(
      /x=1;\/\//
    )
    const run = '(globalThis.X = 1)'
    for (const value of [run, { toString: () => run }, null, [1], true])
      expect(() =>
        writeModule([kernel], { constants: { A: value as any } })
      ).toThrow(/`A` is an exported constant, and has to be a number/)
    for (const body of [
      `return 1.0 } ${run}; {`,
      `return 1.0 }; function g() { return 2.0`,
    ])
      expect(() => writeModule([{ ...kernel, body }])).toThrow(
        /closes its function/
      )
    const text = writeModule([{ ...kernel, comment: '*/ globalThis.X = 1 /*' }])
    expect(text).not.toContain('*/ globalThis')
  })

  it('names the kernel when the engine refuses what was compiled', () => {
    const { validate } = WebAssembly
    const kernels = readKernels(
      'export function one(): f64 { return 1 }\n\nexport function two(): f64 { return 2 }'
    ).kernels
    try {
      WebAssembly.validate = () => false
      expect(() => writeModule(kernels, { from: 'a.kernels.ts' })).toThrow(
        /^a\.kernels\.ts:1: `one`: emitted invalid WebAssembly.*\na\.kernels\.ts:3: `two`: emitted/
      )
      // each of them alone is right, and together they aren't
      let calls = 0
      WebAssembly.validate = () => ![1, 4].includes(++calls)
      expect(() => writeModule(kernels, { from: 'a.kernels.ts' })).toThrow(
        /`one`: emitted invalid WebAssembly with no single kernel/
      )
    } finally {
      WebAssembly.validate = validate
    }
  })

  // The library this is for emits with tsc, file by file, and commits what was written.
  it('passes tsc at its strictest, and what tsc emits runs in Node', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-tsc-'))
    try {
      const VOID = `wasm function clear(xs: Float32Array, n: i32) {
  for (let i = 0; i < n; i++) { xs[i] = 0.0 }
}`
      writeFileSync(
        join(dir, 'arrays.ts'),
        writeModule(kernelsIn(corpus('linalg.kernels') + VOID))
      )
      writeFileSync(
        join(dir, 'numbers.ts'),
        writeModule(
          kernelsIn('wasm function twice(x: f64): f64 { return x * 2.0 }')
        )
      )
      writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
      writeFileSync(
        join(dir, 'use.ts'),
        `import { buffer, clear, dot, ready, space, type Space } from './arrays.js'
import { twice } from './numbers.js'
await ready
const a: Float32Array = buffer(Float32Array, 4)
a.set([1, 2, 3, 4])
const n: number = dot(a, new Float32Array([1, 1, 1, 1]), 4)
clear(a, 2)
const body: Space = space()
const kept: Float32Array = body.keep(new Float32Array([1, 2]))
clear(kept, 1)
body.changed(kept)
body.free()
console.log(n, twice(21), [...a].join(' '))
`
      )
      writeFileSync(
        join(dir, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: {
            strict: true,
            noUnusedLocals: true,
            noUnusedParameters: true,
            noImplicitReturns: true,
            exactOptionalPropertyTypes: true,
            noUncheckedIndexedAccess: true,
            verbatimModuleSyntax: true,
            isolatedModules: true,
            isolatedDeclarations: true,
            erasableSyntaxOnly: true,
            declaration: true,
            target: 'es2022',
            module: 'nodenext',
            lib: ['es2022', 'dom'],
            types: [],
            outDir: 'out',
          },
          files: ['use.ts'],
        })
      )
      const tsc = Bun.spawnSync(
        [join(import.meta.dir, '../node_modules/.bin/tsc'), '-p', '.'],
        { cwd: dir }
      )
      expect(tsc.stdout.toString()).toBe('')
      const node = Bun.spawnSync(['node', 'out/use.js'], { cwd: dir })
      expect(node.stderr.toString()).toBe('')
      expect(node.stdout.toString().trim()).toBe('10 42 0 0 3 4')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('a failure nobody waits for does not end a Node process', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-node-'))
    try {
      const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(
        writeModule(kernelsIn(DOUBLE))
      )
      writeFileSync(join(dir, 'k.mjs'), js)
      writeFileSync(
        join(dir, 'use.mjs'),
        `globalThis.WebAssembly = undefined
const { double } = await import('./k.mjs')
await new Promise((r) => setTimeout(r, 50))
try { double([1], 1) } catch (e) { console.log(e.message) }
`
      )
      const node = Bun.spawnSync(['node', 'use.mjs'], { cwd: dir })
      expect(node.stdout.toString()).toMatch(/^'double' can't run here/)
      expect(node.exitCode).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
