<!--{"title": "Worked examples", "order": 30, "description": "Four slow functions made fast: where each started, what changed, and where it finished. Three of them ended without WebAssembly."}-->

# Worked examples

Four functions that were too slow: where each started, what changed, and where it finished. Three are from
[tosijs-3d](https://3d.tosijs.net), and did their work while somebody waited. The last one is small enough to run here.

| | started at | best JavaScript | kernel | in use or offered |
| --- | --- | --- | --- | --- |
| [Heat binding](#heat-binding-the-right-answer-to-the-wrong-question) | 447 ms | **14 ms** | 20 ms, of the old method | JavaScript |
| [Garment binding](#garment-binding-430-ms-to-10) | 430 ms | **10 ms** | 8 ms, or 5 with AssemblyScript | JavaScript |
| [Nearest point on a body](#nearest-point-on-a-body-both) | 385 ms | 12 ms | **5.3 ms** | JavaScript |
| [Which are under the limit?](#which-are-under-the-limit) (a million numbers, half of them) | 3.9 ms | 0.5 ms | **0.3 ms** | |

**In all four, most of the gain came from rethinking the JavaScript.** A kernel then speeds up what is left. Sometimes that
is too little to be worth it, and the kernel has done its job by making somebody look.
[Making it faster](https://wasm.tosijs.net/making-it-faster/) is how we go about it in general.

## Heat binding: the right answer to the wrong question

A character's skin follows its bones. How much each bone pulls on each point is worked out as if the bones were hot and the
warmth spread through the skin.

**Where it started.** For each of 52 bones, the function solved a system of 5,208 equations by getting closer step by step.
That took 447 to 490 ms, and the page froze while it ran.

**The kernel.** Those steps are multiplying and adding over long arrays, which suits SIMD. Four bones at a time, in singles, took
20 ms: 22 times faster. It looked like the perfect demo.

**Then came the rethink.** Every bone has the same matrix, and only the right-hand side differs. So the
matrix can be factored once, and after that each bone takes very little arithmetic. In plain JavaScript that took **14 ms**, and
it is exact, where the kernel stopped when it was near enough.

| the solve, in Chrome | step by step | the kernel | factored once, JavaScript |
| --- | --- | --- | --- |
| 5,208 points, 52 bones | 447 to 490 ms | 20 ms | **14 ms** |
| 10,582 points, 52 bones | 1,134 to 1,307 ms | 59 ms | **30 ms** |

tosijs-3d wrote of the kernel that its numbers were "a fair measurement of the wrong algorithm".

**And again.** We later gave the original function to an agent with nothing but the goal. It found the same idea by itself and
went further: each bone is solved only near its borders with other bones, and half the lines of sight are never
tested, because nothing used them. The whole function, with the test of which skin each bone can see,
against tosijs-3d's version of the day:

| the whole function, first call in Chrome | tosijs-3d's | the agent's |
| --- | --- | --- |
| 11,671 points | 134 ms | **89 ms** |
| 46,635 points | 598 ms | **247 ms** |

**What to take from it:** the kernel was not wasted. It set the mark that the JavaScript had to beat, and working a function out
for WebAssembly makes you look at what it really does.

## Garment binding: 430 ms to 10

A garment made in another program is tied to a body: for each of its points, find the nearest triangle of the skin.

**Where it started.** The space round the body was a grid of cells, held in a `Map` with keys such as `"3,-1,12"`. For each
point it looked in its own cell, then in the ring of cells round that, and so on:

```typescript
for (const t of grid.get(key(cx + dx, cy + dy, cz + dz)) ?? []) {
  if (seen.has(t)) continue
  seen.add(t)
  const a = at(triangles[t * 3]) // a new array, and so for b, c, w and q
```

That is short and obviously correct, and it had been fast enough. For a top of 6,240 points on a body of 26,756 triangles
it took **430 ms**.

**What changed.** An agent was given the function and the goal, without any tool. We then measured what each of its ideas was
worth: the first call in Chrome, in ms.

| | a top, 6,240 points | trousers, 1,657 | made up, 15,292 |
| --- | --- | --- | --- |
| as it was | 430 | 35 | 1,680 |
| the same grid, with nothing allocated for a point | 107 | 12 | 275 |
| a tree of boxes instead of the grid | 12.3 | 8.6 | 21.6 |
| and only the branches that are needed | **10.2** | **5.1** | **21.6** |

(The 35 and the 1,680 were timed a day earlier than the rest.)

- **Nothing is allocated per point.** No strings, sets or small arrays, only a few typed arrays that are reused. The method is the
  same, and three quarters of the time or more is gone for the two larger garments.
- **A tree of boxes.** Each step down the tree rules out about half of what is left. A 4 cm cell could hold a great many triangles, and every
  one was tested.
- **Only what is needed is built.** A branch of the tree is split when a search first gets there. The trousers aren't near the face,
  where many of the triangles are. The made-up garment is all round its body, so there it saves nothing.

**Two more ideas sounded as good and did next to nothing.** One was to start each search from the last one's answer. The other was a
cheap test, whether the disc round a triangle is near enough, before the exact one. We took each out again: on the real garments nothing got slower, and
on the made-up one the search took 7 to 9% longer. We had put both on this page as reasons before we measured them.

**The answers are the same to the last bit.** That took some care. When two triangles are exactly the same distance away, the new version has
to choose the one the old grid would have met first, because that decides which skin the cloth follows.

**Would a kernel be faster?** Yes. Other agents had tosijs-wasm or AssemblyScript available. These are the fastest that we timed of
each, with loading in the first call:

| in Chrome | the top: first call | sixth | 15,292 points: first call | sixth |
| --- | --- | --- | --- | --- |
| before | 430 ms | 418 ms | 1,680 ms | 1,670 ms |
| JavaScript | 10.3 ms | 5.4 ms | 21.8 ms | 16.3 ms |
| tosijs-wasm | 8.0 ms | 3.3 ms | 11.4 ms | 6.4 ms |
| AssemblyScript | 5.4 ms | 3.1 ms | 9.7 ms | 6.5 ms |

For the top, the JavaScript saved 420 ms, and a kernel saves another 2 to 5, on something that happens once when a garment is imported. We
offered tosijs-3d the JavaScript.

**What to take from it:** take things out again, one at a time, and measure. It is how you find out which of your ideas you
can do without.

## Nearest point on a body: both

Draping cloth and evening out a mesh both ask the same question tens of thousands of times: which point of this
surface is nearest?

**Where it started.** A grid of cells again. It tested a triangle once for every cell it lay
in, and went on to cells that couldn't hold anything nearer. For 12,000 points that took 385 ms.

**In JavaScript**, testing each triangle once and leaving out those cells brought it to 29 ms. It is the same method, and
less of it.

**In JavaScript again.** For a while we thought that was the best there was. But hands and a face have such small triangles
that one cell holds dozens. A tree of boxes, each halved until about four triangles are left, takes 12 ms and gives the same
answers.

**With a kernel**, the four triangles of a leaf at once, the same tree takes 5.3 ms.

| 12,000 points, Chrome | started at | a better grid | a tree | a kernel, with the tree |
| --- | --- | --- | --- | --- |
| up to 1 cm from the body | 385 ms | 29 ms | 12 ms | **5.3 ms** |
| up to 5 cm | 454 ms | 54 ms | 18 ms | **7.2 ms** |

The body has 13,380 points; an M5 Max, busy with other work, and 9 new browsers for each. We offered tosijs-3d the tree. Its functions ask about one point at a time, and a kernel is only worth
calling for many.

**Checking one against the other found a mistake**, in the JavaScript. A few points were up to 0.09 mm out, near triangles
so small that it took them for a single point. The kernel had them right.

**What to take from it:** in 0.2.1, this page said that the kernel was 6 times faster than good JavaScript. It is a little over twice
as fast as better JavaScript. The number you give for a kernel is only as good as the JavaScript beside it, so when that gets better, measure
again.

## Which are under the limit?

Make a list of which numbers are under a limit. It is one line of JavaScript, and it hides a common reason
for slow loops. Run it, then change the kernel or the limits.

```html
<button>Measure</button>
<table></table>
```

```js
import { load } from 'tosijs-wasm/demo'

const N = 1000000 // numbers from 0 to 1, in no order
// This part of them is under it. Rounded to singles, as the kernel's `limit: f32` is, or they are not quite the same question.
const LIMITS = [0.03, 0.5, 0.95].map(Math.fround)

const { under, space } = await load(`
/** Lists which of xs are under the limit. Returns how many. */
export function under(xs: Float32Array, n: i32, limit: f32, list: Int32Array): i32 {
  const limits = f32x4_splat(limit)
  const fours = n - (n % 4)
  let k = 0
  for (let i = 0; i < fours; i += 4) {
    // a bit for each of the four: 1 if it is under
    const bits = f32x4_bitmask(f32x4_lt(f32x4_load(xs, i * 4), limits))
    list[k] = i
    k += bits & 1
    list[k] = i + 1
    k += (bits >> 1) & 1
    list[k] = i + 2
    k += (bits >> 2) & 1
    list[k] = i + 3
    k += (bits >> 3) & 1
  }
  for (let i = fours; i < n; i++) {
    list[k] = i
    k += xs[i] < limit ? 1 : 0
  }
  return k
}
`)

// As anybody would write it.
function withIf(xs, n, limit, list) {
  let k = 0
  for (let i = 0; i < n; i++) if (xs[i] < limit) list[k++] = i
  return k
}

// Always writes, and moves on only if it was right to.
function withoutIf(xs, n, limit, list) {
  let k = 0
  for (let i = 0; i < n; i++) {
    list[k] = i
    k += +(xs[i] < limit)
  }
  return k
}

const button = preview.querySelector('button')
const results = preview.querySelector('table')
const names = ['Milliseconds', 'with if', 'without', 'kernel', 'Same list']
const show = (cells, tag = 'td') =>
  cells.forEach((cell, i) => {
    const one = document.createElement(i ? tag : 'th')
    one.textContent = cell
    results.rows[i].append(one)
  })
// The middle of many runs, each long enough for a coarse clock. It calls the function itself: see below for why.
const time = (job, ...given) => {
  const runs = []
  for (let i = 0; i < 9; i++) {
    let n = 0
    const start = performance.now()
    do {
      job(...given)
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
  const numbers = Float32Array.from({ length: N }, () => Math.random())
  const room = space()
  // in the kernel's memory, so that nothing is copied
  const [xs, list] = [room.buffer(Float32Array, N), room.buffer(Int32Array, N)]
  xs.set(numbers)
  const lists = [new Int32Array(N), new Int32Array(N)]
  for (const limit of LIMITS) {
    await new Promise((done) => setTimeout(done, 30))
    if (!preview.isConnected) return room.free()
    const times = [
      time(withIf, numbers, N, limit, lists[0]),
      time(withoutIf, numbers, N, limit, lists[1]),
      time(under, xs, N, limit, list),
    ]
    const count = under(xs, N, limit, list)
    const same =
      count === withIf(numbers, N, limit, lists[0]) &&
      count === withoutIf(numbers, N, limit, lists[1]) &&
      lists.every((l) => l.subarray(0, count).every((at, i) => at === list[i]))
    show([`${Math.round(limit * 100)}% under`, ...times.map((ms) => ms.toFixed(2)), same ? 'yes' : 'NO'])
  }
  room.free()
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

**Why is `if` slow at a half, and not at the ends?** A processor doesn't wait for the result of a test. It guesses, and carries on. When the guess was
wrong, it throws away what it did and starts again from there. At 3% or 95% it is nearly always right. At a half, with the numbers in random
order, it is wrong half the time.

**So don't make it guess.** Write every number in the list, and move on only if it belonged there. That is more
work, and in our measurements it was eight times faster, in plain JavaScript. The kernel does the same for four at a time. Its
arrays are in the kernels' memory here. With ordinary arrays it takes about 0.55 ms, copies and all, and then it is no faster than
the JavaScript.

**But in JavaScript it is the browser that decides.** You can write the loop without a branch, and Chrome may still put one in. We found out
by accident. When we called the same function through a new arrow function each time, `time(() => withoutIf(...))`, Chrome was as
fast as before for the first two. From the third on it had a branch again:

| half of a million numbers, in Chrome | called directly | through a third arrow function, or later |
| --- | --- | --- |
| with `if` | 3.8 to 4.0 ms | 3.9 ms |
| without | 0.5 ms | **7.3 ms** |

And `k += xs[i] < limit ? 1 : 0`, which says the same as `k += +(xs[i] < limit)`, had a branch from the start. A kernel is compiled as it is
written, so it does the same thing on every call.

**What to take from it:** the change that mattered needed no tool. If you have to be sure that it stays that way, a kernel is
how.

## Where the numbers are from

All times are from headless Chrome on Apple silicon, and most were taken on a machine that was busy with other work, so
trust the ratios more than the milliseconds. Copies to and from a kernel's memory are counted, except in the last example, which needs none. No phone, headset, Firefox or Safari was
measured. Those of heat binding are
[tosijs-3d's own](https://github.com/tonioloewald/tosijs-3d/blob/main/reviews/wasm-kernel-2026-12-27.md), and the garment round is written up
[in our repository](https://github.com/tonioloewald/tosijs-wasm/blob/main/reviews/garment-2026-12.md), with the second table of the heat
binding. We measured the nearest point ourselves on a copy of tosijs-3d, and the tree in plain JavaScript is an offer to it that
isn't published yet, so you can't repeat those yourself. [The kernel](https://github.com/tonioloewald/tosijs-wasm/blob/main/src/corpus/nearest-tree.kernels.ts)
is in our repository.
