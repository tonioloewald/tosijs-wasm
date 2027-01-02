/** The site's examples: each kernel against the JavaScript beside it on the page. */
import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadFile } from './kernels.probe'

/** What an example's code declares before `until`, where it starts to need a page. */
async function example(
  name: string,
  until: string,
  wanted: string[],
  which = 0
) {
  const text = readFileSync(join(import.meta.dir, `../docs/${name}.md`), 'utf8')
  const code = [...text.matchAll(/```js\n([\s\S]*?)```/g)][which][1]
  const end = code.indexOf(until)
  expect(end).toBeGreaterThan(0)
  const body = code.slice(0, end).replace(/^import .*$/m, '')
  return new Function(
    'load',
    `return (async () => { ${body}; return { ${wanted} } })()`
  )(loadFile)
}

let seed = 3
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647

it('vector search finds the row JavaScript finds', async () => {
  const { search, searchJS } = await example(
    'examples/vector-search',
    'const button =',
    ['search', 'searchJS']
  )
  const [rows, width] = [200, 64]
  for (let i = 0; i < 20; i++) {
    const table = Float32Array.from(
      { length: rows * width },
      () => random() - 0.5
    )
    const query = Float32Array.from({ length: width }, () => random() - 0.5)
    table.fill(0, 0, width) // a row with no direction never wins
    expect(search(table, query, rows, width)).toBe(
      searchJS(table, query, rows, width)
    )
    const at = Math.floor(random() * rows)
    table.set(query, at * width)
    expect(search(table, query, rows, width)).toBe(at)
  }
})

it('which are under the limit: the kernel lists what JavaScript lists', async () => {
  const { under, withIf, withoutIf, LIMITS } = await example(
    'worked-examples',
    'const button =',
    ['under', 'withIf', 'withoutIf', 'LIMITS']
  )
  // the page's own, as it gives them: one that a single can't hold is another number in the kernel
  for (const n of [0, 1, 3, 4, 7, 1000, 1003])
    for (const limit of [-1, 0, 2, ...LIMITS]) {
      const xs = Float32Array.from({ length: n }, (_, i) =>
        i % 50 === 7 ? NaN : i % 50 === 9 ? Math.fround(limit) : random()
      )
      const lists = [under, withIf, withoutIf].map((f) => {
        const list = new Int32Array(n)
        return [...list.subarray(0, f(xs, n, limit, list))]
      })
      const want = [...xs.keys()].filter((i) => xs[i] < limit)
      for (const list of lists) expect(list).toEqual(want)
    }
})

it('the starfield is the same picture, but for rounding', async () => {
  const { fly, flyJS } = await example('examples/starfield', 'const room =', [
    'fly',
    'flyJS',
  ])
  const [n, width, height] = [20_000, 320, 160]
  const make = () =>
    Float32Array.from({ length: n }, () => random() * 2000 - 1000)
  const stars = [make(), make(), make().map((z) => 1 + (z + 1000) * 0.499)]
  const mine = [...stars.map((s) => s.slice()), new Int32Array(width * height)]
  const theirs = [
    ...stars.map((s) => s.slice()),
    new Int32Array(width * height),
  ]
  for (let i = 0; i < 40; i++)
    for (const [f, [x, y, z, pixels]] of [
      [fly, mine],
      [flyJS, theirs],
    ] as const) {
      pixels.fill(-16777216)
      f(x, y, z, n, 9, -7, 30, pixels, width, height)
    }
  for (const k of [0, 1, 2])
    mine[k].forEach((x, i) => {
      if (Math.abs(x - theirs[k][i]) > 0.01)
        throw new Error(`star ${i}: ${x}, not ${theirs[k][i]}`)
    })
  const lit = theirs[3].filter((p) => p !== -16777216).length
  const other = mine[3].filter((p, i) => p !== theirs[3][i]).length
  expect(lit).toBeGreaterThan(500)
  expect(other / lit).toBeLessThan(0.02)
})

it('fib is JavaScript\u2019s, and wraps as the page says when it is made whole', async () => {
  const { fib, fibJS } = await example('getting-started', '// The time of', [
    'fib',
    'fibJS',
  ])
  for (let n = -1; n < 1500; n++) expect(fib(n)).toBe(fibJS(n))
  const page = readFileSync(
    join(import.meta.dir, '../docs/getting-started.md'),
    'utf8'
  )
  const file = /load\(`([\s\S]*?)`\)/.exec(page)![1]
  const whole = await loadFile(file.replace('0.0', '0').replace('1.0', '1'))
  expect(whole.fib(46)).toBe(fibJS(46))
  expect(whole.fib(47)).toBeLessThan(0)
})

