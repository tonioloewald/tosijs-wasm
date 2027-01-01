/**
 * The language of a kernel, against the JavaScript it is: every kernel here is run as both, on the same
 * arguments, and the results and the arrays must be the same to the last bit.
 */
import { describe, expect, it } from 'bun:test'
import { compileKernels } from './compiler'
import { readKernels } from './read'
import {
  asJavaScript,
  kernelsIn,
  load,
  loadFile,
  refusal,
} from './kernels.probe'

const F = (xs: number[]) => new Float64Array(xs)
const VALUES = [0, -0, 1, -2.5, 7, NaN, Infinity]

/** Runs a body as a kernel and as JavaScript, for each list of arguments. */
async function same(params: string, body: string, ...calls: any[][]) {
  const text = `wasm function f(${params}): f64 { ${body} }`
  const kernel = (await load(text)).f
  const js = asJavaScript(text)
  for (const args of calls) {
    const [mine, theirs] = [structuredClone(args), structuredClone(args)]
    const got = { result: kernel(...mine), args: mine }
    // a kernel gives 1 and 0 for true and false
    expect(got, `${body} (${args})`).toEqual({
      result: +(js(...theirs) as any),
      args: theirs,
    })
  }
}
const pairs = VALUES.flatMap((a) => VALUES.map((b) => [a, b]))
const singles = VALUES.map((a) => [a])

describe('choosing', () => {
  it('&& and || in a condition, and they stop early', async () => {
    await same(
      'a: f64, b: f64',
      `let k = 0
  if (a > 0 && b > 0) { k = 1 }
  if (a > 0 || b > 0) { k = k + 2 }
  if (!(a > 1) && (b < 1 || a == b)) { k = k + 4 }
  return k`,
      ...pairs
    )
    await same(
      'xs: Float64Array, n: f64',
      `let hits = 0
  if (n > 0 && (xs[0] = 5.0) > 0) { hits = 1 }
  if (n > 0 || (xs[1] = 5.0) > 0) { hits = hits + 1 }
  return hits`,
      [F([0, 0]), 1],
      [F([0, 0]), 0]
    )
  })

  it('`? :` between two cheap values has no branch, and means the same', async () => {
    const branches = (params: string, body: string) => {
      const text = `wasm function f(${params}): f64 { ${body} }`
      const { exports } = compileKernels(kernelsIn(text))
      return /^\s*if\b/m.test(exports[0]!.wat)
    }
    const P = 'a: f64, b: f64'
    for (const body of [
      'return a < b ? 1 : 0',
      'return a < b ? 0 : 1',
      'return a < b ? a : b',
      'return a ? a + 1 : b * 2',
      'return a > 0 ? (b > 0 ? 1 : 2) : 3.5',
      'let s = 0; s += a < b ? 2.5 : 0; return s',
      // new on each turn, so nothing waits for the turn before
      'let s = 0; for (let i = 0; i < 3; i++) { let x = a * i; x = x < 0 ? 0 : x > b ? b : x; s += x } return s',
      'let s = 0; for (let i = 0; i < 3; i++) { const x = a * i; s = s + (x < 1 ? 1 : x > 5 ? 5 : x) } return s',
      'let n = 0; n += a <= b ? 1 : 0; n += a ? 1 : 0; return n',
      'let v: f32 = a < b ? 2.5 : 1; return v',
      'return a < b ? -1 : -a',
      'const p = f32x4_splat(1); const q = f32x4_splat(2); const v = a < b ? p : q; return f32x4_extract_lane(v, 3)',
    ]) {
      expect(branches(P, body), body).toBe(false)
      if (!body.includes('f32')) await same(P, body, ...pairs)
    }
    // whole numbers that are not 0 or 1 are true as well
    for (const body of [
      'return n & 6 ? 1 : 0',
      'return n ? 1 : 0',
      'return n ? 0 : 1',
    ])
      await same('n: i32', body, [0], [1], [2], [4], [8], [-1])
    // a side that could fail, or do something, is worked out only if it is chosen
    await same(
      'xs: Float64Array, n: i32',
      'return n < 2 ? xs[n] : -1',
      [F([3, 4]), 1],
      [F([3, 4]), 1e9]
    )
    await same('n: i32', 'return n == 0 ? 0 : 7 % n', [0], [4])
    await same(
      P,
      'let k = 0; const r = a > b ? (k = 1) : 2; return r * 10 + k',
      ...pairs
    )
    // a test that changes what a side reads comes first
    await same(P, 'let x = a; return (x = b) > 0 ? x : x + 1', ...pairs)
    await same(P, 'let n = 1; return (n++ > 0 && a > 0) ? n : n + 10', ...pairs)
    await same(P, 'let x = 1; return ((x += a) > b ? x : b) + x', ...pairs)
  })

  it('`? :` branches where each turn would wait for the last, or do a lot for nothing (board #6199)', async () => {
    const branches = (params: string, body: string) => {
      const text = `wasm function f(${params}): f64 { ${body} }`
      const { wat } = compileKernels(kernelsIn(text)).exports[0]!
      return /^\s*if\b/m.test(wat) && !/^\s*select/m.test(wat)
    }
    const P = 'xs: Float64Array, n: i32'
    const turns = (body: string) =>
      `let s = 9; for (let i = 0; i < n; i++) { const x = xs[i]; ${body} } return s`
    const data = [F([4, 995, 3, -2, 0.5, 1e9, 7]), 7]
    for (const body of [
      's = s + x > 1000 ? s + x - 1000 : s + x',
      's = x < s ? x : s',
      // by way of other variables
      'const t = s + x; s = t > 1000 ? t - 1000 : t',
      'const t = s + x; const r = t > 1000 ? t - 1000 : t; s = r',
      'const low = x < s ? x : s; s = low * 0.5',
      // of an element, which may be the one of the last turn
      'xs[i] = xs[0] + x > 1000 ? 0 : x; s = xs[i]',
      // inside another expression
      's = 1 + (s > 5 ? x : 2)',
      's += s > 5 ? 1.5 : 2',
      // too much to do for nothing
      's += x > 1 ? x * x * x + x * 2 : x - 1',
    ]) {
      expect(branches(P, turns(body)), body).toBe(true)
      await same(P, turns(body), data)
    }
    // a long chain asks its first question first
    const chain = 'abcdefgh'
      .split('')
      .map((_, i) => `x < ${i} ? ${i}.5 : `)
      .join('')
    const { wat } = compileKernels(
      kernelsIn(`wasm function f(x: f64): f64 { return ${chain}99.5 }`)
    ).exports[0]!
    expect(wat).toMatch(
      /^\s*local\.get \$x\s+i32\.const 0\s+f64\.convert\.i32\.s\s+f64\.lt\s+if/m
    )
    await same('x: f64', `return ${chain}99.5`, ...singles)
  })

  it('cheap tests are combined without a branch, and mean the same', async () => {
    const whole = [0, 1, 2, 3].flatMap((a) => [0, 1, 2, 3].map((b) => [a, b]))
    // whole numbers that are not 0 or 1: 1 & 2 is 0, and `1 && 2` is true
    await same('a: i32, b: i32', 'return (a && b) ? 1 : 0', ...whole)
    await same(
      'a: i32, b: i32',
      `if (a && b) { return 1 }
  if (a > 1 && b) { return 2 }
  if (a && b > 1) { return 3 }
  if (a > 1 || (b > 1 && a < b)) { return 4 }
  return 5`,
      ...whole
    )
    // past the end of an array, the first test is what keeps the second from reading
    await same(
      'xs: Float64Array, i: i32, n: i32',
      'if (i < n && xs[i * 100000000] > 0) { return 1 }\n  return 0',
      [F([1]), 0, 1],
      [F([1]), 7, 1]
    )

    const ends = (test: string) => {
      const text = `wasm function f(a: f64, xs: Float64Array): f64 { if (${test}) { return 1 }
  return 0 }`
      const bytes = compileKernels(kernelsIn(text)).bytes
      // f64.lt then i32.or
      return bytes.some((b, i) => b === 0x63 && bytes[i + 1] === 0x72)
    }
    expect(ends('a > 3 || a < 1')).toBe(true)
    expect(ends('a > 3 || xs[0] < 1')).toBe(false)
  })

  it('and as a value: the last one looked at', async () => {
    await same('a: f64, b: f64', 'return a && b', ...pairs)
    await same('a: f64, b: f64', 'return a || b', ...pairs)
    await same('a: f64, b: i32', 'return (a || b) + 0.5', [0, 3], [2.5, 3])
  })

  it('? :, of any kinds of number, and only one side is worked out', async () => {
    await same('a: f64, b: f64', 'return a > b ? a : b', ...pairs)
    await same('a: f64', 'return a > 0 ? 1 : 0.5', ...singles)
    await same('a: f64', 'return a > 0 ? a > 1 ? 3 : 2 : 1', ...singles)
    await same(
      'xs: Float64Array, a: f64',
      'let i = 0\n let x = a > 0 ? xs[i++] : xs[i]\n return x * 10 + i',
      [F([1, 2]), 1],
      [F([1, 2]), 0]
    )
    // a whole number beside a float keeps all its digits
    await same(
      'xs: Float32Array, a: i32',
      'return a > 0 ? a : xs[0]',
      [new Float32Array(1), 16777217],
      [new Float32Array([0.5]), 0]
    )
  })

  it('a number as a condition, as JavaScript takes it', async () => {
    await same('a: f64', 'if (a) { return 1.0 } return 0.0', ...singles)
    await same('a: f64', 'return !a', ...singles)
    await same('a: f64', 'return !!a ? 2 : 3', ...singles)
    await same('a: i32', 'if (a) { return 1.0 } return 0.0', [0], [3], [-1])
    await same('n: f64', 'let c = 0\n while (n) { n--\n c++ }\n return c', [4])
  })
})

