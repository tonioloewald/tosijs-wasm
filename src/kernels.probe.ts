/**
 * For the tests: ways to run kernels.
 *
 * `kernelsIn` reads `wasm function name(params): type { body }`, the way tjs-lang and tosijs-3d write a
 * kernel, so that their real ones can be run here as they are. This package's own way is src/read.ts, and this
 * isn't shipped.
 */
import { afterAll } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { run } from './command'
import { compileKernels, NOT_IN_PLACE, type Kernel } from './compiler'
import { writeModule, type ModuleOptions } from './module'
import { readKernels } from './read'
import { library } from '../demo/load'

const closing = (text: string, from: number, open: string, close: string) => {
  for (let i = from, depth = 1; i < text.length; i++) {
    if (text[i] === open) depth++
    else if (text[i] === close && --depth === 0) return i
  }
  throw new Error(`no ${close} for the ${open} before ${from}`)
}

/** A file of kernels, as the command compiles it: its module, loaded. */
export const loadFile = (text: string, more?: ModuleOptions): Promise<any> => {
  const { kernels, options } = readKernels(text, undefined, library)
  return loadWith(kernels, { ...options, ...more })
}

const folders: string[] = []
// `process.on('exit')` never comes in `bun test`
if (process.env.NODE_ENV === 'test')
  afterAll(() =>
    folders
      .splice(0)
      .forEach((dir) => rmSync(dir, { recursive: true, force: true }))
  )
/** A file of kernels with its module beside it, as in a project: what `checkKernels` is given. */
export async function beside(
  text: string
): Promise<{ file: string; kernels: any }> {
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-'))
  folders.push(dir)
  const file = join(dir, 'a.kernels.ts')
  writeFileSync(file, text)
  const said: string[] = []
  if (run([file], dir, (line) => said.push(line)) !== 0)
    throw new Error(said.join('\n'))
  return { file, kernels: await import(join(dir, 'a.wasm.ts')) }
}

/** The `wasm function`s of a text. Its comments may not hold a brace. */
export function kernelsIn(text: string): Kernel[] {
  const kernels: Kernel[] = []
  for (const m of text.matchAll(
    /^(?:export\s+)?wasm\s+function\s+(\w+)\s*\(/gm
  )) {
    const start = m.index! + m[0].length
    const end = closing(text, start, '(', ')')
    const head = /^\s*(?::\s*(\w+)\s*)?\{/.exec(text.slice(end + 1))
    if (!head) throw new Error(`no body for ${m[1]}`)
    const from = end + 1 + head[0].length
    kernels.push({
      id: m[1],
      name: m[1],
      params: text
        .slice(start, end)
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
      returnType: head[1],
      body: text.slice(from, closing(text, from, '{', '}')),
    })
  }
  if (kernels.length === 0) throw new Error('no kernels in the text')
  return kernels
}

export const corpus = (name: string): string =>
  readFileSync(join(import.meta.dir, 'corpus', name), 'utf8')

/** The module `writeModule` writes for these kernels, loaded. A new instance on every call. */
export async function loadWith(
  kernels: Kernel[],
  options?: ModuleOptions
): Promise<any> {
  const dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-'))
  try {
    const file = join(dir, 'kernels.wasm.ts')
    writeFileSync(file, writeModule(kernels, options))
    // it would still work, so that no test would notice
    if (compileKernels(kernels).warnings.includes(NOT_IN_PLACE))
      throw new Error(NOT_IN_PLACE)
    return await import(file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export const load = (kernels: string | Kernel[]): Promise<any> =>
  loadWith(typeof kernels === 'string' ? kernelsIn(kernels) : kernels)

/** Why a text's kernels don't compile. */
export const refusal = (text: string): string => {
  const failed = compileKernels(kernelsIn(text)).results.filter(
    (r) => !r.success
  )
  if (failed.length === 0) throw new Error('every kernel compiled')
  return failed.map((r) => r.error).join('\n')
}

/** A kernel's body run as the JavaScript it also is: what it must agree with. */
export const asJavaScript = (text: string): ((...args: any[]) => any) => {
  const [{ params, body }] = kernelsIn(text)
  return new Function(...params.map((p) => p.split(':')[0].trim()), body) as any
}

/** One kernel, loaded: what most of the compiler's tests call. */
export async function alone(kernel: Kernel): Promise<{
  fn: (...args: any[]) => any
  success: boolean
  error?: string
}> {
  try {
    // most of them say nothing about returning, so ask the body
    const returnType = /\breturn\b/.test(kernel.body) ? 'f64' : undefined
    const { it } = await load([{ returnType, ...kernel, name: 'it' }])
    return { fn: it, success: true }
  } catch (e: any) {
    return { fn: () => NaN, success: false, error: e.message }
  }
}
