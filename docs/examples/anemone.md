<!--{"title": "Sea anemone", "parent": "Examples", "order": 5, "description": "Thousands of arms, each a skeleton: every joint blends between two poses and hangs on the one before it, by a kernel or by JavaScript."}-->

# Sea anemone

Every arm is a skeleton of 16 joints. In each frame each joint takes its turn between two poses and hangs on the joint
before it, as the bones of an animated character do. **Drag to look round it**, and see what the same work costs in
JavaScript.

```html
<div class="bar">
  <label><input type="checkbox" checked> Use the kernel</label>
  <span>Kernel: <b class="kernel">–</b> ms</span>
  <span>JavaScript: <b class="js">–</b> ms</span>
  <label>Arms <input type="range" min="10" max="14" step="1"> <b class="arms"></b></label>
</div>
<canvas></canvas>
```

```js
import { load } from 'tosijs-wasm/demo'

const JOINTS = 16
const POSES = 4 // one after another, and round again
const LONG = 0.5 // a joint
const THINNER = 0.93 // than the one before it

const { sway, space } = await load(`
import { mat4Compose, mat4Multiply, quatSlerps } from 'tosijs-wasm/linalg.kernels'

export const MEMORY = 128 * 1024 * 1024

/** Where every joint is. "poses" has a turn for each joint of each pose of each arm, and "turns" is room for one arm. */
export function sway(
  poses: Float32Array, roots: Float32Array, starts: Float32Array, turns: Float32Array, world: Float32Array,
  arms: i32, joints: i32, count: i32, long: f32, thinner: f32, time: f32
): void {
  const up = f32x4_replace_lane(f32x4_splat(0), 1, long)
  const size = f32x4_splat(thinner)
  for (let arm = 0; arm < arms; arm++) {
    const at = starts[arm] + time
    const pose: i32 = Math.trunc(at)
    const t = at - pose
    const from = (arm * count + (pose % count)) * joints * 4
    const to = (arm * count + ((pose + 1) % count)) * joints * 4
    quatSlerps(poses, from, poses, to, t * t * (3 - 2 * t), turns, 0, joints)
    for (let joint = 0; joint < joints; joint++) {
      const o = (arm * joints + joint) * 16
      mat4Compose(up, f32x4_load(turns, joint * 16), size, world, o)
      if (joint === 0) mat4Multiply(roots, arm * 16, world, o, world, o)
      else mat4Multiply(world, o - 16, world, o, world, o)
    }
  }
}
`)

// The best JavaScript we have for it. It slerps without Math.acos and Math.sin, and skips what is always 0.
function swayJS(poses, roots, starts, turns, world, arms, joints, count, long, thinner, time) {
  const sineOver = (angle, share) => {
    const z = angle * share * angle * share
    return share * (1 + z * (-0.16666659547506965 + z * (0.008333066164554082 +
      z * (-0.00019809596512528527 + z * 0.000002605765689184881))))
  }
  for (let arm = 0; arm < arms; arm++) {
    const at = starts[arm] + time
    const pose = Math.floor(at)
    const part = at - pose
    const t = part * part * (3 - 2 * part)
    let a = (arm * count + (pose % count)) * joints * 4
    let b = (arm * count + ((pose + 1) % count)) * joints * 4
    const root = arm * 16
    let m0 = roots[root], m1 = roots[root + 1], m2 = roots[root + 2]
    let m4 = roots[root + 4], m5 = roots[root + 5], m6 = roots[root + 6]
    let m8 = roots[root + 8], m9 = roots[root + 9], m10 = roots[root + 10]
    let m12 = roots[root + 12], m13 = roots[root + 13], m14 = roots[root + 14]
    for (let o = arm * joints * 16, end = o + joints * 16; o < end; o += 16, a += 4, b += 4) {
      const ax = poses[a], ay = poses[a + 1], az = poses[a + 2], aw = poses[a + 3]
      const bx = poses[b], by = poses[b + 1], bz = poses[b + 2], bw = poses[b + 3]
      const cosine = ax * bx + ay * by + az * bz + aw * bw
      const s = Math.max(0.5 - Math.abs(cosine) * 0.5, 0)
      const angle = 2 * Math.sqrt(s) * (1 + s * (0.16666621028277062 + s * (0.07502788575950628 +
        s * (0.044063670487649316 + s * (0.03613849620513562 + s * (-0.008699059161545298 +
        s * (0.1118658472213536 + s * (-0.14187557858258407 + s * 0.12707468450600662))))))))
      const whole = 1 / sineOver(angle, 1)
      const p = sineOver(angle, 1 - t) * whole
      const q = (cosine < 0 ? -whole : whole) * sineOver(angle, t)
      const x = ax * p + bx * q, y = ay * p + by * q, z = az * p + bz * q, w = aw * p + bw * q
      // its own matrix, and where the joint before it takes that
      const r0 = (1 - 2 * (y * y + z * z)) * thinner, r1 = 2 * (x * y + w * z) * thinner, r2 = 2 * (x * z - w * y) * thinner
      const r4 = 2 * (x * y - w * z) * thinner, r5 = (1 - 2 * (x * x + z * z)) * thinner, r6 = 2 * (y * z + w * x) * thinner
      const r8 = 2 * (x * z + w * y) * thinner, r9 = 2 * (y * z - w * x) * thinner, r10 = (1 - 2 * (x * x + y * y)) * thinner
      m12 += m4 * long
      m13 += m5 * long
      m14 += m6 * long
      const n0 = m0 * r0 + m4 * r1 + m8 * r2, n1 = m1 * r0 + m5 * r1 + m9 * r2, n2 = m2 * r0 + m6 * r1 + m10 * r2
      const n4 = m0 * r4 + m4 * r5 + m8 * r6, n5 = m1 * r4 + m5 * r5 + m9 * r6, n6 = m2 * r4 + m6 * r5 + m10 * r6
      const n8 = m0 * r8 + m4 * r9 + m8 * r10, n9 = m1 * r8 + m5 * r9 + m9 * r10, n10 = m2 * r8 + m6 * r9 + m10 * r10
      world[o] = m0 = n0, world[o + 1] = m1 = n1, world[o + 2] = m2 = n2, world[o + 3] = 0
      world[o + 4] = m4 = n4, world[o + 5] = m5 = n5, world[o + 6] = m6 = n6, world[o + 7] = 0
      world[o + 8] = m8 = n8, world[o + 9] = m9 = n9, world[o + 10] = m10 = n10, world[o + 11] = 0
      world[o + 12] = m12, world[o + 13] = m13, world[o + 14] = m14, world[o + 15] = 1
    }
  }
}

// ---- The anemone: where its arms are, and the poses they sway between

/** A turn by an angle about a level axis. */
const lean = (angle, axis) => [Math.cos(axis) * Math.sin(angle / 2), 0, Math.sin(axis) * Math.sin(angle / 2), Math.cos(angle / 2)]

function grow(arms, { poses, roots, starts }) {
  for (let arm = 0; arm < arms; arm++) {
    // as the seeds of a sunflower: as far from each other as they can be
    const out = Math.sqrt((arm + 0.5) / arms)
    const way = arm * 2.399963
    const [x, , z, w] = lean(out * 1.35, -way - Math.PI / 2) // outwards
    const size = 0.75 + 0.5 * Math.random()
    const wide = 2.6
    roots.set(
      [
        1 - 2 * z * z, 2 * w * z, 2 * x * z, 0,
        -2 * w * z, 1 - 2 * (x * x + z * z), 2 * w * x, 0,
        2 * x * z, -2 * w * x, 1 - 2 * x * x, 0,
        0, 0, 0, 1,
      ].map((v) => v * size),
      arm * 16
    )
    roots.set([Math.cos(way) * out * wide, 0.9 - out * out * 0.9, -Math.sin(way) * out * wide, 1], arm * 16 + 12)
    // what pose it starts at, which is never below 0: a wave goes through them from one side to the other
    starts[arm] = 2 + Math.cos(way) * out * 1.5 + Math.random() * 0.4
    for (let pose = 0; pose < POSES; pose++) {
      const axis = (pose / POSES) * Math.PI * 2 + Math.random()
      for (let joint = 0; joint < JOINTS; joint++)
        poses.set(lean(0.04 + (joint / JOINTS) * 0.24, axis + joint * 0.12), ((arm * POSES + pose) * JOINTS + joint) * 4)
    }
  }
}

const sizes = (arms) => ({
  poses: arms * POSES * JOINTS * 4,
  roots: arms * 16,
  starts: arms,
  turns: JOINTS * 4,
  world: arms * JOINTS * 16,
})

// ---- The page

const canvas = preview.querySelector('canvas')
const [toggle, slider] = preview.querySelectorAll('input')
const gl = canvas.getContext('webgl2', { antialias: true })

const program = gl.createProgram()
for (const [type, source] of [
  [gl.VERTEX_SHADER, `#version 300 es
    in vec3 corner;
    in mat4 world;
    uniform mat4 camera;
    uniform float thinner;
    out vec3 facing;
    out float along, deep;
    void main() {
      vec3 at = vec3(corner.xz * mix(1.0, thinner, corner.y / ${LONG}), corner.y).xzy;
      gl_Position = camera * world * vec4(at, 1.0);
      facing = mat3(world) * vec3(corner.x, 0.0, corner.z);
      along = (float(gl_InstanceID % ${JOINTS}) + corner.y / ${LONG}) / ${JOINTS}.0;
      deep = gl_Position.w;
    }`],
  [gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    in vec3 facing;
    in float along, deep;
    out vec4 colour;
    void main() {
      float light = 0.55 + 0.45 * dot(normalize(facing), normalize(vec3(-0.5, 0.8, 0.4)));
      vec3 own = mix(vec3(0.20, 0.06, 0.34), vec3(0.93, 0.62, 1.0), along * along);
      colour = vec4(mix(own * light, vec3(0.055, 0.02, 0.10), smoothstep(14.0, 30.0, deep)), 1.0);
    }`],
]) {
  const shader = gl.createShader(type)
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  gl.attachShader(program, shader)
}
gl.linkProgram(program)
gl.useProgram(program)
gl.uniform1f(gl.getUniformLocation(program, 'thinner'), THINNER)
gl.enable(gl.DEPTH_TEST)
gl.clearColor(0.055, 0.02, 0.1, 1)

