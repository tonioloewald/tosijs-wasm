const { chromium } = await import(process.env.PW) // playwright-core's index.mjs
import { TASKS } from './tasks.mjs'
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs'
const G = import.meta.dir,
  types = { js: 'text/javascript', wasm: 'application/wasm', html: 'text/html' }
const srv = Bun.serve({
  port: 0,
  hostname: '127.0.0.1',
  fetch(r) {
    const p = new URL(r.url).pathname
    if (p === '/')
      return new Response('<!doctype html>', {
        headers: { 'content-type': 'text/html' },
      })
    if (p.startsWith('/plain/'))
      return new Response(TASKS[p.slice(7, -3)].js, {
        headers: { 'content-type': types.js },
      })
    const f = G + p
    return existsSync(f)
      ? new Response(Bun.file(f), {
          headers: {
            'content-type': types[p.split('.').pop()] ?? 'text/plain',
          },
        })
      : new Response('', { status: 404 })
  },
})
const last = {}
for (const r of [1, 2, 3])
  if (existsSync(`answers/r${r}/results.json`))
    for (const x of JSON.parse(readFileSync(`answers/r${r}/results.json`)))
      if (x.outcome === 'right')
        last[x.name] ??= `/answers/r${r}/${x.name}/solution.js`
const b = await chromium.launch({ channel: 'chrome', headless: true }),
  out = {}
const names = [
  ...Object.keys(TASKS).map((t) => ['plain-' + t, `/plain/${t}.js`]),
  ...Object.entries(last),
].sort((x, y) => (Bun.hash(x[0]) < Bun.hash(y[0]) ? -1 : 1))
for (const round of [0, 1])
  for (const [name, url] of names) {
    const page = await b.newPage()
    await page.goto(`http://localhost:${srv.port}/`)
    const ms = await page
      .evaluate(
        async ([url, id]) => {
          const s = await import(url),
            F = (n) =>
              Float32Array.from({ length: n }, () => Math.random() * 2 - 1)
          let f
          if (id === 'search') {
            const x = s.createSearch(F(3840000), 384),
              q = F(384)
            f = () => x.find(q)
          }
          if (id === 'blur') {
            const g = F(512 * 512)
            f = () => s.blur(g, 512, 512, 4)
          }
          if (id === 'hash') {
            const d = Int32Array.from(
              { length: 1e6 },
              () => (Math.random() * 2 ** 32) | 0
            )
            f = () => s.fingerprint(d, 7) + s.mean(d)
          }
          if (id === 'squares') {
            const x = F(1e6)
            f = () => s.sumOfSquares(x)
          }
          for (const e = performance.now() + 60; performance.now() < e; ) f()
          const t = []
          for (
            const e = performance.now() + 120;
            performance.now() < e || t.length < 3;

          ) {
            const a = performance.now()
            f()
            f()
            t.push((performance.now() - a) / 2)
          }
          return t.sort((a, b) => a - b)[t.length >> 1]
        },
        [url, name.split('-')[1]]
      )
      .catch((e) => String(e).slice(0, 200))
    ;(out[name] ??= []).push(ms)
    await page.close()
  }
await b.close()
srv.stop(true)
writeFileSync('times.json', JSON.stringify(out, null, 1))
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1]
for (const [n, t] of Object.entries(out))
  if (t.some((x) => typeof x !== 'number')) console.log(n, t)
for (const id in TASKS)
  for (const g of [
    `plain-${id}`,
    ...['a', 'b'].flatMap((t) =>
      ['opus', 'haiku'].map((m) => `${t}-${id}-${m}`)
    ),
  ]) {
    const v = Object.entries(out)
      .filter(([n]) => n.startsWith(g))
      .map(([, t]) => Math.min(...t.filter((x) => typeof x === 'number')))
    console.log(
      g.padEnd(18),
      'median',
      med(v).toFixed(2),
      ' ',
      v.map((x) => x.toFixed(2)).join(' ')
    )
  }
process.exit(0)
