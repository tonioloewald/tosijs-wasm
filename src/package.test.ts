/** What npm ships: its types, as each kind of project finds them. */
import { expect, it } from 'bun:test'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
    writeFileSync(
      join(dir, 'use.ts'),
      `import { readKernels, writeModule, type Kernel } from 'tosijs-wasm'
import { checkKernels } from 'tosijs-wasm/check'
import type { Checked, f64 } from 'tosijs-wasm/kernel'
// @ts-expect-error: text, so its type was found
export const text: number = writeModule(readKernels('').kernels)
// @ts-expect-error: it needs its calls
checkKernels({ file: '' })
export const x: Checked<f64, () => number, 1> = f32x4_extract_lane(f32x4_splat(1), 0)
export type K = Kernel
`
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
            },
            files: ['use.ts'],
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