describe('loops', () => {
  it('while, and do while', async () => {
    await same(
      'n: f64',
      'let c = 0\n while (n > 1.0) { n = n / 2\n c++ }\n return c',
      [1000],
      [0]
    )
    await same(
      'n: f64',
      'let c = 0\n do { c++ } while (c < n)\n return c',
      [5],
      [0]
    )
  })

  it('break and continue, from inside ifs, in the loop they are in', async () => {
    for (const loop of [
      'for (let i = 0; i < n; i++) {',
      'let i = 0 - 1\n while (i < n - 1) { i++',
      'let i = 0 - 1\n do { i++',
    ])
      await same(
        'n: f64',
        `let s = 0.0
  ${loop}
    if (i == 2) { if (n > 0) { continue } }
    for (let j = 0; j < 10; j++) { if (j == 1) { continue }
      if (j > i) { break }
      s = s + 1 }
    if (i > 5) { if (s > 0) { break } }
    s = s + i * 100
  ${loop.includes('do') ? '} while (i < n - 1)' : '}'}
  return s`,
        [3],
        [20]
      )
  })

  it('one that only a return or a break ends', async () => {
    await same(
      'n: f64',
      'let i = 0\n while (true) { i++\n if (i * i > n) { return i } }',
      [50]
    )
    await same(
      'n: f64',
      'let i = 0\n for (;;) { i++\n if (i * i > n) { break } }\n return i',
      [50]
    )
  })
})

describe('storing', () => {
  it('+= and the like, into every kind of array', async () => {
    for (const op of ['+=', '-=', '*=', '/='])
      for (const xs of [
        F([8]),
        new Float32Array([3.3]),
        new Int32Array([8]),
        new Int16Array([9]),
        new Uint8Array([6]),
      ])
        for (const by of [2, 0.5, 1.1])
          await same(
            `xs: ${xs.constructor.name}, by: f64`,
            `xs[0] ${op} by\n return xs[0]`,
            [xs, by]
          )
  })

  it('+= and the like, into a variable', async () => {
    for (const op of ['+=', '-=', '*=', '/='])
      await same('x: f64, by: f64', `x ${op} by\n return x`, [8, 2], [8, 1.1])
  })

  it('where goes before what', async () => {
    await same(
      'xs: Float64Array',
      'let i = 0\n xs[i] = (i = 1)\n xs[i++] += i\n return i',
      [F([0, 10, 20])]
    )
  })

  it('keeps no value that nobody reads, and does the same (board #6164)', async () => {
    const wat = (params: string, body: string) =>
      compileKernels(kernelsIn(`wasm function f(${params}): f64 { ${body} }`))
        .exports[0]!.wat
    const P = 'xs: Float64Array, n: i32, a: f64'
    const call = () => [F([3, 4, 5, 6]), 3, 1.5]
    for (const body of [
      'xs[1] = a; return 0',
      'xs[n] = a; xs[0] += a; xs[n] *= 2; return a',
      'xs[n]++; --xs[0]; return 0',
      'let i = n; i++; --i; i += 2; i = i - 1; return i',
      'let s = 0; for (let i = 0; i < n; i++) s += xs[i]; return s',
      'let i = 0, j = n; for (i = 1, j = 2; i < n; i++, j--) xs[i] = j; return i * 10 + j',
      'let i = 0; while (i < n) { xs[i] = xs[i + 1]; i++ } return i',
      'let i = 0; do { xs[i] -= a; i += 1 } while (i < n); return i',
    ]) {
      expect(wat(P, body), body).not.toMatch(
        /drop|local\.tee \$L\d+\n\s*(end|br)/
      )
      await same(P, body, call())
    }
    // a value that is read is still there, also where only a part of it isn't
    for (const body of [
      'const old = xs[n]++; return old * 100 + xs[n]',
      'let i = n; const old = i++; const now = ++i; return old * 10 + now',
      'let i = 0, k = 0; k = (i++, i++, i); return k * 10 + i',
      'let i = 0; a > 1 && i++; a > 2 || (i += 10); a > 1 ? i++ : (i += 100); return i',
      'return (xs[0] = a) + (xs[1] += a) + xs[0] + xs[1]',
    ])
      await same(P, body, call(), [F([1, 2, 3, 4]), 2, 0.5])
  })

  it('an index that is written out is worked out when it is compiled', async () => {
    const text = `const LAST = 3
export function f(xs: Float64Array, bytes: Uint8Array): f64 {
  xs[LAST] = xs[0] + xs[2]
  bytes[LAST] = bytes[1]
  return xs[LAST] + bytes[LAST]
}`
    const { exports } = compileKernels(readKernels(text).kernels)
    expect(exports[0]!.wat).not.toMatch(/i32\.(mul|shl)/)
    const { f } = await loadFile(text)
    const xs = F([1, 2, 4, 0]),
      bytes = new Uint8Array([9, 7, 9, 9])
    expect(f(xs, bytes)).toBe(12)
    expect([...xs, ...bytes]).toEqual([1, 2, 4, 5, 9, 7, 9, 7])
  })

  it('an index too large for any memory is refused, not wrapped round to another element', async () => {
    for (const [type, at] of [
      ['Float64Array', 536870912],
      ['Float64Array', 268435456],
      ['Int16Array', 1073741824],
    ])
      expect(
        refusal(`wasm function f(xs: ${type}): f64 { return xs[${at}] }`)
      ).toMatch(
        new RegExp(
          `\`xs\\[${at}\\]\` is further than a kernel's memory reaches`
        )
      )
    // the last places that can be written: outside any memory there is here, so they throw
    const { f } = await load(
      'wasm function f(xs: Float64Array): f64 { return xs[268435455] }'
    )
    expect(() => f(F([1]))).toThrow()
  })

  it('a vector needs a value, and it says so', () => {
    for (const type of ['f32x4', 'f64x2'])
      expect(
        refusal(`wasm function f(): f64 { let v: ${type}; return 1.0 }`)
      ).toBe(
        `\`v\` is an ${type}, so it needs a value: start with ${type}_splat(0)`
      )
  })

  it('and gives the value stored', async () => {
    await same(
      'xs: Float32Array',
      'let x = 0.0\n let i = 0\n x = xs[0] = 1.1\n i = 3\n return x + (xs[1] += 2.2) + (i += 1)',
      [new Float32Array([0, 1])]
    )
  })

  it('i++ in an index, before and after', async () => {
    await same(
      'xs: Float64Array',
      'let i = 0\n let a = xs[i++]\n let b = xs[++i]\n return a * 100 + b * 10 + i--',
      [F([1, 2, 3])]
    )
  })

  it('f32 variables count', async () => {
    await same('x: f32', 'x++\n let y = x--\n return x * 10 + y', [2])
  })

  it('a variable with no value yet is not a number, on every turn', async () => {
    await same('n: f64', 'let x\n if (n > 0) { x = 1.0 }\n return x', [1], [0])
    await same(
      'n: f64',
      'let s = 0.0\n for (let i = 0; i < n; i++) { let x\n if (i == 0) { x = 5.0 }\n s = s + x }\n return s',
      [1],
      [2]
    )
  })
})

