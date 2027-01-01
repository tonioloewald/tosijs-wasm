/** What src/math.kernels.ts promises: how close each function is, and what it makes of 0, Infinity and NaN. */
import { beforeAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'
import { exact, off, quarterTurns, SINGLE } from './exact.probe'
import { loadWith } from './kernels.probe'
import { readKernels, writeModule } from './index'
import { opener } from './open'

const ONE = ['sin', 'cos', 'exp', 'log'] as const
const QUICK = ['quickSin', 'quickCos', 'quickExp', 'quickLog'] as const
const open = opener(join(import.meta.dir, '..'))
const read = (text: string) => readKernels(text, 'src/use.kernels.ts', open)
const names = [...ONE, 'pow']
  .flatMap((name) => [name, name + '4'])
  .concat([...QUICK, 'quickPow'].map((name) => name + '4'))

let m: any
beforeAll(async () => {
  const text =
    `import { ${names.join(', ')} } from './math.kernels'\n` +
    ONE.map(
      (f) => `
export function ${f}_each(xs: Float64Array, out: Float64Array, n: i32): void { for (let i = 0; i < n; i++) out[i] = ${f}(xs[i]) }`
    ).join('') +
    [...ONE, ...QUICK]
      .map(
        (f) => `
export function ${f}_four(xs: Float32Array, out: Float32Array, n: i32): void {
  for (let i = 0; i < n; i += 4) f32x4_store(out, i * 4, ${f}4(f32x4_load(xs, i * 4))) }`
      )
      .join('') +
    `
export function pow_each(xs: Float64Array, ys: Float64Array, out: Float64Array, n: i32): void { for (let i = 0; i < n; i++) out[i] = pow(xs[i], ys[i]) }
` +
    ['pow', 'quickPow']
      .map(
        (f) => `
export function ${f}_four(xs: Float32Array, ys: Float32Array, out: Float32Array, n: i32): void {
  for (let i = 0; i < n; i += 4) f32x4_store(out, i * 4, ${f}4(f32x4_load(xs, i * 4), f32x4_load(ys, i * 4))) }`
      )
      .join('')
  const { kernels, options } = read(text)
  m = await loadWith(kernels, options)
})

const each = (name: string, xs: number[], ys?: number[]): number[] => {
  const out = new Float64Array(xs.length)
  const given = ys ? [Float64Array.from(ys)] : []
  m[name + '_each'](Float64Array.from(xs), ...given, out, xs.length)
  return [...out]
}
/** In fours, each number in every lane once: where it is may make no difference, nor what is beside it. */
const four = (name: string, xs: number[], ys?: number[]): number[] => {
  const n = xs.length
  const wide = (all: number[]) =>
    Float32Array.from(
      { length: n * 4 },
      (_, i) => all[((i >> 2) + (i & 3)) % n]
    )
  const out = new Float32Array(n * 4)
  m[name + '_four'](wide(xs), ...(ys ? [wide(ys)] : []), out, n * 4)
  const first = xs.map((_, i) => out[i * 4])
  out.forEach((x, i) => {
    const same = first[((i >> 2) + (i & 3)) % n]
    if (!Object.is(x, same)) expect(x, `lane ${i & 3}`).toBe(same)
  })
  return first
}

// the same numbers on every run
let seed = 1
const random = () => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
  return ((seed >>> 8) * 2 ** 24 + (Math.imul(seed, 22695477) >>> 8)) / 2 ** 48
}
const numbers = (make: () => number, n = 2000) =>
  Array.from({ length: n }, make)
const upTo = (lo: number, hi: number) => () =>
  (random() < 0.5 ? -1 : 1) * 2 ** (lo + random() * (hi - lo))

it('the exact answers it is compared with are right', () => {
  // from tables, and one unit more is one unit more
  expect(off('sin', 0.8414709848078965, 1)).toBeLessThan(0.5)
  expect(off('sin', 0.8414709848078966, 1)).toBeGreaterThan(0.5)
  expect(off('exp', Math.E, 1)).toBeLessThan(0.5)
  expect(off('log', Math.LN2, 2)).toBeLessThan(0.5)
  expect(off('pow', Math.SQRT2, 2, 0.5)).toBeLessThan(0.5)
  expect(off('pow', 1024, 2, 10)).toBe(0)
  expect(Object.keys(exact)).toEqual([...ONE, 'pow'])
})