it('the water moves as JavaScript moves it', async () => {
  const { ripple, rippleJS } = await example(
    'getting-started',
    'const toggle =',
    ['ripple', 'rippleJS'],
    1
  )
  const [w, h] = [22, 9]
  const start = Float32Array.from({ length: w * h }, () => random() - 0.5)
  let [a, b] = [start.slice(), new Float32Array(w * h)]
  let [c, d] = [start.slice(), new Float32Array(w * h)]
  for (let i = 0; i < 50; i++) {
    ripple(a, b, w, h, 0.996)
    rippleJS(c, d, w, h, 0.996)
    ;[a, b, c, d] = [b, a, d, c]
  }
  expect(c.some((x) => Math.abs(x) > 0.01)).toBe(true)
  a.forEach((x, i) => expect(Math.abs(x - c[i])).toBeLessThan(1e-4))
})

it('the galaxies move as JavaScript moves them', async () => {
  const { step, stepJS } = await example(
    'examples/galaxies',
    'const canvas =',
    ['step', 'stepJS']
  )
  const n = 40
  const start = Array.from({ length: 7 }, (_, k) =>
    Float32Array.from({ length: n }, () =>
      k === 6 ? random() * 50 : random() * 40 - 20
    )
  )
  const mine = start.map((values) => values.slice())
  const theirs = start.map((values) => values.slice())
  for (let i = 0; i < 20; i++) {
    step(...mine, n, 0.01, 6)
    stepJS(...theirs, n, 0.01, 6)
  }
  theirs.forEach((values, k) =>
    values.forEach((value, i) =>
      expect(Math.abs(mine[k][i] - value)).toBeLessThan(1e-3)
    )
  )
  // they did pull: with no pull each would have gone straight on
  expect(
    theirs[0].some(
      (x, i) => Math.abs(x - start[0][i] - start[3][i] * 0.2) > 0.01
    )
  ).toBe(true)
})

it('interference is the same picture, whichever sine it is made of', async () => {
  const { ways } = await example('examples/interference', 'const bar =', [
    'ways',
  ])
  const [w, h, n] = [64, 48, 5]
  const xs = Float32Array.from({ length: n }, () => random() * w)
  const ys = Float32Array.from({ length: n }, () => random() * h)
  const pictures = Object.values<any>(ways).map((draw) => {
    const pixels = new Int32Array(w * h)
    draw(pixels, w, h, xs, ys, n, 0.35, 2.5)
    return [...new Uint8Array(pixels.buffer)]
  })
  expect(new Set(pictures[2]).size).toBeGreaterThan(100)
  for (const picture of pictures.slice(0, 2))
    picture.forEach((part, i) => {
      if (Math.abs(part - pictures[2][i]) > 1)
        expect(part, `${i}`).toBe(pictures[2][i])
    })
})

it('the quick sine of both pages is as close as the library’s sin4', () => {
  for (const page of ['math', 'examples/interference']) {
    const text = readFileSync(
      join(import.meta.dir, `../docs/${page}.md`),
      'utf8'
    )
    const [code] = text.match(/function quickSine[\s\S]*?\n}/)!
    const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(code)
    const quickSine = new Function(`${js}; return quickSine`)()
    for (const top of [4, 1e5, 1e9])
      for (let i = 0; i < 20_000; i++) {
        const x = (random() * 2 - 1) * top
        const off = Math.abs(Math.fround(quickSine(x)) - Math.sin(x))
        if (off > 1.3e-7) expect(off, `${page}: sine of ${x}`).toBe(0)
      }
  }
})

/** A function from the JavaScript on the math page. */
function onMathPage(name: string): (...xs: number[]) => number {
  const text = readFileSync(join(import.meta.dir, '../docs/math.md'), 'utf8')
  const all = [...text.matchAll(/```typescript\n([\s\S]*?)```/g)]
  const [, code] = all.find(([, code]) => code.includes(`function ${name}(`))!
  const js = new Bun.Transpiler({ loader: 'ts' }).transformSync(code)
  return new Function(`${js}; return ${name}`)()
}

