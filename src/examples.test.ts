/** The site's examples: each kernel against the JavaScript beside it on the page. */
import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { loadWith } from './kernels.probe'

/** What an example's code declares before `until`, where it starts to need a page. */
async function example(name: string, until: string, wanted: string[]) {
  const text = readFileSync(
    join(import.meta.dir, `../docs/examples/${name}.md`),
    'utf8'
  )
  const code = /```js\n([\s\S]*?)```/.exec(text)![1]
  const end = code.indexOf(until)
  expect(end).toBeGreaterThan(0)
  const body = code.slice(0, end).replace(/^import .*$/m, '')
  return new Function(
    'load',
    `return (async () => { ${body}; return { ${wanted} } })()`
  )((kernels: any[]) => loadWith(kernels.map((k) => ({ ...k, id: k.name }))))
}

let seed = 3
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647

it('vector search finds the row JavaScript finds', async () => {
  const { search, searchJS } = await example(
    'vector-search',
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

it('the starfield is the same picture, but for rounding', async () => {
  const { fly, flyJS } = await example('starfield', 'const STARS =', [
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
