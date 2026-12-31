/**
 * Kernels nobody would write, made at random, against the same text run as JavaScript. It looks for wrong
 * answers in combinations no other test thought of.
 *
 * It makes only what means the same in both. An i32 is kept small, so that it never wraps round, and has
 * 0.0 added where it becomes an f64, because it has no -0. A variable that
 * starts whole is given a fraction for the same reason. Singles are left out: a kernel works in singles
 * where JavaScript works in doubles.
 */
import { expect, it } from 'bun:test'
import { load } from './kernels.probe'

/** The same kernels on every run. For others: `SEED=7 COUNT=20000 bun test random`. */
const SEED = Number(process.env.SEED ?? 1)
const COUNT = Number(process.env.COUNT ?? 400)

let state = 1
const below = (n: number) =>
  Math.floor(((state = (state * 48271) % 2147483647) / 2147483647) * n)
const one = <T>(of: readonly T[]): T => of[below(of.length)]

interface Scope {
  floats: string[]
  wholes: string[]
  /** counters: read, never written, so that loops end */
  counters: string[]
  loop: boolean
  /** whether this block can have an `a` of its own: not the kernel's, and not twice */
  hides: boolean
}
let names = 0

function float(s: Scope, deep: number): string {
  if (deep <= 0)
    return one([
      () => one(s.floats),
      () => one(s.floats),
      () => one(['0.5', '-0.0', '3.25', '1e3', '0.1', '-7.75', '-0']),
      () => `xs[${index(s, 0)}]`,
      () => `(${whole(s, 0)} + 0.0)`,
    ])()
  const f = () => float(s, deep - 1)
  return one([
    () => `(${f()} ${one(['+', '-', '*', '/'])} ${f()})`,
    () => `(${f()} ${one(['+', '-', '*', '/'])} ${f()})`,
    () => `(- ${f()})`,
    () => `Math.${one(['sqrt', 'abs', 'floor', 'ceil', 'trunc'])}(${f()})`,
    () => `Math.${one(['min', 'max'])}(${f()}, ${f()}, ${f()})`,
    () => `(${test(s, deep - 1)} ? ${f()} : ${f()})`,
    () => `(${f()} ${one(['&&', '||'])} ${f()})`,
    () => `(${one(s.floats)} ${one(['=', '+=', '-=', '*=', '/='])} ${f()})`,
    () => `(xs[${index(s, 1)}] ${one(['=', '+=', '-=', '*='])} ${f()})`,
    () => `(${whole(s, deep - 1)} / ${one(['2', '3', '8.0'])} + 0.0)`,
    () => `((${whole(s, deep - 1)} >>> ${shift(s)}) + 0.0)`,
    () => `half(${f()})`,
    () => `(${bits(s, deep - 1)} * 100003)`,
    () => `(${bits(s, deep - 1)} * 100003)`,
    () => `(${one(s.floats)}${one(['++', '--'])})`,
    () => `(${one(['++', '--'])}${one(s.floats)})`,
    () => `(xs[${index(s, 1)}]${one(['++', '--'])})`,
    () => `(${one(['++', '--'])}xs[${index(s, 1)}])`,
  ])()
}

/** `%` or a bitwise operator on an f64 that is whole: JavaScript's number, which doesn't wrap.
 * Adding makes a -0 a 0: no i32 is -0. */
function bits(s: Scope, deep: number): string {
  const w = () => whole(s, deep)
  const d = () =>
    one([() => `(${w()} + 0.0)`, () => `Math.floor(${w()} + 0.5)`])()
  const op = one(['|', '&', '^', '<<', '>>', '>>>'])
  return one([
    () => `(${d()} % ${2 + below(98)})`,
    () => `Math.clz32(${d()})`,
    () => `((${w()} + 0.0) % ${2 + below(98)}.0)`,
    () => `(${d()} ${op} ${one([w, d])()})`,
    () => `(${w()} ${op} ${d()})`,
    () => `~${d()}`,
  ])()
}

/** Always from -99 to 99. */
function whole(s: Scope, deep: number): string {
  if (deep <= 0)
    return one([
      () => `Math.clz32(${whole(s, deep - 1)})`,
      () => one([...s.wholes, ...s.counters]),
      () => String(below(12)),
      () => `ks[${index(s, 0)}]`,
    ])()
  const w = () => whole(s, deep - 1)
  const small = (text: string) => `((${text}) % ${2 + below(98)})`
  return one([
    () => small(`${w()} ${one(['+', '-', '*', '|', '&', '^'])} ${w()}`),
    () => small(`${w()} ${one(['<<', '>>'])} (${w()} & 7)`),
    () => small(`~${w()}`),
    () => small(`Math.${one(['min', 'max'])}(${w()}, ${w()})`),
    () => `(${one(s.wholes)} ${one(['^=', '|=', '&='])} ${w()})`,
    () => `(${one([one(s.wholes), `ks[${index(s, 0)}]`])} %= ${2 + below(98)})`,
    () => `(${test(s, deep - 1)} ? ${w()} : ${w()})`,
    () => `(${w()} ${one(['&&', '||'])} ${w()})`,
    () => `(${one(s.wholes)} = ${w()})`,
    () => `(ks[${index(s, 1)}] = ${w()})`,
    () => small(`ks[${index(s, 1)}]${one(['++', '--'])}`),
    () => small(`${one(['++', '--'])}ks[${index(s, 1)}]`),
    () => `twice(${w()} % 40)`,
  ])()
}

const shift = (s: Scope) => one([String(below(40)), whole(s, 0)])

const index = (s: Scope, deep: number) => `(${whole(s, deep)}) & 7`

