/**
 * The language of a kernel, against the JavaScript it is: every kernel here is run as both, on the same
 * arguments, and the results and the arrays must be the same to the last bit.
 */
import { describe, expect, it } from 'bun:test'
import { compileKernels } from './compiler'
import { asJavaScript, kernelsIn, load, refusal } from './kernels.probe'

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
    ['k %= 2', /%=/],
    ['let q = Math.sqrt(a, a)', /Math\.sqrt takes 1/],
    ['let q = Math.min()', /Math\.min takes/],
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
