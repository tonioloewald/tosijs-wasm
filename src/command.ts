/** The command, `tosijs-wasm`: writes `nearest.wasm.ts` beside each `nearest.kernels.ts`. */
import {
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { KernelError, WRITTEN, writeModule } from './module'
import { readKernels } from './read'

const HELP = `tosijs-wasm [--check] [file or folder …]

Writes nearest.wasm.ts beside each nearest.kernels.ts: the kernels as WebAssembly, in a TypeScript
module that imports nothing. Commit it. With no file or folder it looks in this one, and in all that
are in it but node_modules and those that start with a dot.

  --check   writes nothing, and fails if a module is missing or not up to date: for CI
`

const SOURCE = /\.kernels\.ts$/

/** Runs it and gives the exit code: 0, or 1 if a file is wrong, or 2 if it was asked wrongly. */
export function run(
  args: string[],
  cwd: string,
  say: (line: string) => void
): number {
  if (args.includes('--help') || args.includes('-h')) {
    say(HELP)
    return 0
  }
  const check = args.includes('--check')
  const unknown = args.find((a) => a.startsWith('-') && a !== '--check')
  if (unknown) {
    say(`there is no ${unknown}\n\n${HELP}`)
    return 2
  }
  const places = args.filter((a) => a !== '--check')
  const files = new Set<string>()
  for (const place of places.length ? places : ['.']) {
    const path = resolve(cwd, place)
    if (!existsSync(path)) {
      say(`there is no ${place}`)
      return 2
    }
    if (statSync(path).isDirectory()) for (const f of within(path)) files.add(f)
    else if (SOURCE.test(path)) files.add(path)
    else {
      say(
        `${place} is not a file of kernels: its name has to end in .kernels.ts`
      )
      return 2
    }
  }
  if (files.size === 0) {
    say('there is no file that ends in .kernels.ts here')
    return 2
  }
  let wrong = 0
  for (const file of files) {
    const from = relative(cwd, file)
    const to = from.replace(SOURCE, '.wasm.ts')
    const target = file.replace(SOURCE, '.wasm.ts')
    try {
      const { kernels, options } = readKernels(readFileSync(file, 'utf8'), from)
      const text = writeModule(kernels, options)
      // git may have given it Windows' line ends
      const was = existsSync(target)
        ? readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
        : undefined
      if (was === text) say(`${to} is up to date`)
      else if (was !== undefined && !was.startsWith(WRITTEN))
        throw new KernelError(
          `${to} is there already, and tosijs-wasm didn't write it: move it, or rename ${from}`
        )
      else if (check)
        throw new KernelError(
          `${to} ${
            was === undefined ? 'is missing' : 'is not up to date'
          }: run tosijs-wasm`
        )
      else {
        writeFileSync(target, text)
        say(`wrote ${to}`)
      }
    } catch (e) {
      if (!(e instanceof KernelError)) throw e
      say(e.message)
      wrong = 1
    }
  }
  return wrong
}

/** The files of kernels in a folder, in order. */
function within(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const path = join(folder, entry.name)
      if (entry.isDirectory())
        return entry.name === 'node_modules' || entry.name.startsWith('.')
          ? []
          : within(path)
      return SOURCE.test(entry.name) ? [path] : []
    })
}
