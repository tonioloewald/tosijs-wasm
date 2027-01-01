/** Builds what npm ships: `dist/index.js`, the command, the check, and the types. */
import { buildSync } from 'esbuild'
import { gzipSync } from 'node:zlib'
import { chmodSync, copyFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '..')
const out = join(ROOT, 'dist/index.js')
rmSync(join(ROOT, 'dist'), { recursive: true, force: true })
buildSync({
  entryPoints: [join(ROOT, 'src/index.ts')],
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  minify: true,
  sourcemap: true,
  external: ['acorn'],
})
buildSync({
  entryPoints: [join(ROOT, 'src/cli.ts'), join(ROOT, 'src/check.ts')],
  outdir: join(ROOT, 'dist'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  minify: true,
  external: ['acorn'],
})
chmodSync(join(ROOT, 'dist/cli.js'), 0o755)
// for other kernels to import: it is compiled into their modules
for (const name of ['linalg', 'math'])
  copyFileSync(
    join(ROOT, `src/${name}.kernels.ts`),
    join(ROOT, `dist/${name}.kernels.ts`)
  )
for (const name of ['index', 'cli', 'check']) {
  const bytes = readFileSync(join(ROOT, `dist/${name}.js`))
  const size = (n: number) => `${(n / 1000).toFixed(0)} KB`
  console.log(
    `dist/${name}.js: ${size(bytes.length)}, ${size(
      gzipSync(bytes).length
    )} gzipped`
  )
}

const types = Bun.spawnSync(['bunx', 'tsc', '-p', 'tsconfig.build.json'], {
  cwd: ROOT,
  stdout: 'inherit',
  stderr: 'inherit',
})
if (types.exitCode !== 0) process.exit(types.exitCode)
