<!--{"title": "Interference", "parent": "Examples", "order": 4, "description": "Rings from a few points, and the bands where they meet: a sine for each point in every pixel, four pixels at a time."}-->

# Interference

Rings go out from a few points. Where two crests meet it is bright, and where a crest meets a trough it is dark. **Drag a
point**, and choose who does the sums: every pixel takes a square root and a sine for each point, in every frame.

```html
<div class="bar"></div>
<canvas></canvas>
```

```js
import { load } from 'tosijs-wasm/demo'

const POINTS = 6
const MOST = 2000000 // pixels, on a very large screen

const { waves, space } = await load(`
import { sin4 } from 'tosijs-wasm/math.kernels'

// dark and light: red, green and blue
const RED = 24
const GREEN = 8
const BLUE = 44
const MORE_RED = 222
const MORE_GREEN = 190
const MORE_BLUE = 211
const OPAQUE = -16777216 // 0xff000000, as an i32

export const MEMORY = 32 * 1024 * 1024

/** Each pixel, from the waves of all the points together. "tight" is how many radians a wave turns in a pixel. */
export function waves(
  pixels: Int32Array, w: i32, h: i32,
  xs: Float32Array, ys: Float32Array, n: i32, tight: f32, time: f32
): void {
  const share = f32x4_splat(0.5 / n)
  let four = f32x4_replace_lane(f32x4_splat(0), 1, 1)
  four = f32x4_replace_lane(f32x4_replace_lane(four, 2, 2), 3, 3)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x += 4) {
      const across = f32x4_add(f32x4_splat(x), four)
      let all = f32x4_splat(0)
      for (let i = 0; i < n; i++) {
        const dx = f32x4_sub(across, f32x4_splat(xs[i]))
        const dy = f32x4_splat(y - ys[i])
        const far = f32x4_sqrt(f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dy, dy)))
        all = f32x4_add(all, sin4(f32x4_sub(f32x4_mul(far, f32x4_splat(tight)), f32x4_splat(time))))
      }
      const light = f32x4_add(f32x4_mul(all, share), f32x4_splat(0.5))
      i32x4_store(pixels, (y * w + x) * 4, colour(f32x4_mul(light, light)))
    }
}