it('Math.min and max of one, three and four', async () => {
  for (const m of ['min', 'max'])
    for (const args of ['a', 'a, b, 1.0', '1.0, a, 2, b'])
      await same('a: f64, b: f64', `return Math.${m}(${args})`, ...pairs)
})

describe('results', () => {
  it('every way through may return', async () => {
    await same(
      'x: f64',
      'if (x > 0) { return 1.0 } else { return 2.0 }',
      [1],
      [0]
    )
  })

  it('i32 and f32, to JavaScript and to other kernels', async () => {
    const m =
      await load(`wasm function whole(x: f64): i32 { return Math.trunc(x) }
wasm function single(x: f64): f32 { return x }
wasm function uses(x: f64): f64 { return (whole(x) % 4) + single(0.1) }
wasm function picks(xs: Float64Array, x: f64): f64 { return xs[whole(x)] }`)
    expect(m.whole(7.9)).toBe(7)
    expect(m.single(0.1)).toBe(Math.fround(0.1))
    expect(m.uses(7.9)).toBe(Math.fround(3 + Math.fround(0.1))) // an i32 and an f32 add as singles
    expect(m.picks(F([1, 2, 3]), 2)).toBe(3)
  })

  const f = (type: string, body: string) =>
    refusal(`wasm function f(x: f64)${type} { ${body} }`)
  it('what a kernel says it returns, it has to', () => {
    expect(f(': f64', 'if (x > 0) { return 1.0 }')).toMatch(
      /can end without returning/
    )
    expect(f(': f64', 'for (;;) { if (x > 0) { break } }')).toMatch(
      /can end without returning/
    )
    expect(f(': f64', 'let y = x')).toMatch(/can end without returning/)
    expect(f(': f64', 'while (x > 0) { return 1.0 }')).toMatch(
      /can end without returning/
    )
    expect(f(': f64', 'if (x > 0) { return }\n return x')).toMatch(
      /`return` without a value/
    )
    expect(f('', 'return x')).toMatch(/returns a value.*say its type/)
    expect(f(': I32', 'return x')).toMatch(/returns `I32`.*i32, f32, f64/)
  })
})

describe('refused by name', () => {
  const g = (body: string) =>
    refusal(
      `wasm function f(a: f64, xs: Float32Array): f64 { let v = f32x4_splat(a)\n let w = f64x2_splat(a)\n let k = 0\n ${body}\n return 0.0 }`
    )
  for (const [body, why] of [
    ['v = v + v', /`\+` works on one number.*f32x4_add/],
    ['w = w * a', /`\*` works on one number.*f64x2_mul/],
    [
      'if (f32x4_lt(v, v)) { k = 1 }',
      /mask is not a condition.*f32x4_any_true/,
    ],
    ['v = f32x4_lt(v, v)', /`v` holds.*f32x4.*mask/],
    ['v = w', /`v` holds/],
    ['v = a', /`v` holds/],
    ['v = f32x4_add(v, w)', /f32x4_add.*f64x2/],
    ['v = f32x4_add(v)', /f32x4_add takes 2/],
    ['v = f32x4_add(v, a)', /f32x4_add.*f64/],
    ['v = f32x4_select(v, v, v)', /f32x4_select.*mask/],
    ['v = f32x4_select(f64x2_lt(w, w), v, v)', /f32x4_select.*mask/],
    ['let q = k ? v : a', /\? :/],
    ['let q = f32x4_extract_lane(v, k)', /lane.*0 to 3/],
    ['let q = f64x2_extract_lane(w, 2)', /lane.*0 to 1/],
    ['w = f64x2_load(xs, 0)', /f64x2_load takes a Float64Array/],
    ['k = ~a', /`~` needs integer/],
    ['k **= 2', /\*\*=/],
    ['k %= a', /`%` needs integer/],
    ['a ^= 1', /`\^` needs integer/],
    [
      'let q = xs.length',
      /`xs\.length` isn't known in a kernel.*xs: Float32Array, n: i32/,
    ],
    ['let q = xs.size', /`xs\.size`.*`xs\[i\]`/],
    ['let q = Math.sqrt(a, a)', /Math\.sqrt takes 1/],
    ['let q = Math.min()', /Math\.min takes/],
    ['let q = Math.clz32(a)', /Math\.clz32.*needs an integer.*Math\.trunc/],
    ['let q = Math.clz32(v)', /Math\.clz32.*f32x4/],
    ['let q = Math.clz32()', /Math\.clz32 takes 1/],
    ['k = f32x4_bitmask(v)', /f32x4_bitmask takes an f32x4 mask/],
    ['k = f32x4_bitmask(f64x2_lt(w, w))', /f32x4_bitmask takes an f32x4 mask/],
    ['out: for (;;) { break out }', /label/i],
    ['v = f32x4_dot(v, v)', /f32x4_dot/],
  ] as const)
    it(body, () => expect(g(body)).toMatch(why))
})

