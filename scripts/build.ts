/** Builds what npm ships: `dist/index.js`, the command, the check, and the types. */
import { buildSync } from 'esbuild'
import { gzipSync } from 'node:zlib'
import { chmodSync, readFileSync, rmSync } from 'node:fs'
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
const bytes = readFileSync(out)
console.log(
  `dist/index.js: ${(bytes.length / 1000).toFixed(0)} KB, ${(
    gzipSync(bytes).length / 1000
  ).toFixed(0)} KB gzipped`
)

const types = Bun.spawnSync(['bunx', 'tsc', '-p', 'tsconfig.build.json'], {
  cwd: ROOT,
  stdout: 'inherit',
  stderr: 'inherit',
})
if (types.exitCode !== 0) process.exit(types.exitCode)
