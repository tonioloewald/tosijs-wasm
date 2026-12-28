/**
 * What a kernel means. Where it uses `f64` it gives the answer the same lines give as JavaScript; where
 * it says `i32` it has WebAssembly's integers, on purpose; and what the compiler can't do it refuses by
 * name, never by giving a wrong number.
 */
import { describe, expect, it } from 'bun:test'
import { compileKernels } from './compiler'
import { asJavaScript, kernelsIn, load, refusal } from './kernels.probe'

/** What a kernel gives, and what its body gives as JavaScript. */
async function both(text: string, ...args: any[]) {
  const name = kernelsIn(text)[0].name!
  const kernel = (await load(text))[name](...structuredClone(args))
  return [kernel, asJavaScript(text)(...structuredClone(args))]
}

describe('f64 is JavaScript’s number', () => {
  const same = async (text: string, args: any[], expected: number) =>
    expect(await both(text, ...args)).toEqual([expected, expected])

  it('integers beyond 32 bits do not wrap', () =>
    same(
      'wasm function add(a: f64, b: f64): f64 { return a + b }',
      [2e9, 2e9],
      4e9
    ))

  it('/ divides, even two whole numbers: it once truncated', () =>
    same(
      `wasm function halves(n: f64): f64 {
        let s = 0.0
        for (let i = 0; i < n; i++) { s = s + i / 2 }
        return s
      }`,
      [4],
      3
    ))

  it('and inside a longer sum: x / w - 0.5 is not 0 - 0.5', () =>
    same(
      `wasm function centre(w: i32): f64 {
        let s = 0.0
        for (let x = 0; x < w; x++) { s = s + (x / w - 0.5) }
        return s
      }`,
      [4],
      -0.5
    ))

  it('two loops may each declare i', () =>
    same(
      `wasm function sums(n: f64): f64 {
        let s = 0.0
        for (let i = 0; i < n; i++) { let off = i * 2
          s = s + off }
        for (let i = 0; i < n; i++) { let off = i * 3
          s = s + off }
        return s
      }`,
      [4],
      30
    ))

  it('a body may end in a comment', async () => {
    const f = { id: 'f', name: 'f', params: ['x: f64'], returnType: 'f64' }
    const m = await load([{ ...f, body: 'return x // as it was' }])
    expect(m.f(3)).toBe(3)
  })

  it('NaN is not equal to itself', () =>
    same(
      'wasm function isNaN(x: f64): f64 { if (x != x) { return 1.0 } return 0.0 }',
      [NaN],
      1
    ))

  it('generated sums agree to the last bit', async () => {
    let seed = 7
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    const sum = (depth: number): string => {
      if (depth === 0) return ['a', 'b', 'c', '0.5', '3.0'][pick(5)]
      const x = sum(depth - 1)
      const y = sum(depth - 1)
      return [
        `(${x} + ${y})`,
        `(${x} - ${y})`,
        `(${x} * ${y})`,
        `(${x} / ${y})`,
        `(-${x})`,
        `Math.min(${x}, ${y})`,
        `Math.max(${x}, ${y})`,
        `Math.abs(${x})`,
        `Math.sqrt(${x})`,
        `Math.floor(${x})`,
        `Math.ceil(${x})`,
      ][pick(11)]
    }
    const texts = Array.from(
      { length: 200 },
      (_, i) =>
        `wasm function k${i}(a: f64, b: f64, c: f64): f64 { return ${sum(3)} }`
    )
    const module = await load(texts.join('\n'))
    const values = [0, -0, 1, -2.5, 1e300, 1 / 3, NaN, Infinity]
    const wrong: string[] = []
    texts.forEach((text, i) => {
      for (const a of values)
        for (const b of values) {
          const got = module[`k${i}`](a, b, 1.25)
          const want = asJavaScript(text)(a, b, 1.25)
          if (!Object.is(got, want))
            wrong.push(`${text} (${a}, ${b}): ${got}, not ${want}`)
        }
    })
    expect(wrong).toEqual([])
  })
})

describe('i32 is WebAssembly’s integer', () => {
  const ints = load(`wasm function add(a: i32, b: i32): f64 { return a + b }
wasm function divide(a: i32, b: i32): f64 { return a / b }
wasm function remainder(a: i32, b: i32): f64 { return a % b }`)

  it('an argument is truncated, and wraps at 32 bits', async () => {
    const { add } = await ints
    expect(add(2.5, 1)).toBe(3)
    expect(add(3e9, 0)).toBe(-1294967296)
  })

  it('+ wraps', async () => {
    expect((await ints).add(2e9, 2e9)).toBe(-294967296)
  })

  it('/ is still JavaScript’s; % takes the sign of the dividend; % 0 throws', async () => {
    const { divide, remainder } = await ints
    expect(divide(7, 2)).toBe(3.5)
    expect(remainder(-7, 2)).toBe(-1)
    expect(() => remainder(1, 0)).toThrow()
  })
})

