<!--{"title": "Colliding galaxies", "parent": "Examples", "order": 3, "description": "Two galaxies meet, and every star pulls on every other: 36 million pulls a frame, by a kernel or by JavaScript."}-->

# Colliding galaxies

Two galaxies meet. Every star pulls on every other one, as in life, so 6,000 stars are 36 million pulls on each
frame. It starts with as many as your
device can take, up to 10,000. Drag to look from another side.

```html
<div class="bar">
  <label><input type="checkbox" checked> Use the kernel</label>
  <span>Kernel: <b class="kernel">–</b> ms</span>
  <span>JavaScript: <b class="js">–</b> ms</span>
</div>
<div class="bar">
  <label>Stars <input type="range" min="1000" max="16000" step="1000" value="2000"> <b class="count"></b></label>
  <button>Again</button>
</div>
<div class="sky"><canvas></canvas></div>
```

```js
import { load } from 'tosijs-wasm/demo'

// Change these and run it again.
const DT = 0.04 // how much time a frame is
const SOFT = 6 // keeps two stars that almost touch from flinging each other away
const CORE = 10000 // the mass in the middle of a galaxy
const DISC = 3000 // and of all its stars together
const COLOURS = ['#ffb36b', '#a97bff']

const { step, space } = await load(`
/** Pulls every star towards every other, then moves them all. */
export function step(
  x: Float32Array, y: Float32Array, z: Float32Array,
  vx: Float32Array, vy: Float32Array, vz: Float32Array,
  mass: Float32Array, n: i32, dt: f32, soft: f32
): void {
  const near = f32x4_splat(soft)
  for (let i = 0; i < n; i++) {
    const xi = f32x4_splat(x[i])
    const yi = f32x4_splat(y[i])
    const zi = f32x4_splat(z[i])
    let ax = f32x4_splat(0)
    let ay = f32x4_splat(0)
    let az = f32x4_splat(0)
    for (let at = 0; at < n * 4; at += 16) {
      const dx = f32x4_sub(f32x4_load(x, at), xi)
      const dy = f32x4_sub(f32x4_load(y, at), yi)
      const dz = f32x4_sub(f32x4_load(z, at), zi)
      const d = f32x4_add(f32x4_add(f32x4_mul(dx, dx), f32x4_mul(dy, dy)), f32x4_add(f32x4_mul(dz, dz), near))
      const pull = f32x4_div(f32x4_load(mass, at), f32x4_mul(d, f32x4_sqrt(d)))
      ax = f32x4_add(ax, f32x4_mul(dx, pull))
      ay = f32x4_add(ay, f32x4_mul(dy, pull))
      az = f32x4_add(az, f32x4_mul(dz, pull))
    }
    vx[i] += (f32x4_extract_lane(ax, 0) + f32x4_extract_lane(ax, 1) + f32x4_extract_lane(ax, 2) + f32x4_extract_lane(ax, 3)) * dt
    vy[i] += (f32x4_extract_lane(ay, 0) + f32x4_extract_lane(ay, 1) + f32x4_extract_lane(ay, 2) + f32x4_extract_lane(ay, 3)) * dt
    vz[i] += (f32x4_extract_lane(az, 0) + f32x4_extract_lane(az, 1) + f32x4_extract_lane(az, 2) + f32x4_extract_lane(az, 3)) * dt
  }
  for (let i = 0; i < n; i++) {
    x[i] += vx[i] * dt
    y[i] += vy[i] * dt
    z[i] += vz[i] * dt
  }
}
`)

// The best JavaScript we have: it works out each pair once, for both of its stars.
function stepJS(x, y, z, vx, vy, vz, mass, n, dt, soft) {
  for (let i = 0; i < n; i++) {
    const xi = x[i], yi = y[i], zi = z[i], mine = mass[i] * dt
    let ax = 0, ay = 0, az = 0
    for (let j = i + 1; j < n; j++) {
      const dx = x[j] - xi, dy = y[j] - yi, dz = z[j] - zi
      const d = dx * dx + dy * dy + dz * dz + soft
      const near = 1 / (d * Math.sqrt(d))
      const here = mass[j] * near, there = mine * near
      ax += dx * here
      ay += dy * here
      az += dz * here
      vx[j] -= dx * there
      vy[j] -= dy * there
      vz[j] -= dz * there
    }
    vx[i] += ax * dt
    vy[i] += ay * dt
    vz[i] += az * dt
  }
  for (let i = 0; i < n; i++) {
    x[i] += vx[i] * dt
    y[i] += vy[i] * dt
    z[i] += vz[i] * dt
  }
}

const canvas = preview.querySelector('canvas')
const [toggle, slider] = preview.querySelectorAll('input')
const write = (where, text) => (preview.querySelector(where).textContent = text)
let n, room, stars, by, times

// Two discs of stars, each turning round a heavy middle, on their way to each other.
function begin() {
  n = Number(slider.value) // a multiple of four
  room?.free()
  room = space()
  // x, y, z, their speeds, and the mass. The kernel's are in its own memory, so that nothing is copied.
  stars = {
    kernel: Array.from({ length: 7 }, () => room.buffer(Float32Array, n)),
    js: Array.from({ length: 7 }, () => new Float32Array(n)),
  }
  by = toggle.checked ? 'kernel' : 'js'
  times = []
  for (const where of ['.kernel', '.js']) write(where, '–')
  write('.count', n.toLocaleString())

  const half = n / 2
  for (let i = 0; i < n; i++) {
    const side = i < half ? -1 : 1
    const middle = i % half === 0
    const r = middle ? 0 : 12 + 80 * Math.random() ** 0.8
    const angle = Math.random() * 2 * Math.PI
    const speed = middle ? 0 : Math.sqrt((CORE + DISC * (r / 92) ** 1.5) / r)
    const tilt = side < 0 ? 0.3 : -0.6
    const flat = [Math.sin(angle) * r, Math.cos(angle) * speed]
    const star = [
      Math.cos(angle) * r + side * 130,
      flat[0] * Math.cos(tilt) + side * 35,
      flat[0] * Math.sin(tilt) + (Math.random() - 0.5) * 4,
      -Math.sin(angle) * speed - side * 5,
      flat[1] * Math.cos(tilt),
      flat[1] * Math.sin(tilt),
      middle ? CORE : DISC / half,
    ]
    star.forEach((value, k) => (stars[by][k][i] = value))
  }
}
slider.addEventListener('input', begin)
preview.querySelector('button').addEventListener('click', begin)
toggle.addEventListener('change', () => {
  const next = toggle.checked ? 'kernel' : 'js'
  stars[next].forEach((values, k) => values.set(stars[by][k]))
  by = next
  times = []
})

// Starts with as many stars as the kernel can do here in about 10 ms: fewer on a phone.
slider.value = 2000
begin()
const steps = (count) => {
  const start = performance.now()
  for (let i = 0; i < count; i++) step(...stars[by], n, DT, SOFT)
  return (performance.now() - start) / count
}
steps(10) // the browser is still compiling
slider.value = Math.min(10000, n * Math.sqrt(10 / steps(20)))
begin()

let [turn, lean] = [0, 0.9]
canvas.addEventListener('pointerdown', (event) => canvas.setPointerCapture(event.pointerId))
canvas.addEventListener('pointermove', (event) => {
  if (!event.buttons) return
  turn += event.movementX * 0.01
  lean += event.movementY * 0.01
})

// A soft dot for each galaxy's stars.
const dots = COLOURS.map((colour) => {
  const dot = new OffscreenCanvas(32, 32)
  const paint = dot.getContext('2d')
  const glow = paint.createRadialGradient(16, 16, 0, 16, 16, 16)
  glow.addColorStop(0, '#fff')
  glow.addColorStop(0.2, colour)
  glow.addColorStop(1, 'transparent')
  paint.fillStyle = glow
  paint.fillRect(0, 0, 32, 32)
  return dot
})

const context = canvas.getContext('2d')
function draw() {
  const { width, height } = canvas.parentElement.getBoundingClientRect()
  const fine = Math.min(2, devicePixelRatio)
  const [w, h] = [Math.round(width * fine), Math.round(height * fine)]
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  // What was there fades, so a star leaves a trail.
  context.globalCompositeOperation = 'source-over'
  context.fillStyle = 'rgb(8 3 16 / 0.35)'
  context.fillRect(0, 0, w, h)
  context.globalCompositeOperation = 'lighter'
  context.globalAlpha = Math.min(1, 0.35 + 1500 / n)

  const [x, y, z] = stars[by]
  const size = Math.min(w / 420, h / 260)
  const [ct, st, cl, sl] = [Math.cos(turn), Math.sin(turn), Math.cos(lean), Math.sin(lean)]
  for (let i = 0; i < n; i++) {
    const across = x[i] * ct + z[i] * st
    const deep = z[i] * ct - x[i] * st
    const up = y[i] * cl - deep * sl
    const near = 500 / (500 + y[i] * sl + deep * cl)
    if (near < 0) continue
    const heavy = i % (n / 2) === 0
    const wide = (heavy ? 22 : 2.6) * near * size
    context.drawImage(
      dots[i < n / 2 ? 0 : 1],
      w / 2 + across * near * size - wide / 2,
      h / 2 + up * near * size - wide / 2,
      wide,
      wide
    )
  }
  context.globalAlpha = 1
}

let last = 0
function frame(now) {
  if (!canvas.isConnected) return room.free()
  requestAnimationFrame(frame)
  if (now - last < 12) return // a fast screen would hurry the stars
  last = now
  const start = performance.now()
  if (by === 'kernel') step(...stars.kernel, n, DT, SOFT)
  else stepJS(...stars.js, n, DT, SOFT)
  times.push(performance.now() - start)
  if (times.length === 20) {
    write('.' + by, (times.reduce((a, b) => a + b) / times.length).toFixed(1))
    times = []
  }
  turn += 0.001
  draw()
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
  flex-wrap: wrap;
  gap: 4px 14px;
  white-space: nowrap;
  padding: 4px 10px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.preview label {
  display: flex;
  align-items: center;
  gap: 6px;
}
.preview .sky {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  background: rgb(8 3 16);
}
.preview canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: grab;
  touch-action: pan-y;
}
```

## What to look at

- **The work grows with the square.** Twice the stars are four times the pulls. A simulation that has to go further
  than this changes the method first, and lets a far group of stars pull as one. That helps JavaScript just as much.
- **The kernel does more work, and is still faster.** JavaScript works out each pair once and gives both stars their pull.
  The kernel works out every pair twice, and so only ever writes to one star at a time.
- **Memory hardly matters here.** The stars are kept in the kernel's memory, but 6,000 are little to copy. This is
  won by doing four at a time.
- **Only gravity is timed.** Drawing the stars is the same JavaScript either way.