describe('of a double', () => {
  const near = (name: string, xs: number[], most: number, ys?: number[]) => {
    const out = each(name, xs, ys)
    let worst = [0]
    xs.forEach((x, i) => {
      // past what a double holds, where being close says nothing
      const js = (Math as any)[name](x, ys?.[i])
      if (js === 0 || Math.abs(js) === Infinity) return expect(out[i]).toBe(js)
      const far = off(name, out[i], x, ys?.[i])
      if (far > worst[0]) worst = [far, x, ys?.[i] ?? 0]
    })
    expect(worst[0], `${name}(${worst.slice(1)})`).toBeLessThan(most)
  }

  it('sin and cos are within 0.8 of the last bit, up to 2 ** 53', () => {
    // where a quarter turn ends, nothing is left of the number but what it lost
    const ends = numbers(
      () => Math.floor(2 ** (random() * 52)) * (Math.PI / 2),
      1000
    )
    const known = [
      1647099,
      1647098.9,
      9007199254740992,
      22,
      355,
      ...quarterTurns(),
    ]
    for (const name of ['sin', 'cos'])
      for (const xs of [
        numbers(upTo(-30, 2)),
        numbers(upTo(2, 21)),
        numbers(upTo(20, 53)),
        ends,
        known,
      ])
        near(
          name,
          name === 'cos'
            ? xs.filter((x) => Math.abs(x) > 1e-99)
            : xs.filter((x) => Math.abs(x) > 1e-20),
          0.8
        )
  })

  it('exp, log and pow are within 0.9', () => {
    // the last that are a number, and not 0 or Infinity
    near(
      'exp',
      [709.782712893384, 709.7, -708.5, -744.5, -745.13, -745.14],
      0.9
    )
    near(
      'pow',
      [1.3407807929942596e154, 2, 2, 2, 2, 2],
      0.9,
      [2, 1023.9999999999999, 1024, -1074, -1074.9, -1075.1]
    )
    near(
      'exp',
      numbers(() => random() * 1454 - 745),
      0.9
    )
    near('exp', numbers(upTo(-50, 1)), 0.9)
    near(
      'log',
      numbers(() => 2 ** (random() * 2097 - 1073)),
      0.9
    )
    near(
      'log',
      numbers(() => 1 + upTo(-50, -2)()).filter((x) => x !== 1),
      0.9
    )
    for (const make of [
      () => random() * 100,
      () => 2 ** (random() * 2000 - 1000),
      () => 1 + upTo(-50, -3)(),
    ]) {
      const xs = numbers(make).filter((x) => x !== 1)
      // so that the answers are all over what a double holds
      near(
        'pow',
        xs,
        0.9,
        xs.map((x) => (random() * 2090 - 1070) / Math.log2(x))
      )
      near(
        'pow',
        xs.map((x) => Math.min(x, 1e30)),
        0.9,
        xs.map(() => random() * 20 - 10)
      )
    }
  })
})

/** Every kind of number, in every pair. */
const SPECIAL = [
  0,
  1,
  2,
  3,
  0.5,
  1.5,
  1e-45,
  1e-39,
  3e38,
  16777215,
  16777216,
  8388607.5,
  0.9999999,
  1.0000001,
  Infinity,
]
  .flatMap((x) => [x, -x])
  .concat(NaN)

describe('of 0, Infinity, NaN and their like', () => {
  const same = (got: number, want: number, most: number, what: string) => {
    if (Object.is(got, want) || Math.abs(got - want) <= Math.abs(want) * most)
      return
    expect(got, what).toBe(want)
  }

  it('each gives what Math gives', () => {
    for (const name of ONE) {
      const trig = name === 'sin' || name === 'cos'
      const xs = SPECIAL.filter(
        (x) => !(trig && Math.abs(x) > 1e5 && x !== Infinity)
      )
      const [ones, fours] = [each(name, xs), four(name, xs)]
      xs.forEach((x, i) => {
        same(ones[i], Math[name](x), 3e-16, `${name}(${x})`)
        const single = Math.fround(x)
        const want = Math.fround(Math[name](single))
        same(fours[i], want, trig ? 3e-7 : 1.3e-7, `${name}4(${x})`)
      })
    }
    expect(each('exp', [1, 0, 710, -746, 709.7])).toEqual([
      Math.E,
      1,
      Infinity,
      0,
      Math.exp(709.7),
    ])
    expect(each('cos', [0, -0])).toEqual([1, 1])
    expect(four('cos', [0, -0])).toEqual([1, 1])
  })

  it('pow too, of every two', () => {
    const xs = SPECIAL.flatMap((x) => SPECIAL.map(() => x))
    const ys = SPECIAL.flatMap(() => SPECIAL)
    const [ones, fours] = [each('pow', xs, ys), four('pow', xs, ys)]
    xs.forEach((x, i) => {
      const y = ys[i]
      same(ones[i], Math.pow(x, y), 4e-16, `pow(${x}, ${y})`)
      const want = Math.fround(Math.pow(Math.fround(x), Math.fround(y)))
      same(fours[i], want, 1.3e-7, `pow4(${x}, ${y})`)
    })
  })

  it('sin and cos are NaN past their range, and never a wrong number', () => {
    for (const name of ['sin', 'cos']) {
      expect(each(name, [9007199254740994, -1e300])).toEqual([NaN, NaN])
      expect(four(name, [102901, -1e30])).toEqual([NaN, NaN])
    }
  })
})

