/** What npm ships: its types, as each kind of project finds them. */
import { expect, it } from 'bun:test'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from './command'

const ROOT = join(import.meta.dir, '..')
const tsc = (cwd: string, ...args: string[]) =>
  Bun.spawn([join(ROOT, 'node_modules/.bin/tsc'), ...args], { cwd })

it('every entry has its types, under nodenext and for a bundler', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-types-'))
  try {
    const home = join(dir, 'node_modules/tosijs-wasm')
    mkdirSync(home, { recursive: true })
    const { name, type, version, exports } = JSON.parse(
      readFileSync(join(ROOT, 'package.json'), 'utf8')
    )
    writeFileSync(
      join(home, 'package.json'),
      JSON.stringify({ name, type, version, exports })
    )
    writeFileSync(join(dir, 'package.json'), '{"type":"module"}')
    const built = tsc(
      ROOT,
      ...['-p', 'tsconfig.build.json', '--outDir', join(home, 'dist')]
    )
    expect(await new Response(built.stdout).text()).toBe('')
    // as scripts/build.ts does
    for (const name of ['linalg', 'math'])
      copyFileSync(
        join(ROOT, `src/${name}.kernels.ts`),
        join(home, `dist/${name}.kernels.ts`)
      )
    writeFileSync(
      join(dir, 'use.ts'),
      `import { readKernels, writeModule, type Kernel } from 'tosijs-wasm'
import { checkKernels } from 'tosijs-wasm/check'
import { sin } from 'tosijs-wasm/math.kernels'
import type { Checked, f64 } from 'tosijs-wasm/kernel'
// @ts-expect-error: text, so its type was found
export const text: number = writeModule(readKernels('').kernels)
// @ts-expect-error: it needs its calls
checkKernels({ file: '' })
export const x: Checked<f64, () => number, 1> = f32x4_extract_lane(f32x4_splat(1), 0)
export type K = Kernel
// @ts-expect-error: a number, so its type was found
export const s: string = sin(1)
`
    )
    // A package of kernels, as docs/kernels.md says to make one. Its source wouldn't pass the settings below.
    const vectors = join(dir, 'node_modules/vectors')
    mkdirSync(join(vectors, 'src'), { recursive: true })
    writeFileSync(
      join(vectors, 'src/v.kernels.ts'),
      `import type { f32, i32 } from 'tosijs-wasm/kernel'
export function at(v: Float32Array, i: i32): f32 { return v[i] }
export function twice(v: f32x4): f32x4 { const unused = 1; return f32x4_add(v, v) }`
    )
    writeFileSync(
      join(vectors, 'package.json'),
      JSON.stringify({
        name: 'vectors',
        type: 'module',
        exports: {
          './v.kernels': {
            types: './dist/v.kernels.d.ts',
            default: './src/v.kernels.ts',
          },
        },
      })
    )
    const theirs = tsc(
      vectors,
      ...['src/v.kernels.ts', '--outDir', 'dist', '--declaration'],
      ...['--target', 'es2022', '--module', 'nodenext']
    )
    expect(await new Response(theirs.stdout).text()).toBe('')
    writeFileSync(
      join(dir, 'use.kernels.ts'),
      `import type { f64 } from 'tosijs-wasm/kernel'
import { at, twice } from 'vectors/v.kernels'
import { cos } from 'tosijs-wasm/math.kernels'
export function f(v: Float32Array): f64 {
  return at(v, 1) + f32x4_extract_lane(twice(f32x4_load(v, 0)), 2) * cos(0)
}`
    )
    // a memory, and nothing for JavaScript to put in it
    writeFileSync(
      join(dir, 'inside.kernels.ts'),
      `import type { f64, i32 } from 'tosijs-wasm/kernel'
export function four(xs: Float32Array, i: i32): f32x4 { return f32x4_load(xs, i * 4) }
export function area(w: f64, h: f64): f64 { return w * h }`
    )
    // the library, for JavaScript, without writing a kernel
    writeFileSync(
      join(dir, 'passed.kernels.ts'),
      `export { multiply, topMatches as best } from 'tosijs-wasm/linalg.kernels'`
    )
    const lines: string[] = []
    run(['.'], dir, (line) => lines.push(line))
    expect(lines).toEqual([
      'wrote inside.wasm.ts',
      'wrote passed.wasm.ts',
      'wrote use.wasm.ts',
    ])
    const passed = await import(join(dir, 'passed.wasm.ts'))
    const square = Float32Array.of(1, 2, 3, 4)
    const out = new Float32Array(4)
    passed.multiply(square, 0, square, 0, out, 0, 2, 2, 2)
    expect([...out]).toEqual([7, 10, 15, 22])
    expect(Object.keys(passed)).toContain('best')
    const module = await import(join(dir, 'use.wasm.ts'))
    expect(module.f(new Float32Array([1, 2, 3, 4]))).toBe(8)
    writeFileSync(
      join(dir, 'wrong.ts'),
      `import { at } from 'vectors/v.kernels'
// @ts-expect-error: text, so its type was found
at('', 1)`
    )
    const said = await Promise.all(
      [
        ['nodenext', 'nodenext'],
        ['esnext', 'bundler'],
      ].map(([module, moduleResolution]) => {
        const config = `${module}.json`
        writeFileSync(
          join(dir, config),
          JSON.stringify({
            compilerOptions: {
              ...{ module, moduleResolution, strict: true, noEmit: true },
              target: 'es2022',
              lib: ['es2022', 'dom'],
              // node: `check` takes a URL
              types: ['node'],
              typeRoots: [join(ROOT, 'node_modules/@types')],
              // the default, and the one that says when a type isn't found
              skipLibCheck: false,
              noUncheckedIndexedAccess: true,
              noUnusedLocals: true,
              isolatedModules: true,
              verbatimModuleSyntax: true,
            },
            files: ['use.ts', 'wrong.ts'].concat(
              ['use', 'inside', 'passed'].flatMap((f) => [
                `${f}.kernels.ts`,
                `${f}.wasm.ts`,
              ])
            ),
          })
        )
        return new Response(tsc(dir, '-p', config).stdout).text()
      })
    )
    expect(said).toEqual(['', ''])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)
