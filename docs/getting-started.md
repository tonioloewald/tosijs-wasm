<!--{"title": "Getting started", "order": 5, "description": "Two kernels to edit and run in the page, each beside its JavaScript, and how to put one in your project."}-->

# Getting started

Here are two kernels, running in this page. Each stands beside the same function in JavaScript, with both times. Change
either and run it again.

## The smallest one: Fibonacci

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

const table = document.createElement('table')
preview.append(table)
for (const cells of [
  ['', 'kernel', 'JavaScript'],
  ...[10, 46, 47, 78].map((n) => [`fib(${n})`, fib(n), fibJS(n)]),
  ['ns a call', time(fib, 78), time(fibJS, 78)],
]) {
  const row = table.insertRow()
  for (const cell of cells) row.insertCell().textContent = cell.toLocaleString()
}
```

```css
.preview table {
  margin: 10px;
  border-collapse: collapse;
}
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

A pond of a hundred thousand cells or so. Eight times a frame, each moves according to the four round it. The kernel does four cells at a
time. Tap the water.

```js
import { load } from 'tosijs-wasm/demo'

const STEPS = 8 // a frame
const FADE = 0.996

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

preview.innerHTML = '<div class="bar"><button></button> <output></output></div><canvas></canvas>'
const [button, output, canvas] = ['button', 'output', 'canvas'].map((name) => preview.querySelector(name))

// Its edge stays still, and the cells between are a multiple of four.
const box = canvas.getBoundingClientRect()
const w = Math.max(16, Math.round(box.width / 4)) * 4 + 2
const h = Math.max(16, Math.round(box.height)) + 2
canvas.width = w
canvas.height = h

// The kernel's two are in its own memory, so that nothing is copied.
const room = space()
const pond = {
  kernel: [1, 2].map(() => room.buffer(Float32Array, w * h)),
  js: [1, 2].map(() => new Float32Array(w * h)),
}
const times = { kernel: [], js: [] }
let by = 'kernel'
const label = () => (button.textContent = by === 'kernel' ? 'Use JavaScript' : 'Use the kernel')
label()
button.addEventListener('click', () => {
  const next = by === 'kernel' ? 'js' : 'kernel'
  pond[next].forEach((water, i) => water.set(pond[by][i]))
  by = next
  label()
})

function drop(x, y, size = 12) {
  for (let dy = -size; dy <= size; dy++)
    for (let dx = -size; dx <= size; dx++) {
      const [i, j] = [Math.round(x) + dx, Math.round(y) + dy]
      const deep = 1 - Math.hypot(dx, dy) / size
      if (deep > 0 && i > 0 && j > 0 && i < w - 1 && j < h - 1)
        pond[by][0][j * w + i] -= 3 * deep * deep * (3 - 2 * deep) // no sharp edge
    }
}
canvas.addEventListener('pointerdown', (event) => {
  const { left, top, width, height } = canvas.getBoundingClientRect()
  drop(((event.clientX - left) / width) * w, ((event.clientY - top) / height) * h)
})

const context = canvas.getContext('2d')
const picture = context.createImageData(w, h)
const pixels = new Uint32Array(picture.data.buffer)
const average = (list) => list.reduce((a, b) => a + b, 0) / list.length // finer than a page's clock
let frames = 0
function frame() {
  if (!canvas.isConnected) return room.free()
  if (frames++ % 90 === 0) drop(Math.random() * w, Math.random() * h)
  const move = by === 'kernel' ? ripple : rippleJS
  const start = performance.now()
  for (let i = 0; i < STEPS; i++) {
    const [now, before] = pond[by]
    move(now, before, w, h, FADE)
    pond[by] = [before, now]
  }
  times[by].push(performance.now() - start)
  if (times[by].length > 60) times[by].shift()

  // light from the left: a slope towards it is bright
  const water = pond[by][0]
  for (let i = 1; i < water.length; i++) {
    const light = Math.max(-60, Math.min(90, (water[i] - water[i - 1]) * 500))
    pixels[i] = (255 << 24) | ((165 + light) << 16) | ((105 + light) << 8) | (60 + light)
  }
  context.putImageData(picture, 0, 0)
  if (frames % 15 === 0)
    output.textContent = [['kernel', 'Kernel'], ['js', 'JavaScript']]
      .filter(([key]) => times[key].length > 5)
      .map(([key, name]) => `${name}: ${average(times[key]).toFixed(2)} ms`)
      .join('\n')
  requestAnimationFrame(frame)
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
  align-items: center;
  gap: 12px;
  padding: 4px 10px;
}
.preview output {
  white-space: pre;
  font-size: 14px;
  line-height: 1.3;
  min-height: 2.6em; /* two lines, so that the picture keeps its size */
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
import type { f32, f64, i32 } from 'tosijs-wasm/kernel'
```

Run `npx tosijs-wasm`. It writes `fib.wasm.ts` beside it, which imports nothing. Commit both, and call it:

```typescript
import { fib } from './fib.wasm'

fib(10) // 55
```

Next: [what a kernel may contain](https://wasm.tosijs.net/kernels/), and [larger examples](https://wasm.tosijs.net/examples/).