describe('two at a time', () => {
  it('f64x2 does what JavaScript does, to the last bit', async () => {
    const one = ['neg', 'abs', 'sqrt', 'floor', 'ceil', 'trunc']
    const two = ['add', 'sub', 'mul', 'div', 'min', 'max']
    const compare = ['eq', 'ne', 'lt', 'le', 'gt', 'ge']
    const lines = [
      ...one.map((o) => `f64x2_${o}(x)`),
      ...two.map((o) => `f64x2_${o}(x, y)`),
      ...compare.map((o) => `f64x2_select(f64x2_${o}(x, y), x, y)`),
      'f64x2_replace_lane(f64x2_splat(f64x2_extract_lane(x, 1)), 1, f64x2_extract_lane(y, 0))',
    ]
    const m =
      await load(`wasm function f(a: Float64Array, b: Float64Array, to: Float64Array, any: Int32Array) {
  let x = f64x2_load(a, 0)
  let y = f64x2_load(b, 0)
  ${lines.map((l, i) => `f64x2_store(to, ${i * 16}, ${l})`).join('\n  ')}
  any[0] = f64x2_any_true(f64x2_lt(x, y))
}`)
    const js: ((x: number, y: number) => number)[] = [
      (x) => -x,
      Math.abs,
      Math.sqrt,
      Math.floor,
      Math.ceil,
      Math.trunc,
      (x, y) => x + y,
      (x, y) => x - y,
      (x, y) => x * y,
      (x, y) => x / y,
      Math.min,
      Math.max,
      (x, y) => (x === y ? x : y),
      (x, y) => (x !== y ? x : y),
      (x, y) => (x < y ? x : y),
      (x, y) => (x <= y ? x : y),
      (x, y) => (x > y ? x : y),
      (x, y) => (x >= y ? x : y),
    ]
    for (const [a, b] of pairs) {
      const [to, any] = [new Float64Array(lines.length * 2), new Int32Array(1)]
      m.f(F([a, 1 / 3]), F([b, 0.3]), to, any)
      const want = js.flatMap((f) => [f(a, b), f(1 / 3, 0.3)])
      expect([...to], `${a}, ${b}`).toEqual([...want, 1 / 3, b])
      expect(any[0]).toBe(+(a < b || 1 / 3 < 0.3))
    }
  })

  it('a mask as a number has a bit for each lane, the first the lowest', async () => {
    const m =
      await load(`wasm function four(a: Float32Array, x: f32): i32 { return f32x4_bitmask(f32x4_lt(f32x4_load(a, 0), f32x4_splat(x))) }
wasm function two(a: Float64Array, x: f64): i32 { return f64x2_bitmask(f64x2_lt(f64x2_load(a, 0), f64x2_splat(x))) }
wasm function hits(a: Float32Array, n: i32, x: f32, to: Int32Array): i32 {
  let count = 0
  for (let i = 0; i < n; i += 4) {
    let bits = f32x4_bitmask(f32x4_lt(f32x4_load(a, i * 4), f32x4_splat(x)))
    while (bits) {
      to[count++] = i + 31 - Math.clz32(bits & -bits)
      bits &= bits - 1
    }
  }
  return count
}`)
    const want = (a: ArrayLike<number>, x: number) =>
      Array.from(a).reduce((sum, v, i) => sum + (v < x ? 2 ** i : 0), 0)
    for (let bits = 0; bits < 16; bits++) {
      const a = Float32Array.from([1, 2, 4, 8], (b) => (bits & b ? -1 : NaN))
      expect(m.four(a, 0)).toBe(bits)
      expect(want(a, 0)).toBe(bits)
      const b = F([bits & 1 ? -1 : 0, bits & 2 ? -Infinity : 3])
      expect(m.two(b, 0)).toBe(want(b, 0))
    }
    const a = Float32Array.from({ length: 64 }, (_, i) => (i * 37) % 64)
    const to = new Int32Array(64)
    const js = [...a.keys()].filter((i) => a[i]! < 23)
    expect(m.hits(a, 64, 23, to)).toBe(js.length)
    expect([...to].slice(0, js.length)).toEqual(js)
  })

  it('Math.clz32 is JavaScript\u2019s, and what it gives doesn\u2019t wrap when it is given an f64', async () => {
    const m =
      await load(`wasm function whole(n: i32): f64 { return Math.clz32(n) }
wasm function double(x: f64): f64 { return Math.clz32(Math.floor(x)) * 1000000000 }
wasm function unsigned(n: i32): f64 { return Math.clz32(n >>> 0) }
wasm function kept(n: i32): i32 { let k = Math.clz32(n); return k << 1 }`)
    for (const n of [0, 1, 2, 3, 255, 65536, 2 ** 31 - 1, -1, -(2 ** 31)]) {
      expect(m.whole(n)).toBe(Math.clz32(n))
      expect(m.double(n + 0.5)).toBe(Math.clz32(Math.floor(n + 0.5)) * 1e9)
      expect(m.unsigned(n)).toBe(Math.clz32(n >>> 0))
      expect(m.kept(n)).toBe(Math.clz32(n) << 1)
    }
    expect(() => m.double(2 ** 31)).toThrow()
  })

  it('nearest is the nearest whole number, and the even one of two as near', async () => {
    const m = await load(`
wasm function f(a: Float32Array, b: Float64Array) {
  f32x4_store(a, 0, f32x4_nearest(f32x4_load(a, 0)))
  f32x4_store(a, 16, f32x4_nearest(f32x4_load(a, 16)))
  f64x2_store(b, 0, f64x2_nearest(f64x2_load(b, 0)))
  f64x2_store(b, 16, f64x2_nearest(f64x2_load(b, 16)))
}`)
    const a = new Float32Array([0.5, 1.5, 2.5, -2.5, 2.51, -0.2, NaN, Infinity])
    const b = new Float64Array([2.5, 3.5, -1.4, 2 ** 52 + 1])
    m.f(a, b)
    expect([...a]).toEqual([0, 2, 2, -2, 3, -0, NaN, Infinity])
    expect([...b]).toEqual([2, 4, -1, 2 ** 52 + 1])
  })

  it('the new f32x4 operations too, and a choice between vectors', async () => {
    const m =
      await load(`wasm function f(a: Float32Array, to: Float32Array, k: i32): f64 {
  let x = f32x4_load(a, 0)
  f32x4_store(to, 0, k > 0 ? f32x4_floor(x) : f32x4_ceil(x))
  f32x4_store(to, 16, f32x4_abs(f32x4_trunc(x)))
  return f32x4_any_true(f32x4_gt(x, f32x4_splat(3.0))) && k
}`)
    const a = new Float32Array([-1.5, 1.5, 2.5, 3.5])
    const to = new Float32Array(8)
    expect(m.f(a, to, 1)).toBe(1)
    expect([...to]).toEqual([-2, 1, 2, 3, 1, 1, 2, 3])
    expect(m.f(new Float32Array(4), to, 1)).toBe(0)
    m.f(a, to, 0)
    expect([...to].slice(0, 4)).toEqual([-1, 2, 3, 4])
  })
})

it('generated kernels agree with JavaScript, arrays and all', async () => {
  let seed = 11
  const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const of = <T>(...xs: T[]) => xs[pick(xs.length)]
  const at = () => of('xs[i]', 'xs[n - 1 - i]', 'xs[0]')
  const value = (d: number): string =>
    d === 0
      ? of('a', 's', 'i', '0.5', '3', at())
      : of(
          () => `(${value(d - 1)} ${of('+', '-', '*', '/')} ${value(d - 1)})`,
          () => `(${test(d - 1)} ? ${value(d - 1)} : ${value(d - 1)})`,
          () => `(${value(d - 1)} ${of('&&', '||')} ${value(d - 1)})`,
          () => `Math.${of('min', 'max')}(${value(d - 1)}, ${value(d - 1)}, 2)`,
          () => `Math.${of('abs', 'floor')}(${value(d - 1)})`
        )()
  const test = (d: number): string =>
    of(
      () => `${value(d)} ${of('<', '>', '<=', '>=', '==', '!=')} ${value(d)}`,
      () => `!(${value(d)})`,
      () => `(${test(0)} ${of('&&', '||')} ${value(d)} > 1)`
    )()
  const line = (d: number): string =>
    of(
      () => `s = ${value(2)}`,
      () => `s ${of('+=', '-=', '*=', '/=')} ${value(1)}`,
      () => `${at()} = ${value(2)}`,
      () => `${at()} ${of('+=', '-=', '*=', '/=')} ${value(1)}`,
      () =>
        d === 0
          ? 's += 1'
          : `if (${test(1)}) { ${line(d - 1)}\n ${of(
              '',
              '',
              'continue',
              'break'
            )} }`
    )()
  const texts = Array.from(
    { length: 300 },
    (
      _,
      k
    ) => `wasm function k${k}(xs: Float64Array, a: f64, n: i32): f64 { let s = 0.0
  for (let i = 0; i < n; i++) { ${line(1)}\n ${line(1)}\n ${line(0)} }
  return s }`
  )
  const m = await load(texts.join('\n'))
  const wrong: string[] = []
  texts.forEach((text, k) => {
    for (const a of VALUES) {
      const [mine, theirs] = [F([1.5, -2, 0, 4]), F([1.5, -2, 0, 4])]
      const got = m[`k${k}`](mine, a, 4)
      const want = asJavaScript(text)(theirs, a, 4)
      if (
        !Object.is(got, want) ||
        mine.some((x, i) => !Object.is(x, theirs[i]))
      )
        wrong.push(`${text} (${a}): ${got}, not ${want}`)
    }
  })
  expect(wrong.slice(0, 3)).toEqual([])
  expect(kernelsIn(texts.join('\n'))).toHaveLength(300)
})

