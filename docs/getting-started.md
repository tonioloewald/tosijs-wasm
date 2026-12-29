<!--{"title": "Getting started", "order": 5, "description": "Two kernels to edit and run in the page, each beside its JavaScript, and how to put one in your project."}-->

# Getting started

Here are two kernels, running in this page. Each stands beside the same function in JavaScript, with both times. Change
either and run it again.

## The smallest one: Fibonacci

```html
<table>
  <tr><th>call</th><th>kernel</th><th>JavaScript</th></tr>
</table>
```

```js
import { load } from 'tosijs-wasm/demo'

// A file of kernels. In a project it is fib.kernels.ts; here it is compiled in the page.
const { fib } = await load(`
export function fib(n: i32): f64 {
  let a = 0.0
  let b = 1.0
  while (n-- > 0) {
    const next = a + b
    a = b
    b = next
  }
  return a
}
`)

function fibJS(n) {
  let a = 0
  let b = 1
  while (n-- > 0) {
    const next = a + b
    a = b
    b = next
  }
  return a
}

// The time of one call, in nanoseconds: a page's clock is too coarse for fewer.
const time = (f, n) => {
  let calls = 0
  const start = performance.now()
  while (performance.now() - start < 30) for (let i = 0; i < 1000; i++, calls++) f(n)
  return Math.round(((performance.now() - start) / calls) * 1e6)
}

const show = (...cells) => {
  const row = preview.querySelector('table').insertRow()
  for (const cell of cells) row.insertCell().textContent = cell.toLocaleString()
}
for (const n of [10, 46, 47, 78]) show(`fib(${n})`, fib(n), fibJS(n))
show('time, in ns', time(fib, 78), time(fibJS, 78))
```

```css
.preview table {
  margin: 10px;
  border-collapse: collapse;
}
.preview th,
.preview td {
  padding: 5px 10px;
  text-align: right;
  border-bottom: 1px solid #8884;
  font-variant-numeric: tabular-nums;
}
```

**There is nothing to win here, and that is worth knowing.** A call takes some tens of nanoseconds either way. A kernel
is for work that takes long enough to notice.

