<!--{"title": "Starfield", "parent": "Examples", "order": 1, "description": "Half a million stars moved, projected and drawn on every frame, by a kernel or by JavaScript."}-->

# Starfield

Half a million stars, moved, projected and drawn into the picture on every frame. Move the pointer to steer.
It fills the space it has, so try it full screen.
Switch between the kernel and JavaScript, add stars, and watch the time a frame takes.

```js
import { load } from 'tosijs-wasm/demo'

// Change these and run it again.
const STARS = 500000 // to start with; the slider goes to MOST
const MOST = 2000000
const SPEED = 3 // how far a star comes towards you in a frame
const STEER = 12 // how hard the pointer steers
const BIG = 150 // from 0 to 255: a star brighter than this takes four pixels

const DEPTH = 1000 // how far away the furthest star is
const SIZE = 1000 // stars are from -SIZE to SIZE across, and come round again

const { fly, space } = await load([
  {
    name: 'fly',
    params: [
      'xs: Float32Array', 'ys: Float32Array', 'zs: Float32Array', 'n: i32',
      'dx: f32', 'dy: f32', 'dz: f32',
      'pixels: Int32Array', 'width: i32', 'height: i32',
    ],
    body: `
      let far = f32x4_splat(${DEPTH}.0)
      let edge = f32x4_splat(${SIZE}.0)
      let minus = f32x4_splat(-${SIZE}.0)
      let across = f32x4_splat(${SIZE * 2}.0)
      let one = f32x4_splat(1.0)
      let vx = f32x4_splat(dx)
      let vy = f32x4_splat(dy)
      let vz = f32x4_splat(dz)
      let zoom = f32x4_splat(Math.max(width, height) * 0.7)
      let zero = f32x4_splat(0.0)
      let right = f32x4_splat(width - 1)
      let bottom = f32x4_splat(height - 1)
      let midX = f32x4_splat(width / 2)
      let midY = f32x4_splat(height / 2)
      for (let i = 0; i < n; i += 4) {
        let at = i * 4
        // move, and bring round what has left
        let x = f32x4_add(f32x4_load(xs, at), vx)
        x = f32x4_select(f32x4_gt(x, edge), f32x4_sub(x, across), x)
        x = f32x4_select(f32x4_lt(x, minus), f32x4_add(x, across), x)
        let y = f32x4_add(f32x4_load(ys, at), vy)
        y = f32x4_select(f32x4_gt(y, edge), f32x4_sub(y, across), y)
        y = f32x4_select(f32x4_lt(y, minus), f32x4_add(y, across), y)
        let z = f32x4_sub(f32x4_load(zs, at), vz)
        z = f32x4_select(f32x4_lt(z, one), f32x4_add(z, far), z)
        f32x4_store(xs, at, x)
        f32x4_store(ys, at, y)
        f32x4_store(zs, at, z)
        // where it is in the picture, and how bright
        let scale = f32x4_div(zoom, z)
        let sx = f32x4_add(f32x4_mul(x, scale), midX)
        let sy = f32x4_add(f32x4_mul(y, scale), midY)
        // how far inside the nearest edge; below 0 is outside, and most stars are
        let inside = f32x4_min(
          f32x4_min(sx, f32x4_sub(right, sx)),
          f32x4_min(sy, f32x4_sub(bottom, sy)))
        if (!f32x4_any_true(f32x4_gt(inside, zero))) { continue }
        let near = f32x4_sub(one, f32x4_div(z, far))
        let light = f32x4_mul(f32x4_mul(near, near), f32x4_splat(255.0))
        plot(pixels, width, height, f32x4_extract_lane(sx, 0), f32x4_extract_lane(sy, 0), f32x4_extract_lane(light, 0))
        plot(pixels, width, height, f32x4_extract_lane(sx, 1), f32x4_extract_lane(sy, 1), f32x4_extract_lane(light, 1))
        plot(pixels, width, height, f32x4_extract_lane(sx, 2), f32x4_extract_lane(sy, 2), f32x4_extract_lane(light, 2))
        plot(pixels, width, height, f32x4_extract_lane(sx, 3), f32x4_extract_lane(sy, 3), f32x4_extract_lane(light, 3))
      }`,
  },
  {
    // the brightest star wins a pixel; a near one takes four
    name: 'plot',
    params: ['pixels: Int32Array', 'width: i32', 'height: i32', 'sx: f32', 'sy: f32', 'light: f32'],
    body: `
      if (sx <= 0 || sy <= 0 || sx >= width - 1 || sy >= height - 1) { return }
      let x = 0
      let y = 0
      let v = 0
      x = sx
      y = sy
      v = light
      let at = y * width + x
      if (v <= (pixels[at] & 255)) { return }
      let blue = 0
      blue = Math.min(255, v + 40)
      let colour = -16777216 | (blue << 16) | (v << 8) | v
      pixels[at] = colour
      if (v > ${BIG}) {
        pixels[at + 1] = colour
        pixels[at + width] = colour
        pixels[at + width + 1] = colour
      }`,
  },
], { memory: MOST * 12 + 1920 * 1920 * 4 + 65536 }) // three numbers a star, and the largest picture

// The same in JavaScript, one star at a time, and in one function so that nothing is in its way.
function flyJS(xs, ys, zs, n, dx, dy, dz, pixels, width, height) {
  const zoom = Math.max(width, height) * 0.7
  const midX = width / 2
  const midY = height / 2
  for (let i = 0; i < n; i++) {
    let x = xs[i] + dx
    if (x > SIZE) x -= SIZE * 2
    if (x < -SIZE) x += SIZE * 2
    let y = ys[i] + dy
    if (y > SIZE) y -= SIZE * 2
    if (y < -SIZE) y += SIZE * 2
    let z = zs[i] - dz
    if (z < 1) z += DEPTH
    xs[i] = x
    ys[i] = y
    zs[i] = z
    const scale = zoom / z
    const sx = x * scale + midX
    const sy = y * scale + midY
    if (sx <= 0 || sy <= 0 || sx >= width - 1 || sy >= height - 1) continue
    const near = 1 - z / DEPTH
    const v = (near * near * 255) | 0
    const at = (sy | 0) * width + (sx | 0)
    if (v <= (pixels[at] & 255)) continue
    const colour = -16777216 | (Math.min(255, v + 40) << 16) | (v << 8) | v
    pixels[at] = colour
    if (v > BIG) {
      pixels[at + 1] = colour
      pixels[at + width] = colour
      pixels[at + width + 1] = colour
    }
  }
}

const room = space()
const make = (room, Type, length) => ({ kernel: room.buffer(Type, length), js: new Type(length) })
const stars = [1, 2, 3].map(() => make(room, Float32Array, MOST))
for (let i = 0; i < MOST; i++) {
  stars[0].kernel[i] = (Math.random() * 2 - 1) * SIZE
  stars[1].kernel[i] = (Math.random() * 2 - 1) * SIZE
  stars[2].kernel[i] = 1 + Math.random() * (DEPTH - 1)
}
preview.innerHTML = `<div class="bar"><button></button> <output></output></div>
  <div class="bar">
    <label>Stars <input name="stars" type="range" min="20000" max="${MOST}" step="20000" value="${STARS}"> <b></b></label>
    <label>Speed <input name="speed" type="range" min="0" max="20" step="0.5" value="${SPEED}"></label>
  </div>
  <div class="sky"><canvas></canvas></div>`
const [canvas, button, output] = ['canvas', 'button', 'output'].map((name) => preview.querySelector(name))
const context = canvas.getContext('2d')
let by = 'kernel'
let steer = [0.1, 0.05]
let count, speed
const times = {}
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1]

canvas.addEventListener('pointermove', (event) => {
  const box = canvas.getBoundingClientRect()
  steer = [(event.clientX - box.left) / box.width - 0.5, (event.clientY - box.top) / box.height - 0.5]
})
const again = () => {
  times.kernel = []
  times.js = []
}
const [starsInput, speedInput] = preview.querySelectorAll('input')
const settings = () => {
  count = Math.ceil(starsInput.value / 4) * 4 // the kernel takes four at a time
  speed = Number(speedInput.value)
  preview.querySelector('b').textContent = count.toLocaleString()
  again()
}
starsInput.addEventListener('input', settings)
speedInput.addEventListener('input', settings)
settings()

const label = () => (button.textContent = by === 'kernel' ? 'Use JavaScript' : 'Use the kernel')
label()
button.addEventListener('click', () => {
  const next = by === 'kernel' ? 'js' : 'kernel'
  for (const one of stars) one[next].set(one[by])
  by = next
  label()
})

// The longer side is 960 to 1920 pixels: finer, and a star is too small to see.
// A new size gives the old picture's memory back.
let width, height, pixels, pictures, pictureRoom
function resize() {
  const box = canvas.parentElement.getBoundingClientRect()
  if (!box.width || !box.height) return
  const side = Math.max(box.width, box.height)
  const scale = Math.min(Math.max(side, 960), 1920) / side
  const [w, h] = [Math.round(box.width * scale), Math.round(box.height * scale)]
  if (w === width && h === height) return
  pictureRoom?.free()
  pictureRoom = space()
  canvas.width = width = w
  canvas.height = height = h
  pixels = make(pictureRoom, Int32Array, w * h)
  // The picture is the kernel's own memory, seen as bytes: nothing is copied on the way.
  const picture = (ints) =>
    new ImageData(new Uint8ClampedArray(ints.buffer, ints.byteOffset, ints.byteLength), w, h)
  pictures = { kernel: picture(pixels.kernel), js: picture(pixels.js) }
  again()
}

let frames = 0
function frame() {
  if (!canvas.isConnected) {
    pictureRoom?.free()
    return room.free()
  }
  resize()
  if (!pixels) return requestAnimationFrame(frame)
  const [xs, ys, zs] = stars.map((one) => one[by])
  const move = [-steer[0] * STEER, -steer[1] * STEER, speed]
  const start = performance.now()
  pixels[by].fill(-16777216) // black
  if (by === 'kernel') fly(xs, ys, zs, count, ...move, pixels.kernel, width, height)
  else flyJS(xs, ys, zs, count, ...move, pixels.js, width, height)
  times[by].push(performance.now() - start)
  if (times[by].length > 60) times[by].shift()
  context.putImageData(pictures[by], 0, 0)
  if (++frames % 15 === 0)
    output.textContent = [['kernel', 'Kernel'], ['js', 'JavaScript']]
      .filter(([key]) => times[key].length > 5)
      .map(([key, name]) => `${name}: ${middle(times[key]).toFixed(1)} ms`)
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
.preview .sky {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
}
.preview canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  cursor: crosshair;
  touch-action: pan-y;
}
.preview .bar {
  display: flex;
  align-items: center;
  gap: 4px 12px;
  padding: 4px 10px;
}
.preview label {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 1 auto;
  min-width: 0;
  font-size: 14px;
}
.preview button {
  white-space: nowrap;
}
.preview input {
  width: 25%;
  min-width: 50px;
  max-width: 120px;
  flex: 1 1 auto;
}
.preview b {
  min-width: 64px;
  font-variant-numeric: tabular-nums;
}
.preview output {
  white-space: pre;
  font-size: 14px;
  line-height: 1.3;
  min-height: 2.6em; /* two lines, so that the picture keeps its size */
  font-variant-numeric: tabular-nums;
}
```

## What to look at

- **The picture is the kernel's memory.** The kernel writes pixels into a `buffer`, and `ImageData` is made over
  the same bytes, so a frame is drawn without copying the stars or the picture.
- **No `if` where four stars go different ways.** A star that has left comes round again with `f32x4_select`,
  which takes each of the four from one side or the other.
- **Four stars are skipped with one question.** Most stars are outside the picture. The smallest of four
  distances says whether a star is inside, and `f32x4_any_true` whether any of the four is.
- **Drawing is one star at a time.** Four stars land on four unrelated pixels, so `plot` is ordinary code, in a
  kernel that `fly` calls. That part gains less.
- **`free()`** gives memory back: the picture's when its size changes, and all of it when the example goes.

The number of stars is rounded up to a multiple of four, as the loop needs.