// one joint: a tube with six sides
const tube = []
for (let side = 0; side <= 6; side++) {
  const [x, z] = [Math.cos((side * Math.PI) / 3) * 0.13, Math.sin((side * Math.PI) / 3) * 0.13]
  tube.push(x, 0, z, x, LONG, z)
}
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(tube), gl.STATIC_DRAW)
const corner = gl.getAttribLocation(program, 'corner')
gl.enableVertexAttribArray(corner)
gl.vertexAttribPointer(corner, 3, gl.FLOAT, false, 0, 0)
// and a matrix for each
gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
const world = gl.getAttribLocation(program, 'world')
for (let column = 0; column < 4; column++) {
  gl.enableVertexAttribArray(world + column)
  gl.vertexAttribPointer(world + column, 4, gl.FLOAT, false, 64, column * 16)
  gl.vertexAttribDivisor(world + column, 1)
}

let arms, room, kept, plain
function plant() {
  arms = 2 ** slider.value
  preview.querySelector('.arms').textContent = arms.toLocaleString('en')
  room?.free()
  room = space()
  kept = {}
  plain = {}
  for (const [name, length] of Object.entries(sizes(arms))) {
    kept[name] = room.buffer(Float32Array, length) // in the kernel's memory, so that nothing is copied
    plain[name] = new Float32Array(length)
  }
  grow(arms, plain)
  for (const name in plain) kept[name].set(plain[name])
  gl.bufferData(gl.ARRAY_BUFFER, plain.world.byteLength, gl.DYNAMIC_DRAW)
  for (const by of ['kernel', 'js']) preview.querySelector('.' + by).textContent = '–'
  times = []
}
let times = []
slider.value = matchMedia('(pointer: coarse)').matches ? 11 : 12
slider.addEventListener('input', plant)
toggle.addEventListener('change', () => (times = []))
plant()