function test(s: Scope, deep: number): string {
  if (deep <= 0)
    return one([
      () =>
        `(${float(s, 0)} ${one(['<', '>', '<=', '>=', '==', '!='])} ${float(
          s,
          0
        )})`,
      () =>
        `(${whole(s, 0)} ${one(['<', '>', '<=', '>=', '===', '!=='])} ${whole(
          s,
          0
        )})`,
      () => one(s.floats),
      () => one([...s.wholes, ...s.counters]),
    ])()
  const t = () => test(s, deep - 1)
  return one([
    () => `(${t()} ${one(['&&', '||'])} ${t()})`,
    () => `!${t()}`,
    () => `(${float(s, deep - 1)} ${one(['<', '>', '=='])} ${float(s, 1)})`,
  ])()
}

function block(s: Scope, deep: number): string {
  const inner: Scope = {
    ...s,
    floats: [...s.floats],
    wholes: [...s.wholes],
    hides: true,
  }
  return `{ ${Array.from({ length: 1 + below(3) }, () =>
    statement(inner, deep)
  ).join('\n')} }`
}

/** It may add a variable to its scope. */
function statement(s: Scope, deep: number): string {
  // An `a` of its own comes first in its block: above it, `a` can't be used.
  const { hides: first } = s
  s.hides = false
  const simple = [
    () => `${one(s.floats)} ${one(['=', '+=', '-=', '*='])} ${float(s, 2)}`,
    () =>
      `xs[${index(s, 1)}] ${one(['=', '+=', '-=', '*=', '/='])} ${float(s, 2)}`,
    () => `ks[${index(s, 1)}] = ${whole(s, 2)}`,
    () => `${one(s.wholes)} = ${whole(s, 2)}`,
    () => {
      const hides = first && below(2) === 0
      const name = hides ? 'a' : `v${names++}`
      // before its own `let`, the outer `a` can't be read
      const from = { ...s, floats: s.floats.filter((f) => f !== name) }
      const text = `let ${name} = ${one([
        () => float(from, 2),
        // starts whole, and gets a fraction
        () =>
          `${below(9)}\n${name} ${one(['=', '+=', '*='])} (${float(
            from,
            1
          )} * 0.5)`,
      ])()}`
      if (!hides) s.floats.push(name)
      return text
    },
    () => {
      const name = `v${names++}`
      const text = `let ${name} = ${whole(s, 1)}`
      s.wholes.push(name)
      return text
    },
  ]
  if (deep <= 0) return one(simple)()
  const loop = () => {
    const i = `i${names++}`
    const body = block(
      { ...s, counters: [...s.counters, i], loop: true },
      deep - 1
    )
    const times = 1 + below(4)
    return one([
      () => `for (let ${i} = 0; ${i} < ${times}; ${i}++) ${body}`,
      () => `{ let ${i} = -1\nwhile (${i} < ${times}) { ${i}++\n${body} } }`,
      () =>
        `{ let ${i} = -1\ndo { ${i} += 1\n${body} } while (${i} < ${times}) }`,
    ])()
  }
  return one([
    ...simple,
    loop,
    loop,
    () =>
      `if (${test(s, 2)}) ${block(s, deep - 1)}` +
      (below(2) ? ` else ${block(s, deep - 1)}` : ''),
    () =>
      s.loop
        ? `if (${test(s, 1)}) { ${one(['break', 'continue'])} }`
        : one(simple)(),
    () => `if (${test(s, 1)}) { return ${float(s, 2)} }`,
  ])()
}

const HELPERS = `wasm function half(x: f64): f64 { return x / 2 }
wasm function twice(n: i32): i32 { return n + n }`

function kernel(): string {
  names = 0
  const s: Scope = {
    floats: ['a', 'b'],
    wholes: ['n'],
    counters: [],
    loop: false,
    hides: false,
  }
  const lines = Array.from({ length: 2 + below(5) }, () => statement(s, 3))
  return lines.join('\n') + `\nreturn ${float(s, 2)}`
}

const PARAMS = 'a: f64, b: f64, n: i32, xs: Float64Array, ks: Int32Array'
const CALLS = [
  [0.5, -2.25, 3],
  [NaN, 0, 0],
  [-0, Infinity, -5],
  [1e10, 1e-7, 1],
]

it(`${COUNT} kernels made at random agree with JavaScript`, async () => {
  state = SEED
  let ran = 0
  let threw = 0
  for (let made = 0; made < COUNT; made += 50) {
    const bodies = Array.from({ length: 50 }, kernel)
    const texts = bodies.map(
      (b, i) => `wasm function k${i}(${PARAMS}): f64 { ${b} }`
    )
    const module = await load([HELPERS, ...texts].join('\n'))
    texts.forEach((text, i) => {
      const js = new Function(
        'half',
        'twice',
        `return function (a, b, n, xs, ks) { ${bodies[i]} }`
      )(
        (x: number) => x / 2,
        (n: number) => n + n
      )
      for (const call of CALLS) {
        const answer = (run: Function) => {
          const xs = Float64Array.from([0.5, -1, 2, NaN, 1e5, -0.25, 7, 0])
          const ks = Int32Array.from([0, 1, -2, 3, 50, -9, 7, 8])
          const result = Number(run(...call, xs, ks))
          return { result, xs: [...xs], ks: [...ks] }
        }
        let got
        try {
          got = answer(module[`k${i}`])
        } catch (e: any) {
          // What an i32 can't hold throws, as the docs say: `let k = 0`, `k = Math.floor(NaN)`.
          if (!/Trunc|unrepresentable/.test(e.message)) throw e
          threw++
          continue
        }
        expect(got, `${text}\n(${call})`).toEqual(answer(js))
        ran++
      }
    })
  }
  expect(ran + threw).toBe(COUNT * CALLS.length)
  expect(threw).toBeLessThan(ran / 20)
}, 60_000)
