/** The check of kernels against their JavaScript: what passes, and everything that must not. */
import { expect, it } from 'bun:test'
import { appendFileSync, rmSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { checkKernels } from './check'
import type { Checked } from './kernel'
import { beside } from './kernels.probe'

const scale = `import type { Checked, f64, i32 } from 'tosijs-wasm/kernel'
import type { scalePlain } from './scale-plain'
/** Scales them, and gives the sum. */
export function scale(xs: Float32Array, out: Float32Array, by: f64): Checked<f64, typeof scalePlain, 0.001> {
  let sum = 0
  for (let i = 0; i < 4; i++) { out[i] = xs[i] * by; sum += out[i] }
  return sum
}`
const scalePlain = (xs: any, out: any, by: number) => {
  let sum = 0
  for (let i = 0; i < 4; i++) sum += out[i] = xs[i] * by
  return sum
}
const call = (by = 3): [Float32Array, Float32Array, number] => [
  new Float32Array([1, 2, 3, 4]),
  new Float32Array(4),
  by,
]
const given = async (more: object, text = scale) => ({
  ...(await beside(text)),
  javascript: { scalePlain },
  calls: { scale: [call()] },
  ...more,
})
const whyNot = async (more: object, text?: string): Promise<string> => {
  const all: any = await given(more, text)
  try {
    checkKernels(all)
  } catch (e: any) {
    return e.message
  }
  throw new Error('it passed')
}

it('passes, gives the largest difference, and leaves what it was given alone', async () => {
  const mine = call(0.1)
  const all: any = await given({ calls: { scale: [call(), mine] } })
  const { scale: most } = checkKernels(all)
  expect(most).toBeGreaterThan(0) // 0.1 in singles
  expect(most).toBeLessThan(1e-6)
  expect([...mine[1]]).toEqual([0, 0, 0, 0])
  expect(checkKernels({ ...all, file: pathToFileURL(all.file) })).toEqual({
    scale: most,
  })
  expect(checkKernels({ ...all, file: pathToFileURL(all.file).href })).toEqual({
    scale: most,
  })
})

it('says which call, which answer, and how far apart', async () => {
  const off = (by: number, at: number) => ({
    calls: { scale: [call(0), call()] },
    javascript: {
      scalePlain: (xs: any, out: any, k: number) => {
        const sum = scalePlain(xs, out, k)
        if (k) out[at] += by
        return sum
      },
    },
  })
  expect(await whyNot(off(0.5, 2))).toBe(
    '`scale`, call 2: `out[2]` is 9, and 9.5 in `scalePlain`: 0.5 apart, and 0.001 is allowed'
  )
  expect(await whyNot(off(-0.5, 0))).toMatch(/`out\[0\]` is 3, and 2.5 in/)
  // within it, on both sides
  checkKernels((await given(off(0.0009, 2))) as any)
  checkKernels((await given(off(-0.0009, 2))) as any)
  expect(
    await whyNot({
      javascript: {
        scalePlain: (...a: [any, any, number]) => scalePlain(...a) + 1,
      },
    })
  ).toBe(
    '`scale`, call 1: what it returns is 30, and 31 in `scalePlain`: 1 apart, and 0.001 is allowed'
  )
})

it('gives the worst answer, not the first', async () => {
  const javascript = {
    scalePlain: (xs: any, out: any, k: number) => {
      const sum = scalePlain(xs, out, k)
      out[0] += 1
      out[3] += 8
      return sum
    },
  }
  expect(await whyNot({ javascript })).toMatch(/`out\[3\]`.*8 apart/)
})

it('NaN and Infinity agree only with themselves', async () => {
  const text = `export function same(x: f64): Checked<f64, typeof plain, 1000> { return x }`
  const m = await beside(text)
  const check = (x: number, plain: number) =>
    checkKernels({
      ...m,
      javascript: { plain: () => plain },
      calls: { same: [[x]] },
    })
  for (const x of [NaN, Infinity, -Infinity])
    expect(check(x, x)).toEqual({ same: 0 })
  for (const [x, y] of [
    [NaN, 1],
    [1, NaN],
    [Infinity, 1],
    [1, Infinity],
    [Infinity, -Infinity],
  ])
    expect(() => check(x, y)).toThrow(/`same`, call 1: what it returns is/)
})

it('an array the JavaScript writes and the kernel doesn’t is a difference', async () => {
  const javascript = {
    scalePlain: (xs: any, out: any, k: number) => {
      const sum = scalePlain(xs, out, k)
      xs[1] = 7
      return sum
    },
  }
  expect(await whyNot({ javascript })).toMatch(/`xs\[1\]` is 2, and 7 in/)
})

it('one array given twice is still one array', async () => {
  const all: any = await given({})
  const xs = new Float32Array([1, 2, 3, 4])
  const seen: boolean[] = []
  checkKernels({
    ...all,
    javascript: {
      scalePlain: (a: any, b: any, k: number) => (
        seen.push(a === b), scalePlain(a, b, k)
      ),
    },
    calls: { scale: [[xs, xs, 2]] },
  })
  expect(seen).toEqual([true])
})

it('`compare` says what to compare, of both', async () => {
  const javascript = {
    scalePlain: (xs: any, out: any, k: number) => {
      scalePlain(xs, out, k)
      return -1
    },
  }
  const compare = {
    scale: ([, out]: any[], sum: number) => [out[1], Math.abs(sum) * 0],
  }
  checkKernels((await given({ javascript, compare })) as any)
  expect(
    await whyNot({
      compare: { scale: (_: any, sum: number) => [0, sum] },
      javascript,
    })
  ).toBe(
    '`scale`, call 1: number 1 of `compare` is 30, and -1 in `scalePlain`: 31 apart, and 0.001 is allowed'
  )
  expect(await whyNot({ compare: { scale: () => [] } })).toMatch(
    /nothing to compare/
  )
  let n = 0
  expect(
    await whyNot({ compare: { scale: () => Array(++n).fill(0) } })
  ).toMatch(/1 number.* 2 /)
})

it('what is missing fails, by name: nothing goes unchecked quietly', async () => {
  expect(await whyNot({ calls: {} })).toMatch(
    /`scale` is checked against `scalePlain`, and `calls` has none for it/
  )
  expect(await whyNot({ calls: { scale: [] } })).toMatch(
    /`calls` has none for it/
  )
  expect(await whyNot({ javascript: {} })).toMatch(
    /`scalePlain`.*`javascript` doesn't have it/
  )
  expect(await whyNot({ calls: { scale: [call()], scal: [] } })).toMatch(
    /`calls` has `scal`/
  )
  expect(await whyNot({ compare: { scal: () => [1] } })).toMatch(
    /`compare` has `scal`/
  )
  expect(await whyNot({ kernels: {} })).toMatch(/`kernels` has no `scale`/)
  const none = 'export function f(): f64 { return 1 }'
  expect(await whyNot({ calls: {} }, none)).toMatch(/no kernel .* `Checked</)
  expect(
    await whyNot({}, 'export function f(): Checked<void, typeof g, 0> {}')
  ).toMatch(/`calls` has `scale`/)
  const m = await beside('export function f(): Checked<void, typeof g, 0> {}')
  expect(() =>
    checkKernels({ ...m, javascript: { g: () => {} }, calls: { f: [[]] } })
  ).toThrow(/nothing to compare/)
})

it('a module that is old or missing fails: it isn’t what would be checked', async () => {
  const m: any = await given({})
  appendFileSync(m.file, '\n// a remark changes nothing')
  checkKernels(m)
  appendFileSync(m.file, '\nexport function two(): f64 { return 2 }')
  expect(() => checkKernels(m)).toThrow(
    /a\.wasm\.ts is not up to date: run tosijs-wasm/
  )
  rmSync(m.file.replace('.kernels.ts', '.wasm.ts'))
  expect(() => checkKernels(m)).toThrow(
    /a\.wasm\.ts is missing: run tosijs-wasm/
  )
  expect(await whyNot({ file: '/x/a.ts' })).toMatch(
    /has to end in \.kernels\.ts/
  )
})

it('exactly as far as is allowed is near enough, and any further isn’t', async () => {
  const m = await beside(
    `export function same(x: f64): Checked<f64, typeof plain, 2> { return x }`
  )
  const check = (...xs: number[]) =>
    checkKernels({
      ...m,
      javascript: { plain: () => 0 },
      calls: { same: xs.map((x) => [x]) },
    })
  expect(check(2)).toEqual({ same: 2 })
  expect(() => check(2.25)).toThrow(/2\.25 apart, and 2 is allowed/)
  // the largest of all the calls, wherever it was
  expect(check(1, -1.5, 0.5)).toEqual({ same: 1.5 })
})

it('`compare` has to give numbers', async () => {
  const compare = { scale: () => [undefined] }
  expect(await whyNot({ compare })).toMatch(
    /number 0 of `compare` is undefined/
  )
})

// Never run: `bun run typecheck` is the test.
export function whatTscRefuses(file: string) {
  const plain = (xs: Float32Array): number => xs[0]
  const kernels = { f: (xs: Float32Array): number => xs[0] }
  const javascript = { plain }
  checkKernels({ file, kernels, javascript, calls: { f: [[xs()]] } })
  // @ts-expect-error: not what the kernel takes
  checkKernels({ file, kernels, javascript, calls: { f: [[1]] } })
  // @ts-expect-error: no such kernel
  checkKernels({ file, kernels, javascript, calls: { g: [[xs()]] } })
  type Right = Checked<number, typeof plain, 0.1>
  // @ts-expect-error: the JavaScript returns something else
  type Wrong = Checked<number, () => string, 0.1>
  return [0 as Right, 0 as Wrong]
}
const xs = () => new Float32Array(1)