function colour(light: f32x4): i32x4 {
  const red = part(light, RED, MORE_RED)
  const green = i32x4_shl(part(light, GREEN, MORE_GREEN), 8)
  const blue = i32x4_shl(part(light, BLUE, MORE_BLUE), 16)
  return i32x4_or(i32x4_or(red, green), i32x4_or(blue, i32x4_splat(OPAQUE)))
}
function part(light: f32x4, least: f32, more: f32): i32x4 {
  return i32x4_trunc_sat_f32x4(f32x4_add(f32x4_splat(least), f32x4_mul(light, f32x4_splat(more))))
}
`)

// As good as a single can hold, and over three times as fast as Math.sin
function quickSine(x) {
  const k = Math.floor(x * 0.3183098861837907 + 0.5)
  const r = x - k * Math.PI
  const z = r * r
  const s = r + r * z * (-0.16666659547506965 + z * (0.008333066164554082 +
    z * (-0.00019809596512528527 + z * 0.000002605765689184881)))
  return s * (1 - (k & 1) * 2)
}

// The same loop for each, so that each has its own sine built in
const inJS = (sine) => new Function('quickSine', `return (pixels, w, h, xs, ys, n, tight, time) => {
  const share = 0.5 / n
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let all = 0
      for (let i = 0; i < n; i++) {
        const dx = x - xs[i]
        const dy = y - ys[i]
        all += ${sine}(Math.sqrt(dx * dx + dy * dy) * tight - time)
      }
      const light = all * share + 0.5
      const s = light * light
      pixels[y * w + x] = 0xff000000 | ((44 + s * 211) << 16) | ((8 + s * 190) << 8) | (24 + s * 222)
    }
}`)(quickSine)
const ways = { Kernel: waves, JavaScript: inJS('quickSine'), 'With Math.sin': inJS('Math.sin') }

const bar = preview.querySelector('.bar')
let by = 'Kernel'
let times = []
for (const name of Object.keys(ways)) {
  const label = document.createElement('label')
  label.innerHTML = `<input type="radio" name="by"> ${name} <b>–</b> ms`
  const input = label.querySelector('input')
  input.checked = name === by
  input.addEventListener('change', () => {
    by = name
    times = []
  })
  ways[name].time = label.querySelector('b')
  bar.append(label)
}

const canvas = preview.querySelector('canvas')
const context = canvas.getContext('2d')
// where each point is, from 0 to 1
const points = Array.from({ length: POINTS }, (_, i) => ({
  x: 0.5 + 0.38 * Math.cos(i * 2.4 + 0.5),
  y: 0.5 + 0.38 * Math.sin(i * 2.4 + 0.5),
}))

const place = ({ clientX, clientY }) => {
  const { left, top, width, height } = canvas.getBoundingClientRect()
  return [(clientX - left) / width, (clientY - top) / height, width / height]
}
let held
canvas.addEventListener('pointerdown', (event) => {
  const [x, y, wide] = place(event)
  const far = (p) => Math.hypot((p.x - x) * wide, p.y - y)
  held = points.reduce((a, b) => (far(a) < far(b) ? a : b))
  Object.assign(held, { x, y })
  canvas.setPointerCapture(event.pointerId)
})
canvas.addEventListener('pointermove', (event) => {
  if (!held) return
  const [x, y] = place(event)
  Object.assign(held, { x, y })
})
for (const end of ['pointerup', 'pointercancel'])
  canvas.addEventListener(end, () => (held = undefined))

let w, h, picture, room, pixels, xs, ys
function frame(now) {
  if (!canvas.isConnected) return room?.free()
  requestAnimationFrame(frame)
  const { width, height } = canvas.getBoundingClientRect()
  if (!width || !height) return
  const fine = Math.min(window.devicePixelRatio, 2, Math.sqrt(MOST / (width * height)))
  const wide = Math.floor((width * fine) / 4) * 4 // four at a time
  const high = Math.floor(height * fine)
  if (wide !== w || high !== h) {
    canvas.width = w = wide
    canvas.height = h = high
    picture = new ImageData(w, h)
    // in the kernel's own memory, so that nothing is copied
    room?.free()
    room = space()
    pixels = room.buffer(Int32Array, w * h)
    xs = room.buffer(Float32Array, POINTS)
    ys = room.buffer(Float32Array, POINTS)
    times = []
  }
  points.forEach((p, i) => {
    xs[i] = p.x * w
    ys[i] = p.y * h
  })

  const start = performance.now()
  ways[by](pixels, w, h, xs, ys, POINTS, 0.35 / fine, (now / 250) % (Math.PI * 2))
  times.push(performance.now() - start)
  if (times.length === 20) {
    // an average, as one frame is too short for a page's clock
    ways[by].time.textContent = (times.reduce((a, b) => a + b) / 20).toFixed(1)
    times = []
  }
  new Int32Array(picture.data.buffer).set(pixels)
  context.putImageData(picture, 0, 0)
  // what to drag
  context.lineWidth = 1.5 * fine
  points.forEach((p, i) => {
    context.beginPath()
    context.arc(xs[i], ys[i], (p === held ? 11 : 7) * fine, 0, Math.PI * 2)
    context.strokeStyle = '#fff'
    context.fillStyle = '#5b2785aa'
    context.fill()
    context.stroke()
  })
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
  cursor: grab;
  touch-action: none;
}
```

- **`sin4` is from the library**: four sines at once, as close as singles go. [The others it has](https://wasm.tosijs.net/math/).
- **The JavaScript is fast too.** Its sine is the kernel's, one at a time. If you only need what a picture needs, it is a
  good swap for `Math.sin` even without a kernel.
- **The colours are made four at a time as well**, as whole numbers: an `i32x4` holds four pixels.