describe('of four singles', () => {
  const bits = new Int32Array(1)
  const single = new Float32Array(bits.buffer)
  /** Any single at all. */
  const any = () => {
    bits[0] = random() * 2 ** 32
    return single[0]
  }

  it('sin4 and cos4 are within 0.00000013, and never past 1', () => {
    const xs = numbers(() => any() % 102900, 40000).concat(
      numbers(() => random() * 20 - 10, 40000).map(Math.fround)
    )
    for (const name of ['sin', 'cos'] as const) {
      const out = four(name, xs)
      const far = xs.map((x, i) =>
        x === x ? Math.abs(out[i] - Math[name](x)) : 0
      )
      expect(
        Math.max(...far.slice(0, 40000), ...far.slice(40000))
      ).toBeLessThan(1.3e-7)
      expect(out.some((x) => Math.abs(x) > 1)).toBe(false)
    }
  })

  it('exp4, log4 and pow4 are within 1.1 of the last bit', () => {
    const near = (name: string, xs: number[], ys?: number[]) => {
      const out = four(name, xs, ys)
      xs.forEach((x, i) => {
        if (!(Math.abs(out[i]) < Infinity) || x === 0) return
        const far = off(name, out[i], x, ys?.[i], SINGLE)
        if (far >= 1.1)
          expect(far, `${name}4(${x}, ${ys?.[i]})`).toBeLessThan(1.1)
      })
    }
    near(
      'exp',
      numbers(() => Math.fround(random() * 191 - 103))
    )
    near(
      'log',
      numbers(() => Math.abs(any())).filter((x) => x < Infinity)
    )
    near(
      'log',
      numbers(() => Math.fround(random() * 3))
    )
    for (const make of [
      () => random() * 10,
      () => Math.abs(any()),
      () => 1 + upTo(-22, -2)(),
    ]) {
      const xs = numbers(() => Math.fround(make()), 1000).filter(
        (x) => x > 0 && x < Infinity && x !== 1
      )
      near(
        'pow',
        xs,
        xs.map((x) => Math.fround((random() * 270 - 145) / Math.log2(x)))
      )
    }
  })
})

