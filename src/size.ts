/**
 * How much there is to download for a module, and what to do when that is a lot. It is counted as it is sent, gzipped,
 * and only the WebAssembly: what a module has beside it is about 2 KB, whatever its kernels are. For the command: it
 * needs Node.
 */
import { gzipSync } from 'node:zlib'
import type { Kernel, ModuleResult } from './compiler.js'
import { hexOf, KernelError } from './module.js'
import type { Limits } from './read.js'

// The whole library of mathematics is 4 KB, and so is that of linear algebra.
const WARN = 8 * 1024
const MAX = 64 * 1024
/** How often a kernel is written in another before that is worth a word. */
const OFTEN = 10

const gzipped = (code: ArrayLike<number>) =>
  gzipSync(hexOf(code), { level: 9 }).length

const sizeOf = (bytes: number) =>
  bytes < 1024
    ? `${bytes} bytes`
    : `${(bytes / 1024).toFixed(bytes % 1024 ? 1 : 0)} KB`

/**
 * The warning for a module that is large, if it is. Throws a `KernelError` for one that is larger than it may be.
 * `from` is the file of kernels, and `to` the module.
 */
export function checkSize(
  { bytes, parts }: ModuleResult,
  kernels: Kernel[],
  { warn = WARN, max = MAX }: Limits,
  from: string,
  to: string
): string | undefined {
  for (const [name, limit] of [
    ['WARN_GZIPPED', warn],
    ['MAX_GZIPPED', max],
  ] as const)
    if (!Number.isInteger(limit) || limit <= 0)
      throw new KernelError(
        `${from}: ${name} is a number of bytes, from 1, and not ${limit}`
      )
  const size = gzipped(bytes)
  const over = size > max
  if (!over && size <= warn) return undefined

  const named = (kernel: number) => `\`${kernels[kernel].name}\``
  const largest = parts
    .map(({ kernel, code, placed }) => ({
      kernel,
      size: gzipped(code),
      often: [...placed].filter(([, times]) => times >= OFTEN),
    }))
    .sort((a, b) => b.size - a.size)
    .slice(0, 3)
  const which = largest.map(({ kernel, size, often }) =>
    [
      `${named(kernel)} ${sizeOf(size)}`,
      ...often.map(
        ([to, times]) => `${named(to)} written in it ${times} times`
      ),
    ].join(', with ')
  )
  const again = [...new Set(largest.flatMap((k) => k.often.map(([to]) => to)))]
  const todo = [
    again.length
      ? `call ${again.map(named).join(' and ')} in a loop`
      : 'write lines that repeat as a loop',
    ...(kernels.filter((k) => !k.internal).length > 1
      ? [
          "put kernels that aren't always needed in a file of their own, which gets a module of its own",
        ]
      : []),
  ]
  // a power of two, with room to grow, so that it doesn't come back at the next change
  const enough = 2 ** Math.ceil(Math.log2(Math.max(1024, size * 1.2)))
  const setting = `const ${over ? 'MAX' : 'WARN'}_GZIPPED = ${
    enough > 1024 ? `${enough / 1024} * ` : ''
  }1024`
  const has = `${sizeOf(size)} of WebAssembly, gzipped, and`
  const said = `${
    over
      ? `${from}: its module would have ${has} ${sizeOf(
          max
        )} is the most, so it isn't written`
      : `warning: ${to} has ${has} more than ${sizeOf(
          warn
        )} is a lot to download`
  }
  The largest: ${which.join('; ')}.
  To make it smaller, ${todo.join(', or ')}.
  If it is worth its size, say so with \`${setting}\` in ${from}.`
  if (over) throw new KernelError(said)
  return said
}