describe('a variable holds what is put in it (board #6049)', () => {
  const xs = F([0.5, 2.7, -1.25, 4])

  it('a sum that starts at 0 keeps its fractions', async () => {
    await same(
      'a: f64',
      'let s = 0\n  s = s + a\n  s += a\n  return s',
      ...singles
    )
    await same(
      'xs: Float64Array, n: i32',
      'let s = 0\n  for (let i = 0; i < n; i++) { s += xs[i] }\n  return s',
      [xs, 4]
    )
    await same(
      'xs: Float32Array, n: i32',
      'let s = 0\n  for (let i = 0; i < n; i++) { s += xs[i] }\n  return s',
      [new Float32Array([0.1, 0.2, 0.3]), 3]
    )
    await same('a: f64', 'let i = 0\n  i += 0.5\n  i++\n  return i', [0])
    await same('n: i32', 'let h = n\n  h /= 2\n  return h', [7], [8])
    await same('a: f64', 'let n = 0\n  n = 3000000000\n  return n + a', [1])
  })

  it('also when the fraction comes round by another variable, or a loop', async () => {
    await same(
      'a: f64, n: i32',
      `let first = 0
  let second = 0
  let third = 1
  for (let i = 0; i < n; i++) {
    first = second
    second = third
    third = third * a
  }
  return first + second * 10 + third * 100`,
      [0.5, 1],
      [0.5, 5]
    )
    await same('a: f64', 'let x = 1\n  let y = (x = a) + 1\n  return x + y', [
      0.5,
    ])
    await same(
      'a: f64',
      'let x = 1\n  x = a > 0 ? a : 2\n  return x',
      [0.5],
      [-1]
    )
    // two variables of one name are two variables
    await same(
      'a: f64',
      `let t = 0
  { let i = 0
    i = a
    t = t + i }
  for (let i = 0; i < 3; i++) { t = t + (i | 0) }
  return t`,
      [0.5]
    )
  })

  it('a counter stays an i32, with what is whole by the way it is made', async () => {
    await same(
      'xs: Float64Array, a: f64, n: i32',
      `let i = 0
  i = Math.floor(a)
  let j = Math.trunc(a) + 1
  let k = 0
  k = Math.min(n - 1, Math.max(0, Math.ceil(a) * 2 - 1))
  return xs[i & 3] + xs[j] * 10 + xs[k & 1] * 100 + xs[Math.floor(a)] * 1000`,
      [xs, 1.9, 4],
      [xs, 0.2, 4]
    )
  })

  it('a type can be said', async () => {
    const { f } = await load(`wasm function f(a: f64): f64 {
  let s: f64 = 0, n: i32 = Math.trunc(a)
  const one: f32 = 0.1
  let late: number
  late = a > 1 ? 1 : 2 // a, late: i32 = 5
  for (let i: i32 = 0; i < (n | 0); i++) { s += 0.5 }
  return s * 1000 + one + late * 100 }`)
    expect(f(3.9)).toBe(1500 + Math.fround(0.1) + 100)
  })

  it('an i32 said out loud refuses a fraction, and says what to write', () => {
    const why = (params: string, body: string, type = 'f64') =>
      refusal(`wasm function f(${params}): ${type} { ${body} }`)
    const write = /whole number.*Math\.trunc\(a\)/
    expect(why('a: f64', 'let n: i32 = a\n  return n')).toMatch(write)
    expect(why('a: f64', 'let n: i32 = 0\n  n = a\n  return n')).toMatch(write)
    expect(why('a: f64, n: i32', 'n = a\n  return n')).toMatch(write)
    expect(why('a: f64', 'return a', 'i32')).toMatch(write)
    expect(why('a: f64, xs: Float64Array', 'return xs[a]')).toMatch(write)
    expect(why('xs: Float64Array', 'let i\n  return xs[i]')).toMatch(
      /`i` may have a fraction/
    )
    expect(
      why('a: f64, xs: Float64Array', 'return xs[Math.max(0, a)]')
    ).toMatch(/`Math\.max\(0, a\)` may have a fraction/)
    expect(why('n: i32, xs: Float64Array', 'return xs[n / 2]')).toMatch(
      /Math\.trunc\(n \/ 2\)/
    )
    expect(why('n: i32', 'n += 0.5\n  return n')).toMatch(
      /`n`.*whole number.*Math\.trunc/
    )
    expect(why('a: f64', 'let n: I32 = 0\n  return n')).toMatch(/`I32`/)
    expect(why('a: f64', 'let n: i32\n  return n')).toMatch(/`n`/)
    expect(
      refusal(`wasm function g(n: i32): f64 { return n }
wasm function f(a: f64): f64 { return g(a) }`)
    ).toMatch(write)
  })

  it('and an i32 argument from JavaScript has to be one', async () => {
    const { f } = await load('wasm function f(n: i32): f64 { return n }')
    expect([f(7), f(-2147483648), f(-0)]).toEqual([7, -2147483648, 0])
    for (const wrong of [2.7, 3e9, NaN, undefined])
      expect(() => f(wrong)).toThrow(/'f' takes a whole number.*'n'/)
  })
})

describe('found by the first review (board #6100)', () => {
  const refusedAs = (body: string) =>
    refusal(`wasm function f(a: f64, n: i32): f64 { ${body} }`)

  it('`var` is refused: its scope is not `let`’s', () => {
    for (const body of [
      'var x = 0\n  if (a > 0) { var x = 5 }\n  return x',
      'for (var i = 0; i < n; i++) {}\n  return 1.0',
      'var a = 2\n  return a',
    ])
      expect(refusedAs(body)).toMatch(/`var`.*write `let`/)
  })

  it('a `const` can’t be changed, wherever it is', async () => {
    for (const change of [
      'x = 2',
      'x += 1',
      'x++',
      '--x',
      'if (a > 0) { x = 2 }',
    ])
      expect(refusedAs(`const x = 1\n  ${change}\n  return x`)).toMatch(
        /`x` is a `const`, so it can't be changed/
      )
    await same(
      'a: f64',
      'const x = a\n  { let x = 1\n x = 2 }\n  return x',
      ...singles
    )
  })

  // Every way a variable can start, with every kind of value put in it later, every way.
  const starts = { i32: 'n', f32: 'xs[0]', f64: 'a' }
  const later = { i32: 'm', f32: 'xs[1]', f64: 'b' }
  type Kind = keyof typeof starts
  for (const start of Object.keys(starts) as Kind[])
    for (const next of Object.keys(later) as Kind[])
      it(`a variable that starts as an ${start} holds an ${next}`, async () => {
        const [m, n, a, b] = [16777217, 3, 0.1, 0.7]
        const xs = new Float32Array([0.3, 0.9])
        const values = { i32: [n, m], f32: [xs[0], xs[1]], f64: [a, b] }
        const [x, y] = [values[start][0], values[next][1]]
        // singles alone, or with an i32, are worked out in singles
        const singles = start === 'f32' && next !== 'f64'
        const round = singles ? Math.fround : (z: number) => z
        for (const [change, want] of [
          [`x = ${later[next]}`, y],
          [`if (a > 0) { x = ${later[next]} }`, y],
          [`x = x + ${later[next]}`, round(round(x) + round(y))],
          [`x += ${later[next]}`, round(round(x) + round(y))],
          [`x -= ${later[next]}`, round(round(x) - round(y))],
          [`x *= ${later[next]}`, round(round(x) * round(y))],
          [`x /= ${later[next]}`, round(round(x) / round(y))],
        ] as const) {
          const { f } = await load(
            `wasm function f(a: f64, b: f64, n: i32, m: i32, xs: Float32Array): f64 { let x = ${starts[start]}
  ${change}
  return x }`
          )
          expect(f(a, b, n, m, xs), change).toBe(want)
        }
      })

  it('singles stay singles when what is put in them fits, or it is said', async () => {
    const inSingles = async (body: string) => {
      const { f } = await load(
        `wasm function f(xs: Float32Array): f64 { ${body} }`
      )
      return f(new Float32Array([0.1, 0.2]))
    }
    const sum = Math.fround(Math.fround(0.1) + Math.fround(0.2))
    expect(sum).not.toBe(Math.fround(0.1) + Math.fround(0.2))
    for (const zero of ['0', '0.0', '-0.5'])
      expect(
        await inSingles(
          `let x = xs[0]\n  if (x > 9) { x = ${zero} }\n  x += xs[1]\n  return x`
        ),
        zero
      ).toBe(sum)
    expect(await inSingles('let x: f32 = 0.0\n  x = 0.1\n  return x')).toBe(
      Math.fround(0.1)
    )
  })

  it('a variable can’t be used before its own `let`', async () => {
    for (const body of [
      '{ let y = a\n let a = 2\n return y + a }',
      '{ a = 1\n let a = 2 }\n  return a',
      '{ a++\n const a = 2 }\n  return a',
      '{ let a = a\n return a }',
      'for (let n = n; n < 3; n++) {}\n  return a',
      '{ { x = 1.0 }\n let x = 2 }\n  return a',
    ])
      expect(refusedAs(body)).toMatch(/`\w` is used before its own `let`/)
    await same(
      'a: f64',
      '{ let y = a\n { let a = y + 1\n y = a }\n return y + a }',
      ...singles
    )
  })

  it('nor does it mean the constant of the file until then', async () => {
    const file = (body: string) =>
      loadFile(`const X = 5\nexport function f(): f64 { ${body} }`)
    for (const body of [
      'let y = X\n let X = 2\n return y + X',
      '{ let y = X\n let X = 2\n return y + X }',
    ])
      await expect(file(body)).rejects.toThrow(/`X` is used before its own/)
    const { f } = await file('let y = X\n { let X = 2\n y += X }\n return y')
    expect(f()).toBe(7)
  })

  it('a written -0 is -0', async () => {
    await same('a: f64', 'return 1 / -0', [1])
    await same('a: f64', 'let x = -0\n  return a / x', [1])
    await same('a: f64', 'return -0', [1])
    await same('xs: Float64Array', 'return xs[-0]', [F([3])])
  })

  it('a single is compared with a whole number as JavaScript does', async () => {
    const xs = new Float32Array([16777216])
    for (const op of ['<', '>', '<=', '>=', '==', '!='])
      for (const [l, r] of [
        ['xs[0]', 'n'],
        ['n', 'xs[0]'],
        ['xs[0]', '16777217'],
      ])
        await same(
          'xs: Float32Array, n: i32',
          `if (${l} ${op} ${r}) { return 1.0 }\n  return 0.0`,
          [xs, 16777217],
          [xs, 16777216],
          [xs, 5]
        )
  })

  it('a number means the same however it is written', async () => {
    await same('n: i32', 'return n * 1E3 + n * 1e3', [2000000000])
    const { f } = await load('wasm function f(n: i32): i32 { return n & 0xfe }')
    expect(f(0x1ff)).toBe(0xfe)
  })

  it('a name every object has is no name here', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'valueOf']) {
      expect(refusedAs(`return Math.${name}(a)`)).toMatch(/there is no `Math\./)
      expect(refusedAs(`return ${name}(a)`)).toMatch(/there is no kernel `/)
      expect(refusedAs(`let x: ${name} = 1\n  return x`)).toMatch(
        /a variable is an i32, f32 or f64/
      )
      for (const text of [`(x: ${name}): f64`, `(x: f64): ${name}`])
        expect(refusal(`wasm function f${text} { return 1.0 }`), text).toMatch(
          new RegExp(name)
        )
    }
  })
})