describe('of four singles, sooner', () => {
  const LEAST = 2 ** -126
  const worst = (out: number[], right: number[], size = (_: number) => 1) =>
    out.reduce((far, x, i) => {
      const off = Math.abs(x - right[i]) / size(right[i])
      // what is no number is as wrong as can be
      return Math.max(far, off === off ? off : Infinity)
    }, 0)

  it('quickSin4 and quickCos4 are within 0.000002', () => {
    const xs = [102900, 20, 1].flatMap((top) =>
      numbers(() => Math.fround((random() * 2 - 1) * top), 20000)
    )
    expect(worst(four('quickSin', xs), xs.map(Math.sin))).toBeLessThan(2e-6)
    expect(worst(four('quickCos', xs), xs.map(Math.cos))).toBeLessThan(2e-6)
  })

  it('quickExp4 is within 0.0000002 of its size, and 0 where a single is not full', () => {
    const xs = numbers(() => Math.fround(random() * 176.7 - 88), 40000)
    const out = four('quickExp', xs)
    const full = xs.map(Math.exp).map((y) => (y < LEAST ? 0 : y))
    expect(worst(out, full, (y) => y || 1)).toBeLessThan(2e-7)
  })

  it('quickLog4 is within 0.0000004 of its size', () => {
    const near1 = numbers(() => Math.fround(1 + upTo(-22, -2)()), 20000)
    const any = numbers(() => Math.fround(2 ** (random() * 253 - 126)), 20000)
    const xs = near1.concat(any).filter((x) => x !== 1)
    expect(
      worst(four('quickLog', xs), xs.map(Math.log), Math.abs)
    ).toBeLessThan(4e-7)
  })

  it('quickPow4 is within 0.000003 of its size from 0.001 to 1000, and 0.00004 anywhere', () => {
    for (const [powers, off] of [
      [9.9, 3e-6],
      [125.9, 4e-5],
    ]) {
      const xs = numbers(() => Math.fround(random() * 10), 15000)
        .concat(numbers(() => Math.fround(1 + upTo(-20, -2)()), 15000))
        .filter((x) => x > LEAST && x !== 1)
      const ys = xs.map((x) =>
        Math.fround(((random() * 2 - 1) * powers) / Math.log2(x))
      )
      const right = xs.map((x, i) => x ** ys[i])
      expect(worst(four('quickPow', xs, ys), right, (y) => y)).toBeLessThan(off)
    }
  })

  it('at the ends of what a single holds', () => {
    // powers of 2 are exact
    const ys = [127, 128, 128.01, 1000, -126, -126.01, -127, -1000]
    const twos = ys.map(() => 2)
    const ends = [2 ** 127, Infinity, Infinity, Infinity, LEAST, 0, 0, 0]
    expect(four('quickPow', twos, ys)).toEqual(ends)
    const [least] = four('quickExp', [Math.fround(-87.33654)])
    expect(least / LEAST).toBeCloseTo(1, 5)
  })

  it('of 0, Infinity and NaN, and at the ends of a single, they give what Math gives', () => {
    const ends = [0, -0, 1, Infinity, -Infinity, NaN, 3.4e38, -3.4e38]
    const same = (name: string, xs: number[], right: number[], ys?: number[]) =>
      four(name, xs, ys).forEach((x, i) => {
        const y = Math.fround(right[i])
        const near = Math.abs(x - y) < 2e-6 * Math.max(1, Math.abs(y))
        if (!Object.is(x, y) && !near)
          expect(x, `${name}4(${xs[i]}, ${ys?.[i]})`).toBe(y)
      })
    const turns = [...ends, 102900, -102900].map(Math.fround)
    const far = (f: (x: number) => number) =>
      turns.map((x) => (Math.abs(x) > 102900 ? NaN : f(x)))
    same('quickSin', turns, far(Math.sin))
    same('quickCos', turns, far(Math.cos))
    same('quickSin', [102900.0078125, -102900.0078125], [NaN, NaN])
    // the last before Infinity, and the first that is
    const last = [88.72283, 88.72284, 200, -87.33655, -1000].map(Math.fround)
    const top = four('quickExp', last)
    expect(top[0] / Math.exp(last[0])).toBeCloseTo(1, 6)
    expect(top.slice(1)).toEqual([Infinity, Infinity, 0, 0])
    same('quickExp', ends, ends.map(Math.exp))
    const logs = [...ends, -1, LEAST]
    same('quickLog', logs, logs.map(Math.log))
    same('quickLog', [LEAST / 2, 2 ** -149], [-Infinity, -Infinity])
    const pairs = ends
      .filter((x) => x >= 0 || x !== x)
      .flatMap((x) => [...ends, 0.5, -0.5].map((y) => [Math.abs(x), y]))
    const [xs, ys] = [pairs.map(([x]) => x), pairs.map(([, y]) => y)]
    const right = pairs.map(([x, y]) => Math.fround(x) ** Math.fround(y))
    const kept = pairs
      .map((_, i) => i)
      .filter((i) => {
        const y = right[i]
        return !(y > 0 && y < LEAST)
      })
    const some = (all: number[]) => kept.map((i) => all[i])
    same('quickPow', some(xs), some(right), some(ys))
    same('quickPow', [-2, -1, -Infinity, -2], [NaN, NaN, NaN, 1], [2, 1, 3, 0])
  })
})

it('a module with a method of FDLIBM has its notice, and no other module', () => {
  for (const name of names) {
    const { kernels, options } = read(
      `import { ${name} } from './math.kernels'\nexport function use(a: Float32Array): f64 {\n` +
        (/4$/.test(name)
          ? `  f32x4_store(a, 0, ${name}(f32x4_load(a, 0)${
              /ow4$/.test(name) ? ', f32x4_load(a, 16)' : ''
            }))\n  return 0\n}`
          : `  return ${name}(a[0]${name === 'pow' ? ', 2' : ''})\n}`)
    )
    const text = writeModule(kernels, options)
    expect(text.split('Sun Microsystems, Inc. All').length - 1, name).toBe(
      /4$/.test(name) ? 0 : 1
    )
  }
})

it('a kernel that says Math.sin is told where to get it', () => {
  const why = (body: string) => {
    try {
      writeModule(
        read(`export function f(x: f64, v: Float32Array): f64 { ${body} }`)
          .kernels
      )
    } catch (e: any) {
      return e.message
    }
  }
  expect(why('return Math.sin(x)')).toContain(
    "`import { sin } from 'tosijs-wasm/math.kernels'`, and `sin(…)`"
  )
  expect(why('const s = Math.exp(f32x4_load(v, 0)); return 1')).toContain(
    'import { exp4 }'
  )
  for (const power of ['return x ** 3', 'x **= 3; return x'])
    expect(why(power)).toMatch(
      /has no `\*\*=?`, .*`import { pow } from 'tosijs-wasm\/math.kernels'`, and `pow\(…\)`/
    )
  expect(why('return Math.tan(x)')).toMatch(/WebAssembly has no `Math\.tan`/)
  expect(why('return Math.sine(x)')).toMatch(/there is no `Math\.sine`/)
})