let [round, high] = [0.6, 0.45]
let held = false
canvas.addEventListener('pointerdown', (event) => {
  held = true
  canvas.setPointerCapture(event.pointerId)
})
canvas.addEventListener('pointermove', (event) => {
  if (!held) return
  round += event.movementX * 0.008
  high = Math.max(0.05, Math.min(1.5, high + event.movementY * 0.008))
})
for (const end of ['pointerup', 'pointercancel']) canvas.addEventListener(end, () => (held = false))

/** From far enough to see it all, towards its middle. */
function camera(wide) {
  const [s, c, S, C] = [Math.sin(round), Math.cos(round), Math.sin(high), Math.cos(high)]
  const [near, far, away, up] = [1, 60, 17 / Math.min(1, wide / 1.3), 0.6]
  const f = 2.2
  const [a, b] = [(far + near) / (near - far), (2 * far * near) / (near - far)]
  // turned about the upright, tipped towards us, moved away, and then the perspective
  return [
    (f / wide) * c, f * S * s, -a * C * s, C * s,
    0, f * C, a * S, -S,
    (f / wide) * s, -f * S * c, a * C * c, -C * c,
    0, -f * up * C, b - a * (up * S + away), up * S + away,
  ]
}

function frame(now) {
  if (!canvas.isConnected) return room?.free()
  requestAnimationFrame(frame)
  const scale = Math.min(window.devicePixelRatio, 2)
  const [width, height] = [canvas.clientWidth * scale, canvas.clientHeight * scale].map(Math.round)
  if (!width || !height) return
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
    gl.viewport(0, 0, width, height)
  }
  if (!held) round += 0.002

  const by = toggle.checked ? 'kernel' : 'js'
  const { poses, roots, starts, turns, world } = by === 'kernel' ? kept : plain
  const time = (now / 1400) % (POSES * 1000)
  const start = performance.now()
  ;(by === 'kernel' ? sway : swayJS)(poses, roots, starts, turns, world, arms, JOINTS, POSES, LONG, THINNER, time)
  times.push(performance.now() - start)
  if (times.length === 20) {
    // an average, as one frame is too short for a page's clock
    preview.querySelector('.' + by).textContent = (times.reduce((a, b) => a + b) / 20).toFixed(2)
    times = []
  }

  gl.bufferSubData(gl.ARRAY_BUFFER, 0, world)
  gl.uniformMatrix4fv(gl.getUniformLocation(program, 'camera'), false, camera(width / height))
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 14, arms * JOINTS)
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
  align-items: center;
  gap: 4px 16px;
  padding: 8px 10px;
  font-size: 14px;
  font-variant-numeric: tabular-nums;
}
.preview input[type='range'] {
  width: 90px;
  vertical-align: middle;
}
.preview canvas {
  flex: 1 1 0;
  min-height: 0;
  width: 100%;
  cursor: grab;
  touch-action: none;
}
```

- **All the vector maths is from [the library](https://wasm.tosijs.net/linear-algebra/)**: `quatSlerps` blends the poses, `mat4Compose`
  makes a matrix of each turn, and `mat4Multiply` hangs it on the one before it.
- **The matrices go from the kernel's memory to the graphics card as they are.** `bufferSubData` takes the array that `room.buffer`
  gave.
- **The JavaScript skips more.** It knows that a joint only ever moves along one axis and that the last row is always 0, 0, 0, 1. The
  library can't know that, and is still faster.