/** docs/kernels.md, "An index is not checked", says exactly this. */
it('an index outside its array reads or changes another array', async () => {
  const m =
    await load(`wasm function at(xs: Float64Array, i: i32): f64 { return xs[i] }
wasm function put(xs: Float64Array, i: i32, x: f64) { xs[i] = x }`)
  const a = m.buffer(Float64Array, 2)
  const b = m.buffer(Float64Array, 2)
  b.fill(7)
  expect(m.at(a, 2)).toBe(7)
  m.put(a, 2, 42)
  expect(b[0]).toBe(42)
  expect(() => m.at(a, 100_000_000)).toThrow(WebAssembly.RuntimeError)
})

const I32 = (xs: number[]) => Int32Array.from(xs)
const F32 = (xs: number[]) => Float32Array.from(xs)

describe('found by the review of the whole compiler (board #6100)', () => {
  const I = [0, 1, -1, -5, 2147483647, -2147483648, 123456789].map((n) => [n])

  it('`>>>` is never negative, however it is used', async () => {
    for (const body of [
      'return n >>> 0',
      'return n >>> 32',
      'return n >>> k',
      'return n >>> 7',
      'return (n >>> 0) / 4294967296',
      'let h = n >>> 0\n  return h + 1',
      'let h = 0\n  h = n >>> 0\n  return h',
      'let h = 1.5\n  h += n >>> 0\n  return h',
      'if ((n >>> 0) > 5) { return 1.0 }\n  return 0.0',
      'return Math.max(n >>> 0, 3)',
      'return a > 0 ? n >>> 0 : 1',
      'xs[0] = n >>> 0\n  return xs[0]',
      'return -(n >>> 0) + 0.0',
      'return (n ^ (n >>> 15)) + 0.0',
      'return ((n >>> 0) | (n >>> k)) + 0.0',
      'return ((n >>> 0) >> 3) + 0.0',
      'return (n >>> 0) >>> 0',
      'return ~(n >>> 0) + 0.0',
    ])
      await same(
        'n: i32, k: i32, a: f64, xs: Float64Array',
        body,
        ...I.flatMap(([n]) => [0, 1, 31, 32].map((k) => [n, k, 1, F([0])]))
      )
    // a small shift always fits an i32, so it stays one; what doesn't fit throws
    const { f, g } = await load(`wasm function f(n: i32): i32 { return n >>> 1 }
wasm function g(n: i32): i32 { let h: i32 = n >>> 0
  return h }`)
    expect(f(-1)).toBe(2147483647)
    expect(g(7)).toBe(7)
    expect(() => g(-1)).toThrow(WebAssembly.RuntimeError)
  })

  it('a constant shifted is the same in the file and in a kernel', async () => {
    const m = await loadFile(`const A = -1 >>> 0
export function f(n: i32): f64 { return A - (n >>> 0) }`)
    expect(m.f(-1)).toBe(0)
  })

  it('a select works out its mask first', async () => {
    const m = await load(`wasm function put(xs: Float32Array): f32 { xs[0] = 9
  return 1.0 }
wasm function f(xs: Float32Array): f64 {
  let r = f32x4_select(f32x4_eq(f32x4_load(xs, 0), f32x4_splat(0)), f32x4_splat(put(xs)), f32x4_splat(2))
  return f32x4_extract_lane(r, 0) }
wasm function g(x: f64): f64 {
  let r = f64x2_select(f64x2_eq(f64x2_splat(x), f64x2_splat(0)), f64x2_splat(1), f64x2_splat(x = 5))
  return f64x2_extract_lane(r, 0) * 10 + x }`)
    expect(m.f(new Float32Array(4))).toBe(1)
    expect(m.g(0)).toBe(15)
  })

  it('what a kernel that returns nothing gives can’t be used', async () => {
    const text = (
      body: string
    ) => `wasm function v(xs: Float32Array) { xs[0] += 1 }
wasm function f(xs: Float32Array): f64 { ${body} }`
    for (const body of [
      'let a = v(xs)\n  return a',
      'return v(xs)',
      'return 1 + v(xs)',
      'if (v(xs)) { return 1.0 }\n  return 0.0',
      'return (1, v(xs))',
      'return f32x4_store(xs, 0, f32x4_splat(1))',
    ])
      expect(refusal(text(body))).toMatch(/gives nothing/)
    const { f } = await load(
      text(`v(xs)
  xs[0] > 0 ? v(xs) : v(xs)
  xs[0] > 0 && v(xs)
  v(xs), v(xs)
  for (v(xs); xs[0] < 8; v(xs)) {}
  return (v(xs), xs[0])`)
    )
    expect(f(new Float32Array(4))).toBe(9)
  })

  it('no variable of the compiler’s own has a name a kernel can use', async () => {
    const text = (name: string) =>
      `wasm function f(x: f64, ${name}: f64, xs: Float64Array): f64 {
  if (x > 0) { let y = x && 7.5
  xs[0] += 1
  return ${name} + y }
  return 0.0 }`
    for (const kind of ['kept', 'at', 'stored'])
      for (let i = 0; i < 8; i++) {
        const { f } = await load(text(`__${kind}_${i}`))
        expect(f(1, 100, F([1]))).toBe(107.5)
      }
  })

  it('`Math[floor]` is not `Math.floor`', () => {
    expect(
      refusal('wasm function f(floor: f64): f64 { return Math[floor](2.5) }')
    ).toMatch(/call/)
  })
})

