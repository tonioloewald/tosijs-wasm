<!--{"title": "Vector search", "parent": "Examples", "order": 2, "description": "The row of a table most like a query: a kernel against JavaScript, with the table kept in the kernel's memory and copied on every call."}-->

# Vector search

Which row of a table points most nearly the same way as the query? Every search by meaning asks that, and
spends its time here.

```js
import { load } from 'tosijs-wasm/demo'

// Change these and run it again: how many rows each table has, and how many numbers a row
// has (a multiple of eight). 384 and 1536 are common sizes for what a language model makes of a text.
const TABLES = [
  [10000, 128],
  [10000, 384],
  [2000, 1536],
]

const { search, space } = await load([
  {
    name: 'search',
    params: ['table: Float32Array', 'query: Float32Array', 'rows: i32', 'width: i32'],
    returnType: 'i32',
    body: `
      let best = -1
      let most = -2.0
      let q = 0.0
      for (let k = 0; k < width; k++) { q += query[k] * query[k] }
      for (let row = 0; row < rows; row++) {
        let dots = f32x4_splat(0.0)
        let squares = f32x4_splat(0.0)
        let dots2 = f32x4_splat(0.0)
        let squares2 = f32x4_splat(0.0)
        for (let k = 0; k < width; k += 8) {
          let at = (row * width + k) * 4
          let a = f32x4_load(table, at)
          let b = f32x4_load(table, at + 16)
          dots = f32x4_add(dots, f32x4_mul(a, f32x4_load(query, k * 4)))
          dots2 = f32x4_add(dots2, f32x4_mul(b, f32x4_load(query, k * 4 + 16)))
          squares = f32x4_add(squares, f32x4_mul(a, a))
          squares2 = f32x4_add(squares2, f32x4_mul(b, b))
        }
        let d = f32x4_add(dots, dots2)
        let s = f32x4_add(squares, squares2)
        let dot = f32x4_extract_lane(d, 0) + f32x4_extract_lane(d, 1)
          + f32x4_extract_lane(d, 2) + f32x4_extract_lane(d, 3)
        let square = q * (f32x4_extract_lane(s, 0) + f32x4_extract_lane(s, 1)
          + f32x4_extract_lane(s, 2) + f32x4_extract_lane(s, 3))
        let score = square > 0 ? dot / Math.sqrt(square) : -2.0
        if (score > most) { most = score
          best = row }
      }
      return best`,
  },
])

// The best JavaScript we have for it: four sums at once, so that none waits for the last.
function searchJS(table, query, rows, width) {
  let best = -1
  let most = -2
  let q = 0
  for (let k = 0; k < width; k++) q += query[k] * query[k]
  for (let row = 0; row < rows; row++) {
    let d0 = 0, d1 = 0, d2 = 0, d3 = 0
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0
    const at = row * width
    for (let k = 0; k < width; k += 4) {
      const a = table[at + k], b = table[at + k + 1]
      const c = table[at + k + 2], d = table[at + k + 3]
      d0 += a * query[k]
      d1 += b * query[k + 1]
      d2 += c * query[k + 2]
      d3 += d * query[k + 3]
      s0 += a * a
      s1 += b * b
      s2 += c * c
      s3 += d * d
    }
    const square = (s0 + s1 + s2 + s3) * q
    const score = square > 0 ? (d0 + d1 + d2 + d3) / Math.sqrt(square) : -2
    if (score > most) {
      most = score
      best = row
    }
  }
  return best
}

const button = document.createElement('button')
button.textContent = 'Measure'
const results = document.createElement('table')
preview.append(button, results)

// A column for each table, so that it fits a phone.
const names = ['Milliseconds', 'JavaScript', 'Kernel, copied', 'Kernel, kept', 'Same row']
const show = (cells, tag = 'td') =>
  cells.forEach((cell, i) => {
    const one = document.createElement(i ? tag : 'th')
    one.textContent = cell
    results.rows[i].append(one)
  })
// The middle of many runs, each long enough for a coarse clock.
const time = (job) => {
  const runs = []
  for (let i = 0; i < 9; i++) {
    let n = 0
    const start = performance.now()
    do {
      job()
      n++
    } while (performance.now() - start < 12)
    runs.push((performance.now() - start) / n)
  }
  return runs.sort((a, b) => a - b)[4]
}

button.addEventListener('click', async () => {
  button.disabled = true
  results.replaceChildren()
  for (const name of names) results.insertRow()
  show(names, 'th')
  for (const [rows, width] of TABLES) {
    await new Promise((done) => setTimeout(done, 30))
    if (!preview.isConnected) return
    const table = Float32Array.from({ length: rows * width }, () => Math.random() - 0.5)
    const query = Float32Array.from({ length: width }, () => Math.random() - 0.5)
    const js = time(() => searchJS(table, query, rows, width))
    const copied = time(() => search(table, query, rows, width))
    const room = space()
    room.keep(table)
    const kept = time(() => search(table, query, rows, width))
    const same = search(table, query, rows, width) === searchJS(table, query, rows, width)
    room.free()
    const against = (ms) => `${ms.toFixed(2)} (${(js / ms).toFixed(1)}×)`
    show([`${rows} × ${width}`, js.toFixed(2), against(copied), against(kept), same ? 'yes' : 'NO'])
  }
  button.disabled = false
})
```

```css
.preview button {
  margin: 10px;
}
.preview table {
  margin: 0 6px 10px;
  font-size: 14px;
  line-height: 1.3;
  border-collapse: collapse;
}
.preview th,
.preview td {
  padding: 5px 6px;
  text-align: right;
  border-bottom: 1px solid #8884;
}
```

## What to look at

- **Kept against copied.** `room.keep(table)` puts the table in the kernel's memory once. Without it, every
  search copies the whole table in first, and that takes about as long as the search.
- **One call for the whole table.** The loop over the rows is in the kernel. One call for each row would cross
  between JavaScript and WebAssembly 10,000 times.
- **The JavaScript is the best we have, not the plainest.** With one running sum instead of four it is slower,
  and the kernel would look better than it is.

The kernel reads eight numbers at a time, so `width` has to be a multiple of eight. Pad with zeros: they change
no score. It compares the query with every row, which is exact, and fine up to some hundreds of thousands of
rows.