**Write `0` and `1` for `0.0` and `1.0`** in the kernel, and `fib(47)` goes wrong. A variable that only ever holds whole
numbers is an `i32`, and wraps round past 2,147,483,647. A point makes it an `f64`, JavaScript's own kind of
number. [What its numbers mean](https://wasm.tosijs.net/kernels/#what-its-numbers-mean) has the rest.

## One that earns its place: water

A pond of some hundred thousand cells. Four times a frame, each moves according to the four round it. The kernel does four cells at a
time. Tap the water, and make it full size: that is millions of cells, and still smooth.

```html
<div class="bar">
  <label><input type="checkbox" checked> Use the kernel</label>
  <span>Kernel: <b class="kernel">–</b> ms</span>
  <span>JavaScript: <b class="js">–</b> ms</span>
</div>
<canvas></canvas>
```

```js
import { load } from 'tosijs-wasm/demo'

const STEPS = 4 // a frame: more is faster water
const FADE = 0.996
const MOST = 6000000 // cells, on a very large screen
const LIGHT = 30 // degrees: 0 is from the left, 90 from the top

const { ripple, space } = await load(`
/** Moves the water once. What comes next is written over what was before. */
export function ripple(now: Float32Array, before: Float32Array, w: i32, h: i32, fade: f32): void {
  const keep = f32x4_splat(fade)
  const half = f32x4_splat(0.5)
  for (let y = 1; y < h - 1; y++) {
    const end = (y * w + w - 1) * 4
    for (let at = (y * w + 1) * 4; at < end; at += 16) {
      const beside = f32x4_add(f32x4_load(now, at - 4), f32x4_load(now, at + 4))
      const across = f32x4_add(f32x4_load(now, at - w * 4), f32x4_load(now, at + w * 4))
      const next = f32x4_sub(f32x4_mul(f32x4_add(beside, across), half), f32x4_load(before, at))
      f32x4_store(before, at, f32x4_mul(next, keep))
    }
  }
}
`)

function rippleJS(now, before, w, h, fade) {
  for (let y = 1; y < h - 1; y++) {
    const end = y * w + w - 1
    for (let i = y * w + 1; i < end; i++)
      before[i] = ((now[i - 1] + now[i + 1] + now[i - w] + now[i + w]) * 0.5 - before[i]) * fade
  }
}

const toggle = preview.querySelector('input')
const canvas = preview.querySelector('canvas')

let w, h, room, pond, picture, pixels
let by = 'kernel'
let times = []
toggle.addEventListener('change', () => {
  const next = toggle.checked ? 'kernel' : 'js'
  pond[next].forEach((water, i) => water.set(pond[by][i]))
  by = next
  times = []
})

// Makes the pond as large as its place in the page, and keeps the waves that are in it.
function fit() {
  const { width, height } = canvas.getBoundingClientRect()
  if (!width || !height) return
  const fine = Math.min(2, Math.sqrt(MOST / (width * height))) // cells to a pixel, each way
  // The edge stays still, and the cells between are a multiple of four.
  const wide = Math.max(4, Math.floor((width * fine) / 4)) * 4 + 2
  const high = Math.max(16, Math.floor(height * fine)) + 2
  if (wide === w && high === h) return

  const old = pond?.[by].map((water) => water.slice())
  const [oldW, oldH] = [w, h]
  canvas.width = w = wide
  canvas.height = h = high
  room?.free()
  room = space()
  pond = {
    // in the kernel's own memory, so that nothing is copied
    kernel: [1, 2].map(() => room.buffer(Float32Array, w * h)),
    js: [1, 2].map(() => new Float32Array(w * h)),
  }
  old?.forEach((water, i) => {
    for (let y = 0; y < Math.min(h, oldH) - 1; y++)
      pond[by][i].set(water.subarray(y * oldW, y * oldW + Math.min(w, oldW) - 1), y * w)
  })
  picture = new ImageData(w, h)
  pixels = new Int32Array(picture.data.buffer).fill(STILL)
  times = []
  for (const time of preview.querySelectorAll('b')) time.textContent = '–'
}

function drop(x, y, size = 24) {
  for (let dy = -size; dy <= size; dy++)
    for (let dx = -size; dx <= size; dx++) {
      const [i, j] = [Math.round(x) + dx, Math.round(y) + dy]
      const deep = 1 - Math.hypot(dx, dy) / size
      if (deep > 0 && i > 0 && j > 0 && i < w - 1 && j < h - 1)
        pond[by][0][j * w + i] -= 3 * deep * deep * (3 - 2 * deep) // no sharp edge
    }
}
canvas.addEventListener('pointerdown', (event) => {
  if (!pond) return
  const { left, top, width, height } = canvas.getBoundingClientRect()
  drop(((event.clientX - left) / width) * w, ((event.clientY - top) / height) * h)
})

const context = canvas.getContext('2d')
const STILL = 0xffa03069 | 0 // our purple: opaque, blue, green, red
const LIGHTER = 0x010101 // one more of each colour
const across = Math.cos((LIGHT * Math.PI) / 180) * 1000
const down = Math.sin((LIGHT * Math.PI) / 180) * 1000
let frames = 0
let last = 0
function frame(now) {
  if (!canvas.isConnected) return room?.free()
  requestAnimationFrame(frame)
  if (now - last < 12) return // a fast screen would hurry the water
  last = now
  fit()
  if (!pond) return
  // The larger the pond, the more it rains.
  if (frames++ % Math.ceil(8e7 / (w * h)) === 0) drop(Math.random() * w, Math.random() * h)
  const move = by === 'kernel' ? ripple : rippleJS
  const start = performance.now()
  for (let i = 0; i < STEPS; i++) {
    const [now, before] = pond[by]
    move(now, before, w, h, FADE)
    pond[by] = [before, now]
  }
  times.push(performance.now() - start)
  if (times.length === 30) {
    // an average, as one frame is too short for a page's clock
    const average = times.reduce((a, b) => a + b) / times.length
    preview.querySelector('.' + by).textContent = average.toFixed(2)
    times = []
  }

  // A slope towards the light is bright.
  const water = pond[by][0]
  for (let i = w; i < water.length; i++) {
    const slope = (water[i] - water[i - 1]) * across + (water[i] - water[i - w]) * down
    const light = Math.max(-45, Math.min(90, slope))
    pixels[i] = STILL + Math.trunc(light) * LIGHTER
  }
  context.putImageData(picture, 0, 0)
}
requestAnimationFrame(frame)
```

```css
.preview {
  display: flex;
  flex-direction: column;
  padding: 0;
}
.preview .bar {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  padding: 8px 10px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.preview canvas {
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  cursor: pointer;
  touch-action: manipulation;
}
```

- **It is the same line of arithmetic**, with `f32x4_add` for `+`. An offset is in bytes, so the cell to the left is at
  `at - 4`, and the one above at `at - w * 4`.
- **`room.buffer` makes the arrays in the kernel's memory.** Ordinary arrays work too, but each call would copy the
  whole pond in and out.

## Put one in your project

```sh
npm install --save-dev tosijs-wasm
```

Save a kernel from above as `fib.kernels.ts`, with this as its first line, so that your editor knows the types and the
`f32x4_*` operations:

```typescript
import type { f64, i32 } from 'tosijs-wasm/kernel' // the types it uses
```

Put `tosijs-wasm --watch --` in front of your dev server in `package.json`, whichever that is:

```json
"dev": "tosijs-wasm --watch -- vite"
```

Whenever you save the kernels, it writes `fib.wasm.ts` beside them, which imports nothing. (`npx tosijs-wasm` does it once.)
Commit both, and call it:

```typescript
import { fib } from './fib.wasm'

fib(10) // 55
```

Next: [what a kernel may contain](https://wasm.tosijs.net/kernels/), and [larger examples](https://wasm.tosijs.net/examples/).
