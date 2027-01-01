/** Finds the files of kernels that a file of kernels imports, as Node does. */
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import { KernelError } from './module.js'
import type { Open } from './read.js'

export const SOURCE = /\.kernels\.ts$/

/**
 * For `readKernels`. Paths are as seen from `cwd`. `opening` is told each file before it is read, even one that
 * isn't there, for a watcher to look at.
 */
export function opener(cwd: string, opening?: (file: string) => void): Open {
  return (path, from) => {
    const importer = resolve(cwd, from)
    const source = path.replace(/\.[jt]s$/, '') + '.ts'
    const file = /^\.{0,2}\//.test(path)
      ? resolve(dirname(importer), source)
      : inPackage(path, source, importer)
    opening?.(file)
    const shown = relative(cwd, file)
    if (!existsSync(file)) throw new KernelError(`there is no ${shown}`)
    return { text: readFileSync(file, 'utf8'), from: shown }
  }
}

/** A file of a package: what its `exports` give, or the file itself where it has none. */
function inPackage(path: string, source: string, importer: string): string {
  const { resolve: find } = createRequire(importer)
  let other: string | undefined
  for (const one of new Set([path, source])) {
    try {
      const file = find(one)
      if (SOURCE.test(file)) return file
      other = file
    } catch {
      // not by this name
    }
  }
  throw new KernelError(
    other === undefined
      ? `there is no \`${path}\` to be found: is its package installed, and do its \`exports\` have it, with a \`default\`?`
      : `\`${path}\` is ${other}, and kernels are only in a file that ends in .kernels.ts: its package has to say so in its \`exports\``
  )
}
