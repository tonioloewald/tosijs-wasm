// It RUNS what the models wrote, as you and with your environment: read the answers first, or use a sandbox.
// bun judge.mjs <answers dir>: each answer is <tool>-<task>-<model>-<n>/ with kernel.txt and solution.js
import {
  readdirSync,
  mkdirSync,
  copyFileSync,
  existsSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
} from 'node:fs'
import { resolve } from 'node:path'
const root = resolve(process.argv[2]),
  G = import.meta.dir
const run = async (cmd, cwd, ms) => {
  const p = Bun.spawn(cmd, { cwd, stdout: 'pipe', stderr: 'pipe' })
  const t = setTimeout(() => p.kill(9), ms)
  const [o, e] = await Promise.all([
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ])
  const code = await p.exited
  clearTimeout(t)
  return { code, out: o, err: e, killed: p.signalCode === 'SIGKILL' }
}
const NODE = process.env.NODE ?? 'node'
async function judge(name) {
  const [tool, id] = name.split('-'),
    d = `${root}/${name}`
  const strip = (s) =>
    s
      .replaceAll(d + '/', '')
      .replaceAll(G, '')
      .replace(/\x1b\[[0-9;]*m/g, '')
      .trim()
  let b
  if (!existsSync(d + '/package.json'))
    writeFileSync(d + '/package.json', '{"type":"module"}')
  if (tool === 'a') {
    copyFileSync(d + '/kernel.txt', d + '/kernel.kernels.ts')
    b = await run(
      [
        NODE,
        G + '/ours/node_modules/tosijs-wasm/dist/cli.js',
        'kernel.kernels.ts',
      ],
      d,
      20000
    )
    if (!b.code)
      writeFileSync(
        d + '/kernel.wasm.js',
        new Bun.Transpiler({ loader: 'ts' }).transformSync(
          readFileSync(d + '/kernel.wasm.ts', 'utf8')
        )
      )
  } else {
    mkdirSync(d + '/assembly', { recursive: true })
    copyFileSync(d + '/kernel.txt', d + '/assembly/index.ts')
    b = await run(
      [
        NODE,
        G + '/as/node_modules/assemblyscript/bin/asc.js',
        'assembly/index.ts',
        ...'--outFile build/release.wasm --bindings esm --exportRuntime -O3 --enable simd'.split(
          ' '
        ),
      ],
      d,
      60000
    )
  }
  if (b.code)
    return {
      name,
      outcome: 'refused',
      what: strip(b.err + b.out).slice(0, 3000),
    }
  const r = await run([NODE, G + '/check.mjs', d, id], G, 60000),
    line = r.out.split('\n').find((l) => l.startsWith('RESULT'))
  const v = line
    ? JSON.parse(line.slice(6))
    : {
        outcome: r.killed ? 'hangs' : 'throws',
        what: strip(r.err).slice(0, 1500) || 'it did not finish in a minute',
      }
  if (v.what) v.what = strip(v.what)
  if (v.outcome === 'right' && id === 'squares') {
    const wasm =
      tool === 'b'
        ? readFileSync(d + '/build/release.wasm')
        : Buffer.from(
            [
              ...readFileSync(d + '/kernel.wasm.ts', 'utf8')
                .match(/BYTES =\s*((?:'[^']*'[\s+]*)+)/)[1]
                .matchAll(/'([^']*)'/g),
            ]
              .map((m) => m[1])
              .join(''),
            'base64'
          )
    const m = await import(G + '/as/node_modules/binaryen/index.js')
    const mod = m.default.readBinary(wasm)
    if (!/(f32x4|f64x2)\.(mul|relaxed_madd)/.test(mod.emitText())) {
      v.outcome = 'wrong'
      v.what = 'it is right, but does not use SIMD'
    }
  }
  return { name, ...v }
}
const names = readdirSync(root).filter((n) => /^[ab]-/.test(n)),
  out = []
let i = 0
await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (i < names.length) out.push(await judge(names[i++]))
  })
)
out.sort((a, b) => a.name.localeCompare(b.name))
writeFileSync(root + '/results.json', JSON.stringify(out, null, 1))
for (const r of out)
  console.log(
    r.name.padEnd(24),
    r.outcome,
    r.what ? '| ' + r.what.replace(/\s+/g, ' ').slice(0, 170) : ''
  )
