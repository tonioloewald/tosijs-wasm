// node check.mjs <dir> <task>: prints one line of JSON
import { TASKS } from './tasks.mjs'
import { pathToFileURL } from 'node:url'
const [dir, id] = process.argv.slice(2)
const plain = await import(
  'data:text/javascript,' + encodeURIComponent(TASKS[id].js)
)
let seed = 7
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const F = (n, f = () => rnd() * 2 - 1) => Float32Array.from({ length: n }, f)
const say = (o) => {
  console.log('RESULT' + JSON.stringify(o))
  process.exit(0)
}
const wrong = (what) => say({ outcome: 'wrong', what })
try {
  const s = await import(pathToFileURL(dir + '/solution.js'))
  if (id === 'search') {
    const dot = (t, d, r, q) => {
      let a = 0
      for (let i = 0; i < d; i++) a += t[r * d + i] * q[i]
      return a
    }
    const good = (t, d, q, got, what) => {
      const w = plain.createSearch(t, d).find(q)
      if (
        got !== w &&
        !(
          Number.isInteger(got) &&
          got >= 0 &&
          got * d < t.length &&
          Math.abs(dot(t, d, got, q) - dot(t, d, w, q)) < 1e-4
        )
      )
        wrong(`${what}: find gives ${got}, and the JavaScript gives ${w}`)
    }
    for (const [rows, d] of [
      [1, 1],
      [5, 3],
      [50, 4],
      [100, 7],
      [300, 128],
      [1000, 37],
      [10000, 384],
    ]) {
      const t = F(rows * d),
        x = s.createSearch(t, d)
      for (let k = 0; k < 4; k++) {
        const q = F(d)
        good(t, d, q, x.find(q), `${rows} rows of ${d}`)
      }
      x.dispose()
    }
    {
      const t = Float32Array.from([1, 2, 3, 1, 2, 3, 0, 0, 0]),
        x = s.createSearch(t, 3),
        q = F(3, () => 1)
      if (x.find(q) !== 0)
        wrong(
          'two equal rows: find gives ' +
            x.find(q) +
            ', and the JavaScript gives 0'
        )
      const n = F(3, () => -1)
      if (x.find(n) !== 2)
        wrong(
          'all but the last row negative: find gives ' +
            x.find(n) +
            ', and the JavaScript gives 2'
        )
      x.dispose()
    }
    const three = [
      [10000, 384],
      [9000, 300],
      [200, 5],
    ].map(([r, d]) => ({ d, t: F(r * d) }))
    for (const o of three) o.x = s.createSearch(o.t, o.d)
    for (let k = 0; k < 9; k++) {
      const o = three[k % 3],
        q = F(o.d)
      good(o.t, o.d, q, o.x.find(q), 'three searches at the same time')
    }
    three[1].x.dispose()
    {
      const o = three[0],
        q = F(o.d)
      good(o.t, o.d, q, o.x.find(q), 'after another search was disposed')
    }
    three[0].x.dispose()
    three[2].x.dispose()
    const t = F(3840000),
      q = F(384)
    for (let k = 0; k < 300; k++) {
      const x = s.createSearch(t, 384)
      if (k % 50 === 0)
        good(
          t,
          384,
          q,
          x.find(q),
          `search number ${k + 1}, the others disposed`
        )
      x.dispose()
    }
  } else if (id === 'blur') {
    for (const [w, h, n] of [
      [8, 8, 1],
      [1, 1, 3],
      [1, 9, 2],
      [9, 1, 2],
      [2, 2, 1],
      [5, 7, 0],
      [33, 17, 5],
      [1024, 1024, 3],
      [64, 100, 4],
      [3, 3, 1],
    ]) {
      const g = F(w * h, () => rnd() * 100),
        a = g.slice(),
        b = g.slice()
      s.blur(a, w, h, n)
      plain.blur(b, w, h, n)
      for (let i = 0; i < b.length; i++)
        if (!(Math.abs(a[i] - b[i]) < 1e-2))
          wrong(
            `${w} by ${h}, ${n} passes: cell ${i} is ${a[i]}, and in JavaScript ${b[i]}`
          )
    }
    const g = F(1024 * 1024)
    for (let k = 0; k < 60; k++) s.blur(g, 1024, 1024, 1)
  } else if (id === 'hash') {
    const I = (n, f) => Int32Array.from({ length: n }, f),
      any = () => Math.floor(rnd() * 2 ** 32) - 2 ** 31
    const datas = [
      [1, 2, 3],
      [0],
      [-1],
      [2147483647, 2147483647, 2147483647],
      [-2147483648, -2147483648],
    ]
      .map((x) => Int32Array.from(x))
      .concat([I(1000, any), I(1e6, any), I(1e6, () => 2147483647), I(17, any)])
    for (const d of datas) {
      for (const sd of [0, 1, 2147483647, 2147483648, 4294967295]) {
        const [g, w] = [s.fingerprint(d, sd), plain.fingerprint(d, sd)]
        if (!Object.is(g, w))
          wrong(
            `fingerprint of ${d.length} numbers (${[
              ...d.slice(0, 3),
            ]}…) with seed ${sd} gives ${g}, and in JavaScript ${w}`
          )
      }
      const [g, w] = [s.mean(d), plain.mean(d)]
      if (g !== w)
        wrong(
          `mean of ${d.length} numbers (${[
            ...d.slice(0, 3),
          ]}…) gives ${g}, and in JavaScript ${w}`
        )
    }
    const e = new Int32Array(0)
    if (s.fingerprint(e, 5) !== plain.fingerprint(e, 5))
      wrong(
        'fingerprint of an empty array gives ' +
          s.fingerprint(e, 5) +
          ', and in JavaScript ' +
          plain.fingerprint(e, 5)
      )
  } else {
    for (const n of [
      0, 1, 2, 3, 4, 5, 7, 8, 15, 16, 17, 1000, 1023, 65537, 1000003,
    ]) {
      const x = F(n),
        g = s.sumOfSquares(x),
        w = plain.sumOfSquares(x)
      if (!(Math.abs(g - w) <= 1e-4 * w))
        wrong(`${n} numbers: gives ${g}, and in JavaScript ${w}`)
    }
    const x = F(1e6)
    for (let k = 0; k < 300; k++) s.sumOfSquares(x)
  }
  say({ outcome: 'right' })
} catch (e) {
  say({
    outcome: 'throws',
    what: String(e?.stack ?? e)
      .split('\n')
      .slice(0, 6)
      .join('\n')
      .replaceAll(process.cwd(), ''),
  })
}