describe('what agents copied from JavaScript (board #6116, #6117)', () => {
  const N = [0, 1, -1, 7, -13, 2147483647, -2147483648]
  const pairs = N.flatMap((n) => N.map((k) => [n, k]))

  it('`%` and the bitwise operators take any number that can only be whole', async () => {
    for (const body of [
      'const t = Math.min(4, n)\n  return t % 3 + 0.0',
      'return Math.max(n, k) % 3 + 0.0',
      'return (Math.min(n, k) ^ Math.max(n, 5)) + 0.0',
      'return (Math.max(n, 0) >>> 3) + 0.0',
      'return (Math.min(k, 9) << 2) + 0.0',
      'return ~Math.min(n, 3) + 0.0',
    ])
      await same('n: i32, k: i32', body, ...pairs)
    await same(
      'x: f64',
      'return (Math.floor(x) % 7) + (Math.trunc(x) & 255)',
      [0.5],
      [-7.5],
      [1e9 + 0.5],
      [-14]
    )
  })

  it('gives an f64 when it is given one, so what comes after doesn\u2019t wrap', async () => {
    const xs = [[50000000.5], [65535.2], [-14], [-7.5], [2 ** 31 - 1], [0.5]]
    for (const op of ['%', '&', '|', '^', '<<', '>>', '>>>']) {
      const right = op === '%' ? '86400000' : op.length > 1 ? '3' : '65535'
      for (const body of [
        `return (Math.floor(x) ${op} ${right}) * 100000`,
        `const t = Math.floor(x) ${op} ${right}\n  return t * 100000`,
        `let t = Math.floor(x)\n  t ${op}= ${right}\n  return t * 100000`,
        `return (1000000007 ${op} (Math.floor(x) * 0 + 7)) * 100000`,
        `return ((Math.floor(x) ${op} ${right}) | 0) * 100000`,
      ])
        await same('x: f64', body, ...xs)
      await same(
        'ks: Int32Array, x: f64',
        `return (ks[0] ${op}= Math.floor(x) * 0 + 7) * 100000`,
        [I32([1000000007]), 1.5],
        [I32([14]), 1.5]
      )
    }
    await same('x: f64', 'return ~Math.floor(x) * 100000', ...xs)
    await same(
      'x: f64',
      'return ((Math.floor(x) >>> 1) & 65535) * 100000',
      ...xs
    )
    // a remainder has the sign of what was divided, also when it is 0
    await same('x: f64', 'return Math.floor(x) % 7', [-14], [14], [-0], [-15.5])
    await same(
      'ks: Int32Array, x: f64',
      'return ks[0] %= Math.floor(x)',
      [I32([-14]), 7.5],
      [I32([14]), 7.5]
    )
    // and it is still whole: an index, or what another of them takes
    await same(
      'ks: Int32Array, x: f64',
      'let n = 0\n  n = (ks[1] = Math.floor(x) % 4) ^ (ks[0] %= Math.floor(x))\n  return n',
      [I32([9, 0]), 6.5]
    )
    await same(
      'xs: Float64Array, x: f64',
      'const at = Math.floor(x) % 4\n  return xs[at] + xs[(at ^ 1) & 3]',
      [new Float64Array([1, 20, 300, 4000]), 6.5]
    )
  })

  it('keeps two values of its own at once', async () => {
    // each `%` keeps the sign of what it divides, while the one inside it is worked out
    await same(
      'x: f64, y: f64',
      'return Math.floor(x) % (Math.floor(y) % 7) + 0.5',
      [-12.5, 5],
      [12.5, -5],
      [-10, 5],
      [10, -5]
    )
    await same(
      'x: f64, y: f64',
      'return 1 / (Math.floor(x) % (Math.floor(y) % 7))',
      [-10, 5],
      [10, -5]
    )
  })

  it('a variable that is done with gives its place to another, and only then', async () => {
    await same(
      'x: f64, n: i32',
      `let sum = 0.0
  for (let i = 0; i < n; i++) {
    const a = x + i
    const b = a * 2
    let c = 0.0
    { const d = b + 1; const e = d * d; c = e - a }
    const f = c + 1
    let g
    if (f > 3) { sum += f }
    { let sum = f; sum += 1; g = sum }
    sum += g * b
  }
  return sum`,
      [1.5, 1],
      [-2.25, 7]
    )
  })

  it('an i32 stays one, so a hash still wraps', async () => {
    const { f } = await load(
      'wasm function f(h: i32, n: i32): i32 { return (h ^ (h >>> n)) * 16777619 }'
    )
    for (const [h, n] of [
      [2147483647, 3],
      [-5, 0],
    ])
      expect(f(h, n)).toBe(Math.imul(h ^ (h >>> n), 16777619))
  })

  it('one past 32 bits throws, and arithmetic on it doesn\u2019t start to wrap', async () => {
    const { f, g } =
      await load(`wasm function f(x: f64): f64 { return Math.floor(x) % 7 }
wasm function g(n: i32): f64 { return Math.max(n, 0) * 100000 }`)
    expect(f(15.5)).toBe(1)
    for (const x of [2 ** 31, -(2 ** 31) - 1, NaN, Infinity])
      expect(() => f(x)).toThrow(WebAssembly.RuntimeError)
    expect(g(100000)).toBe(1e10)
    expect(refusal('wasm function f(x: f64): f64 { return x % 7 }')).toMatch(
      /`%` needs integer/
    )
  })

  it('has `%=` and the bitwise assignments, on a variable and on an element', async () => {
    for (const op of ['%=', '^=', '|=', '&=', '<<=', '>>=']) {
      const calls = pairs
        .filter(([, k]) => op !== '%=' || k !== 0)
        .map(([n, k]) => [n, k, I32([n, 5])])
      for (const body of [
        `n ${op} k\n  return n + 0.0`,
        `let h = n\n  h ${op} k\n  return h + 0.0`,
        `return (n ${op} k) + 0.0`,
        `ks[0] ${op} k\n  return ks[0] + 0.0`,
        `let i = 0\n  ks[i++] ${op} k\n  return i + ks[0] / 2`,
      ])
        await same('n: i32, k: i32, ks: Int32Array', body, ...calls)
    }
    // what is on the left is read first
    await same('n: i32', 'let h = n\n  h ^= (h = 3)\n  return h + 0.0', [6])
    await same(
      'n: i32, ks: Int32Array',
      'let j = n\n  j >>>= 5\n  return j / 2 + (ks[0] >>>= 3)',
      ...N.map((n) => [n, I32([n])])
    )
    await same(
      'n: i32, k: i32, ks: Int32Array',
      'return (ks[0] >>>= k) / 2 + (ks[1] ^= Math.min(n, 3))',
      ...[0, 1, 31, 32].map((k) => [9, k, I32([2147483647, 6])]),
      [-9, 1, I32([-1, 6])]
    )
    // `h` would have to be an i32 above, and more than one holds here
    expect(
      refusal(`wasm function f(n: i32): f64 { let h = n
  h ^= 5
  h >>>= 0
  return h }`)
    ).toMatch(/needs integer/)
    await same(
      'ks: Int32Array',
      'ks[0] >>>= 1\n  return ks[0] + 0.0',
      [I32([-1])],
      [I32([9])]
    )
    expect(refusal('wasm function f(xs: Float32Array) { xs[0] ^= 1 }')).toMatch(
      /`\^` needs integer/
    )
  })

  it('the hash as JavaScript writes it, but for its multiplications', async () => {
    await same(
      'ks: Int32Array, n: i32, h: i32',
      `for (let i = 0; i < n; i++) {
    let k = ks[i]
    k = (k << 15) | (k >>> 17)
    h ^= k
    h = (h << 13) | (h >>> 19)
  }
  h ^= n
  h ^= h >>> 16
  h ^= h >>> 13
  return h >>> 0`,
      [I32([1, -2, 3, 2147483647]), 4, 0],
      [I32([-2147483648, 5]), 2, -1]
    )
  })

  it('has Infinity and NaN', async () => {
    for (const body of [
      'return Infinity',
      'return -Infinity',
      'return NaN',
      'let most = -Infinity\n  if (x > most) { most = x }\n  return most',
      'return x < Infinity ? 1 : 0',
      'xs[0] = -Infinity\n  return xs[0]',
      'let Infinity = 2.5\n  return Infinity + x',
    ])
      await same(
        'x: f64, xs: Float32Array',
        body,
        [3, F32([1])],
        [-Infinity, F32([1])],
        [NaN, F32([1])]
      )
    const m = await loadFile(`export const LEAST = -Infinity
export function f(): f64 { return LEAST }`)
    expect([m.LEAST, m.f()]).toEqual([-Infinity, -Infinity])
    expect(
      refusal('wasm function f(): f64 { Infinity = 3\n return 1.0 }')
    ).toMatch(/is a constant/)
    expect(
      refusal('wasm function f(xs: Float32Array): f64 { return xs[Infinity] }')
    ).toMatch(/whole number/)
  })
})