describe('kernels call each other', () => {
  it('in any order, and round in a circle', async () => {
    const m = await load(`wasm function sumOfSquares(a: f64, b: f64): f64 {
  return square(a) + square(b)
}
wasm function square(x: f64): f64 { return x * x }
wasm function isEven(n: i32): f64 { if (n == 0) return 1.0
  return isOdd(n - 1) }
wasm function isOdd(n: i32): f64 { if (n == 0) return 0.0
  return isEven(n - 1) }`)
    expect(m.sumOfSquares(3, 4)).toBe(25)
    expect([m.isEven(10), m.isEven(7), m.isOdd(7)]).toEqual([1, 0, 1])
  })

  it('an f64 given to an i32 parameter is truncated', async () => {
    const m = await load(`wasm function takesInt(n: i32): f64 { return n + 0.5 }
wasm function caller(): f64 { return takesInt(3.7) }`)
    expect(m.caller()).toBe(3.5)
  })

  it('the wrong number of arguments is refused', () => {
    expect(
      refusal(`wasm function takesTwo(a: f64, b: f64): f64 { return a + b }
wasm function caller(): f64 { return takesTwo(1.0) }`)
    ).toContain('takesTwo expects 2 arguments, got 1')
  })
})

describe('what is refused, and why', () => {
  const rows: [string, string, RegExp][] = [
    [
      'a last line that is not returned',
      'wasm function add(a: f64, b: f64): f64 { a + b }',
      /write `return a \+ b`/,
    ],
    [
      'a value thrown away on the way',
      'wasm function f(x: f64): f64 { x * 2\n return x }',
      /write `return x \* 2`/,
    ],
    [
      'one made only of operations that change nothing',
      'wasm function f(v: f64): f64 { let a = f32x4_splat(v)\n f32x4_extract_lane(a, 0) + f32x4_extract_lane(a, 1) }',
      /return f32x4_extract_lane/,
    ],
    [
      '% on numbers that may have a fraction',
      'wasm function f(a: f64, b: f64): f64 { return a % b }',
      /`%` needs integer \(i32\) operands/,
    ],
    [
      '| on them',
      'wasm function f(a: f64, b: f64): f64 { return (a + b) | 0 }',
      /`\|` needs integer \(i32\) operands/,
    ],
    [
      'a call out to JavaScript',
      'wasm function f(x: f64): f64 { return Math.sin(x) }',
      /Math\.sin.*import/i,
    ],
    [
      'a SIMD read of something that is not a typed array',
      'wasm function f(x: f64): f64 { return f32x4_extract_lane(f32x4_load(x, 0), 0) }',
      /x is not a typed array parameter/,
    ],
    // board #6015: each of the next three gave a wrong number and said nothing
    [
      'a type it does not know, which once meant f64',
      'wasm function half(n: I32): f64 { return n / 2 }',
      /`n` is `I32`, which is not a type a kernel can take/,
    ],
    [
      'Uint32Array: from 2^31 up it reads as negative',
      'wasm function f(xs: Uint32Array): f64 { return xs[0] }',
      /Uint32Array.*would read as negative/,
    ],
    [
      'Uint8ClampedArray: it would wrap round',
      'wasm function f(xs: Uint8ClampedArray): f64 { return xs[0] }',
      /Uint8ClampedArray.*wrap round/,
    ],
    [
      'i64',
      'wasm function f(n: i64): f64 { return 1.0 }',
      /`n` is `i64`, which is not supported yet/,
    ],
  ]
  for (const [what, text, why] of rows)
    it(what, () => {
      expect(refusal(text)).toMatch(why)
    })
})

describe('a module that is not valid WebAssembly is never handed over', () => {
  // The compiler has no known way to write one, so these stand in for WebAssembly.validate.
  const kernels = kernelsIn(`wasm function a(x: f64): f64 { return x + 1.0 }
wasm function b(x: f64): f64 { return x * 2.0 }`)
  const validate = WebAssembly.validate
  const withValidate = (
    fake: (bytes: Uint8Array) => boolean,
    check: () => void
  ) => {
    ;(WebAssembly as any).validate = fake
    try {
      check()
    } finally {
      ;(WebAssembly as any).validate = validate
    }
  }
  const allBlamed = () => {
    for (const r of compileKernels(kernels).results)
      expect(r).toMatchObject({
        success: false,
        error: expect.stringContaining('compiler bug'),
      })
  }

  it('each kernel invalid by itself', () => {
    withValidate(() => false, allBlamed)
  })

  it('or only together', () => {
    let whole = Infinity
    withValidate((bytes) => {
      if (whole === Infinity) whole = bytes.length
      return bytes.length < whole
    }, allBlamed)
  })
})