it('the angles and the tangent on the math page are as close as it says', () => {
  const [angle, arcCosine, tangent] = [
    'quickAngle',
    'quickArcCosine',
    'quickTangent',
  ].map(onMathPage)
  const near = (got: number, want: number, most: number, what: string) => {
    if (!(Math.abs(got - want) < most)) expect(got, what).toBe(want)
  }
  const any = () => (random() < 0.5 ? -1 : 1) * 2 ** (random() * 40 - 20)
  // along both axes too, and to both ends
  const ends = [0, 1, -1, 3e38, -3e38, 1e-38, -1e-38]
  const points = ends.flatMap((y) => ends.map((x) => [y, x]))
  for (let i = 0; i < 50_000; i++) points.push([any(), any()])
  for (const [y, x] of points)
    if (x || y) near(angle(y, x), Math.atan2(y, x), 1e-7, `of ${x}, ${y}`)
  expect(angle(0, 0)).toBeNaN()
  for (const x of [0, 1, -1]) near(arcCosine(x), Math.acos(x), 1e-7, `${x}`)
  expect(arcCosine(1.0001)).toBeNaN()
  for (let i = 0; i < 50_000; i++) {
    const x = random() * 2 - 1
    near(arcCosine(x), Math.acos(x), 1e-7, `arc cosine of ${x}`)
    near(Math.PI / 2 - arcCosine(x), Math.asin(x), 1e-7, `arc sine of ${x}`)
    const turn = Math.fround((random() * 2 - 1) * [4, 1e3, 1e5][i % 3])
    near(tangent(turn) / Math.tan(turn), 1, 1e-7, `tangent of ${turn}`)
  }
  // the singles nearest to the end of each quarter turn, where it goes wrong first, and a double
  for (let k = 1; k * (Math.PI / 2) < 1e6; k++) {
    const end = Math.fround(k * (Math.PI / 2))
    near(tangent(end) / Math.tan(end), 1, 1e-7, `tangent of ${end}`)
  }
  near(
    tangent(Math.PI / 2) / Math.tan(Math.PI / 2),
    1,
    1e-7,
    'tangent of π / 2'
  )
})

it('the power and the sine from tables on the math page are as close as it says', () => {
  const quickPower = onMathPage('quickPower')
  const tableSine = onMathPage('tableSine')
  // what no single holds is 0 or Infinity, and not NaN
  for (const x of [0.001, 0.1, 0.3, 0.99, 1, 1.5, 10, 3e38])
    for (const y of [-1000, -400, -90, 0, 90, 400, 1000]) {
      const [got, want] = [quickPower(x, y), Math.fround(x) ** y].map(
        Math.fround
      )
      const near = Math.abs(got / want - 1) < 1e-6
      if (!near) expect(got, `${x} to the power ${y}`).toBe(want)
    }
  for (let i = 0; i < 50_000; i++) {
    const x = Math.fround(
      [
        random() * 10 + 1e-3,
        2 ** (random() * 250 - 125),
        1 + (random() - 0.5) * 2 ** (random() * -20),
      ][i % 3]
    )
    const most = Math.min(1000, 126 / Math.abs(Math.log2(x)))
    const y = (random() * 2 - 1) * most
    const off = Math.abs(quickPower(x, y) / x ** y - 1)
    // half of a single's last bit is from 0.00000003 to 0.00000006
    if (off > 1e-9) expect(off, `${x} to the power ${y}`).toBe(0)

    const angle = (random() * 2 - 1) * 1e5
    const far = Math.abs(tableSine(angle) - Math.sin(angle))
    if (far > 4e-7) expect(far, `sine of ${angle}`).toBe(0)
  }
})

it('the arms of the sea anemone are where JavaScript puts them', async () => {
  const { sway, swayJS, grow, sizes, constants } = await example(
    'examples/anemone',
    '// ---- The page',
    [
      'sway',
      'swayJS',
      'grow',
      'sizes',
      'constants: [JOINTS, POSES, LONG, THINNER]',
    ]
  )
  const arms = 20
  const of = Object.fromEntries(
    Object.entries<number>(sizes(arms)).map(([name, length]) => [
      name,
      new Float32Array(length),
    ])
  )
  grow(arms, of)
  for (const time of [0, 1.3, 2.99, 777.7]) {
    const [kernel, js] = [sway, swayJS].map((move) => {
      const world = new Float32Array(of.world.length)
      move(
        ...[of.poses, of.roots, of.starts, of.turns, world, arms],
        ...[...constants, Math.fround(time)]
      )
      return world
    })
    expect(js.every((x: number) => Math.abs(x) < 20)).toBe(true)
    kernel.forEach((x: number, i: number) => {
      // a start and a time of hundreds leave a single few digits for the part of a pose
      if (!(Math.abs(x - js[i]) < 1e-5 * (1 + time)))
        expect(x, `number ${i} at ${time}`).toBe(js[i])
    })
  }
})
