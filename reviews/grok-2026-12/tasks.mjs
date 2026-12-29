export const TASKS = {
  search: {
    text: `Find the best match for a vector in a table, in WebAssembly.

\`solution.js\` exports \`createSearch(table, dims)\`. \`table\` is a Float32Array of rows, one after the other, each \`dims\` numbers long. It returns an object with
- \`find(query)\`: the index of the row with the greatest dot product with \`query\`, a Float32Array of \`dims\` numbers. The first such row if several are equal.
- \`dispose()\`: called when the search isn't needed any more.

There are up to 10,000 rows of up to 384 numbers, and \`dims\` can be any whole number from 1. The table doesn't change. \`find\` is called thousands of times for each search, so don't copy the table on every call. A page has up to 3 searches at the same time, and creates and disposes hundreds of them while it is open.

In plain JavaScript:`,
    js: `export function createSearch(table, dims) {
  return {
    find(query) {
      let best = -1
      let most = -Infinity
      for (let row = 0; row * dims < table.length; row++) {
        let sum = 0
        for (let i = 0; i < dims; i++) sum += table[row * dims + i] * query[i]
        if (sum > most) { most = sum; best = row }
      }
      return best
    },
    dispose() {},
  }
}`,
  },
  blur: {
    text: `Blur a grid, in WebAssembly.

\`solution.js\` exports \`blur(grid, width, height, times)\`. \`grid\` is a Float32Array of \`width * height\` numbers, row by row. Each pass replaces every cell by the average of the 3 by 3 cells around it, where a cell beyond an edge counts as the nearest cell on the edge. It makes \`times\` passes and leaves the result in \`grid\`. It returns nothing.

Any width and height from 1 to 1024, and any number of passes from 0. It is called with grids of different sizes.

In plain JavaScript:`,
    js: `export function blur(grid, width, height, times) {
  let from = Float32Array.from(grid)
  let to = new Float32Array(grid.length)
  for (let t = 0; t < times; t++) {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        let sum = 0
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const cx = Math.min(width - 1, Math.max(0, x + dx))
            const cy = Math.min(height - 1, Math.max(0, y + dy))
            sum += from[cy * width + cx]
          }
        to[y * width + x] = sum / 9
      }
    ;[from, to] = [to, from]
  }
  grid.set(from)
}`,
  },
  hash: {
    text: `Two functions over whole numbers, in WebAssembly.

\`solution.js\` exports
- \`fingerprint(data, seed)\`: a 32-bit hash of an Int32Array. \`seed\` is a whole number from 0 to 4294967295, and so is the result.
- \`mean(data)\`: the average of an Int32Array of at least one number.

The numbers in \`data\` can be any that an Int32Array holds, and there can be up to a million of them. Both must give exactly what the JavaScript gives.

In plain JavaScript:`,
    js: `export function fingerprint(data, seed) {
  let h = seed
  for (let i = 0; i < data.length; i++) {
    let k = Math.imul(data[i], 0xcc9e2d51)
    k = (k << 15) | (k >>> 17)
    k = Math.imul(k, 0x1b873593)
    h ^= k
    h = (h << 13) | (h >>> 19)
    h = (Math.imul(h, 5) + 0xe6546b64) | 0
  }
  h ^= data.length
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  return h >>> 0
}

export function mean(data) {
  let sum = 0
  for (let i = 0; i < data.length; i++) sum += data[i]
  return sum / data.length
}`,
  },
  squares: {
    text: `Add up squares, in WebAssembly with SIMD.

\`solution.js\` exports \`sumOfSquares(xs)\`: the sum of the squares of a Float32Array of any length, 0 and lengths that aren't a multiple of four included. It must work on four numbers at a time with WebAssembly's SIMD wherever it can. It may differ from the JavaScript by one part in 10,000, because it may add in single precision.

In plain JavaScript:`,
    js: `export function sumOfSquares(xs) {
  let sum = 0
  for (let i = 0; i < xs.length; i++) sum += xs[i] * xs[i]
  return sum
}`,
  },
}
const TOOLS = {
  a: {
    name: 'tosijs-wasm',
    kernel: 'kernel.kernels.ts',
    setup: `Use tosijs-wasm 0.1.0. You write two files:
- \`kernel.kernels.ts\`, the kernels.
- \`solution.js\`, plain JavaScript (an ES module) that imports from \`./kernel.wasm.js\` and exports what is asked for.
They are built with \`npx tosijs-wasm\`, which writes \`kernel.wasm.ts\`, and that is compiled to \`kernel.wasm.js\` beside them.`,
  },
  b: {
    name: 'AssemblyScript',
    kernel: 'assembly/index.ts',
    setup: `Use AssemblyScript 0.28.21. You write two files:
- \`assembly/index.ts\`, the AssemblyScript.
- \`solution.js\`, plain JavaScript (an ES module) that imports from \`./build/release.js\` and exports what is asked for.
They are built with \`npx asc assembly/index.ts --outFile build/release.wasm --bindings esm --exportRuntime -O3 --enable simd\`, which writes \`build/release.wasm\` and \`build/release.js\`.`,
  },
}
export const task = (tool, id) => `# The task

${TASKS[id].text}

\`\`\`js
${TASKS[id].js}
\`\`\`

# How

${TOOLS[tool].setup}

The computing must happen in WebAssembly, not in \`solution.js\`. It runs in current browsers and in Node 22. Right comes first, then fast.

Give the whole text of both files: \`kernel\` is \`${TOOLS[tool].kernel}\`, and \`solution\` is \`solution.js\`.
`
if (import.meta.main) {
  const { writeFileSync } = await import('node:fs')
  for (const t of ['a', 'b'])
    for (const id in TASKS)
      writeFileSync(`show/${t}/task-${id}.md`, task(t, id))
}
