/** The command, `tosijs-wasm`: writes `nearest.wasm.ts` beside each `nearest.kernels.ts`. */
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { compileAll, KernelError, moduleOf, WRITTEN } from './module.js'
import { opener, SOURCE } from './open.js'
import { readKernels } from './read.js'
import { checkSize } from './size.js'

const HELP = `tosijs-wasm [--check | --watch] [file or folder …] [-- command]

Writes nearest.wasm.ts beside each nearest.kernels.ts: the kernels as WebAssembly, in a TypeScript
module that imports nothing. Commit it. With no file or folder it looks in this one, and in all that
are in it but node_modules and those that start with a dot.

  --check   writes nothing, and fails if a module is missing or not up to date: for CI
  --watch   goes on, and writes a module again when its kernels change, or a file they import. With a
            command after --, it runs that too, and ends with it: tosijs-wasm --watch -- vite
`

/**
 * Runs it and gives the exit code: 0, or 1 if a file is wrong, or 2 if it was asked wrongly. `opening` is told each
 * file that one of them imports, before it is read.
 */
export function run(
  args: string[],
  cwd: string,
  say: (line: string) => void,
  opening?: (file: string) => void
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
  let files: Set<string>
  try {
    files = find(places, cwd)
  } catch (e) {
    if (!(e instanceof PlaceError)) throw e
    say(e.message)
    return 2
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
      const { kernels, options, limits } = readKernels(
        readFileSync(file, 'utf8'),
        from,
        opener(cwd, opening)
      )
      const was = moduleAt(target)
      if (
        kernels.every((k) => k.internal) &&
        kernels.some((k) => k.forKernels)
      ) {
        compileAll(kernels, from)
        if (was?.startsWith(WRITTEN))
          throw new KernelError(
            `${to} is there, and ${from} is only for other kernels now: delete it`
          )
        say(`${from} is only for other kernels, so it gets no module`)
        continue
      }
      const { text, compiled } = moduleOf(kernels, options)
      const warning = checkSize(compiled, kernels, limits, from, to)
      if (was === text) say(`${to} is up to date`)
      else if (was !== undefined && !was.startsWith(WRITTEN))
        throw new KernelError(
          `${to} is there already, and tosijs-wasm didn't write it: move it, or rename ${from}`
        )
      else if (check) throw new KernelError(outOfDate(to, was))
      else {
        // It isn't there, so what is at its name can only be a link to nowhere.
        if (was === undefined && lstatSync(target, { throwIfNoEntry: false }))
          throw new KernelError(`${to} is a link to a file that isn't there`)
        writeFileSync(target, text)
        say(`wrote ${to}`)
      }
      if (warning) say(warning)
    } catch (e) {
      if (!(e instanceof KernelError)) throw e
      say(e.message)
      wrong = 1
    }
  }
  return wrong
}

class PlaceError extends Error {}

/** The files of kernels in some files and folders, or in this folder if none is given. */
export function find(places: string[], cwd: string): Set<string> {
  const files = new Set<string>()
  for (const place of places.length ? places : ['.']) {
    const path = resolve(cwd, place)
    if (!existsSync(path)) throw new PlaceError(`there is no ${place}`)
    if (statSync(path).isDirectory()) for (const f of within(path)) files.add(f)
    else if (SOURCE.test(path)) files.add(path)
    else
      throw new PlaceError(
        `${place} is not a file of kernels: its name has to end in .kernels.ts`
      )
  }
  return files
}

/** The module that is there, if one is. git may have given it Windows' line ends. */
const moduleAt = (target: string): string | undefined =>
  existsSync(target)
    ? readFileSync(target, 'utf8').replace(/\r\n/g, '\n')
    : undefined

const outOfDate = (to: string, was: string | undefined) =>
  `${to} ${
    was === undefined ? 'is missing' : 'is not up to date'
  }: run tosijs-wasm`

/** What is wrong with the module beside a file of kernels, if it isn't `text`. */
export function stale(file: string, text: string): string | undefined {
  const target = file.replace(SOURCE, '.wasm.ts')
  const was = moduleAt(target)
  return was === text ? undefined : outOfDate(target, was)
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