it('says why a variable is not an i32, and advice it gives keeps the answer', async () => {
  const start = 'export function f(n: i32, k: i32): f64 { let h = 0; '
  const why = async (body: string) => {
    try {
      await loadFile(start + body + ' }')
    } catch (e) {
      return (e as Error).message
    }
    return 'compiled'
  }
  const advice =
    '`h` is an f64, because `n >>> 0` is put in it and can be past an i32: ' +
    'put `(n >>> 0) | 0` in it, and write `h >>> 0` where you need the number'
  for (const use of ['h ^= k; return h', 'h = h ^ k; return h', 'return ~h'])
    expect(await why(`h = n >>> 0; ${use}`)).toContain(advice)
  expect(await why('h = n; h >>>= 0; return h')).toContain(
    'put `(h >>> 0) | 0`'
  )
  // the brackets it needs are there
  expect(await why('h = (h ^ n) >>> 0; h ^= k; return h')).toContain(
    'put `((h ^ n) >>> 0) | 0` in it'
  )
  expect(await why('h = n; h >>>= k & 31; return h')).toContain(
    'put `(h >>> (k & 31)) | 0` in it'
  )
  expect(await why('h = (h * 31 + n) >>> 0; return h')).toContain(
    'put `((h * 31 + n) >>> 0) | 0` in it'
  )
  // `| 0` would change what is left over
  const left = await why('h = n >>> 0; return h % 7')
  expect(left).toContain('because `n >>> 0` is put in it')
  expect(left).not.toContain('| 0')
  expect(await why('h = n / 2; return h & 3')).toContain(
    '`h` is an f64, because `n / 2` is put in it: '
  )
  // with nothing that needs an i32 there is nothing to refuse
  expect(await why('h = n >>> 0; return h / 2')).toBe('compiled')

  const asked = 'h = n >>> 0; h ^= k; h ^= h << 13; h ^= h >>> 17; return h'
  const taken =
    'h = (n >>> 0) | 0; h ^= k; h ^= h << 13; h ^= h >>> 17; return h >>> 0'
  const { f } = await loadFile(start + taken + ' }')
  const js = new Function('n', 'k', `let h = 0; ${taken}`)
  expect(await why(asked)).toContain(advice)
  for (const n of [0, 5, -5, 2147483647, -2147483648])
    for (const k of [0, 1, -77]) expect(f(n, k)).toBe(js(n, k))
})

describe('what the first pilot wanted (board #6132, #6140)', () => {
  it('`xs[i]++` and the like, on an array of any type', async () => {
    const bodies = [
      'xs[i]++\n  return xs[i] + 0.0',
      'return xs[i]++ + 0.0',
      'return ++xs[i] * 2',
      'return xs[i]-- - xs[i]',
      'let k = i\n  return --xs[k++] + k',
      'return xs[xs[0]++] + xs[0]',
      'let n = 0\n  while (xs[0]++ < 3) n++\n  return n + 0.5',
    ]
    for (const [type, numbers] of [
      [Float32Array, [1, 2, 0.1, -0]],
      [Float64Array, [1, 2, 0.1, 2 ** 53]],
      [Int8Array, [1, 2, -100, 0]],
      [Uint8Array, [1, 2, 200, 9]],
      [Int16Array, [1, 2, -30000, 0]],
      [Uint16Array, [1, 2, 60000, 9]],
      [Int32Array, [1, 2, 2 ** 20, 0]],
    ] as const)
      for (const body of bodies) {
        const whole = body.includes('xs[xs[0]++]')
        const fits =
          whole && type.name.startsWith('Float')
            ? body.replace('xs[0]++', 'Math.trunc(xs[0]++)')
            : body
        // a single stays a single in a kernel: only what is kept can be compared
        if (type === Float32Array && !body.startsWith('xs[i]++')) continue
        await same(
          `xs: ${type.name}, i: i32`,
          fits,
          ...[0, 1, 2, 3].map((i) => [new type(numbers), i])
        )
      }
  })

  it('a function that isn\u2019t exported can take vectors and give one', async () => {
    const { total, near, count } =
      await loadFile(`import type { f32, f64, i32 } from 'tosijs-wasm/kernel'
function sum(v: f32x4): f32 {
  return f32x4_extract_lane(v, 0) + f32x4_extract_lane(v, 1) + f32x4_extract_lane(v, 2) + f32x4_extract_lane(v, 3)
}
function madd(a: f32x4, k: f32, b: f32x4): f32x4 {
  a = f32x4_mul(a, f32x4_splat(k))
  return f32x4_add(a, b)
}
export function total(xs: Float32Array, n: i32): f32 {
  let all: f32x4 = f32x4_splat(1)
  for (let i = 0; i < n; i += 4) all = madd(f32x4_load(xs, i * 4), 2, all)
  return sum(all)
}
function twice(v: f64x2): f64x2 { return f64x2_add(v, v) }
export function near(x: f64): f64 { return f64x2_extract_lane(twice(f64x2_splat(x)), 1) }
function under(v: f32x4, x: f32): mask32x4 { return f32x4_lt(v, f32x4_splat(x)) }
export function count(xs: Float32Array, x: f32): i32 { return f32x4_any_true(under(f32x4_load(xs, 0), x)) }
`)
    expect(total(new Float32Array([1, 2, 3, 4, 5, 6, 7, 8]), 8)).toBe(76)
    expect(near(0.1)).toBe(0.2)
    expect(count(new Float32Array([5, 6, 7, 1]), 2)).toBe(1)
    expect(count(new Float32Array([5, 6, 7, 1]), 1)).toBe(0)
  })

  it('and says why one that is exported can\u2019t, or that it is another vector', async () => {
    const why = async (text: string) => {
      try {
        await loadFile(text)
      } catch (e) {
        return String(e)
      }
      return 'nothing'
    }
    const one = 'export function g(x: f64): f64 { return x }\n'
    expect(await why('export function f(v: f32x4): void {}')).toMatch(
      /only other kernels can call `f`.*a vector/
    )
    expect(
      await why('export function f(x: f32): f32x4 { return f32x4_splat(x) }')
    ).toMatch(/only other kernels can call `f`/)
    expect(
      await why(
        one +
          'function f(v: f32x4): void {}\nexport function h(x: f64): void { f(f64x2_splat(x)) }'
      )
    ).toMatch(/f64x2/)
    expect(
      await why(
        one +
          'function f(v: f32x4): void {}\nexport function h(x: f64): void { f(x) }'
      )
    ).toMatch(/f32x4/)
  })
})
