/**
 * Writes the TypeScript module that loads compiled kernels: one export for each, plus `buffer`,
 * `ready` and nothing else. It imports nothing, so a library can commit it and emit it with `tsc`.
 *
 * What it does with memory is what tjs-lang's loader did, and it is due to be replaced (board
 * #5964, "Memory first"):
 * - one memory of 64 MB for the module, never grown and never given back
 * - an array made by `buffer` is passed as it is; any other is copied in and copied out on every
 *   call, even when the kernel only reads it
 */

import { compileKernels, ARRAY_TYPES, type Kernel } from './compiler'

/** Thrown when a kernel does not compile. The message names each one, and why. */
export class KernelError extends Error {
  name = 'KernelError'
}

/** The text of the `.ts` module for these kernels, each of which needs a `name`. */
export function writeModule(kernels: Kernel[]): string {
  if (kernels.length === 0) throw new KernelError('there are no kernels')
  const names = new Set<string>()
  for (const { name, id } of kernels) {
    if (!name || !/^[A-Za-z_$][\w$]*$/.test(name))
      throw new KernelError(`kernel ${id} needs a name to be exported by`)
    if (RESERVED.has(name) || names.has(name))
      throw new KernelError(
        `two exports are called \`${name}\`: rename the kernel`
      )
    names.add(name)
  }
  const compiled = compileKernels(kernels)
  const failed = compiled.results.flatMap((r, i) =>
    r.success ? [] : [`\`${kernels[i].name}\` did not compile: ${r.error}`]
  )
  if (failed.length > 0) throw new KernelError(failed.join('\n'))

  const exported = compiled.exports.map(({ exportName, params }, i) => {
    const { name, returnType } = kernels[i]
    const typed = params.map((p) => {
      const [param, type = 'f64'] = p.split(':').map((s) => s.trim())
      const isArray = (ARRAY_TYPES as readonly string[]).includes(type)
      return { param, type, isArray }
    })
    const signature = typed
      .map((p) => `${p.param}: ${p.isArray ? p.type : 'number'}`)
      .join(', ')
    const args = typed.map((p) =>
      p.isArray ? `place(call, '${p.param}', ${p.type}, ${p.param})` : p.param
    )
    const returns = returnType === undefined ? 'void' : 'number'
    const arrays = typed.some((p) => p.isArray)
    const run = `kernel('${name}', '${exportName}')(${args.join(', ')})`
    return arrays
      ? `export function ${name}(${signature}): ${returns} {
  const call: Call = { name: '${name}', top, back: [] }
  const result = ${run}
  for (const back of call.back) back()
  return result${returns === 'void' ? ' as unknown as void' : ''}
}`
      : `export function ${name}(${signature}): ${returns} {
  return ${run}${returns === 'void' ? ' as unknown as void' : ''}
}`
  })
  const needsMemory =
    compiled.needsMemory || exported.some((e) => e.includes('place('))
  const base64 = btoa(String.fromCharCode(...compiled.bytes))
  return `${HEAD}
const BYTES =
  '${base64}'
${needsMemory ? MEMORY : NO_MEMORY}
${START}
${needsMemory ? ARRAYS : ''}
${exported.join('\n\n')}
`
}

/** Names the module itself declares. */
const RESERVED = new Set(
  (
    'BYTES MEMORY_BYTES memory imports compute failure top ready bytes start kernel buffer place ' +
    'Call TypedArray ArrayType WebAssembly atob'
  ).split(' ')
)

const HEAD = `// Written by tosijs-wasm. To change it, change the kernels and write it again.
/* eslint-disable */
`

const NO_MEMORY = `const imports: WebAssembly.Imports = {}`

const MEMORY = `const MEMORY_BYTES = 64 * 1024 * 1024
/** None where there is no WebAssembly: \`buffer\` then makes ordinary arrays. */
const memory: WebAssembly.Memory | undefined = (() => {
  try {
    return new WebAssembly.Memory({ initial: MEMORY_BYTES / 65536 })
  } catch {
    return undefined
  }
})()
const imports: WebAssembly.Imports = memory ? { env: { memory } } : {}
/** Where the next buffer goes. Nothing gives one back yet. */
let top = 0`

// The first try is synchronous, so a kernel can be called as soon as it is imported. A browser's
// main thread refuses that for a large module, and an engine with no compiler to spare can throw
// from either call (tosijs-ui saw it in Firefox), so both are guarded.
const START = `let compute: Record<string, (...args: number[]) => number> | undefined
let failure: unknown

/**
 * Resolves when the kernels can be called, which is usually at once. Rejects, saying why, where they
 * never can be: no WebAssembly, or a page whose security policy forbids it.
 */
export const ready: Promise<void> = start()
ready.catch((e) => (failure = e))

function start(): Promise<void> {
  const use = (instance: WebAssembly.Instance) => {
    compute = instance.exports as unknown as typeof compute
  }
  const bytes = Uint8Array.from(atob(BYTES), (c) => c.charCodeAt(0))
  try {
    use(new WebAssembly.Instance(new WebAssembly.Module(bytes), imports))
    return Promise.resolve()
  } catch {
    try {
      return WebAssembly.instantiate(bytes, imports).then((made) =>
        use(made.instance)
      )
    } catch (e) {
      failure = e
      return Promise.reject(e)
    }
  }
}

function kernel(name: string, exported: string) {
  if (compute) return compute[exported]!
  if (failure !== undefined)
    throw new Error(\`'\${name}' can't run here: \${failure}\`)
  throw new Error(\`'\${name}' isn't ready: await \\\`ready\\\` first\`)
}
`

const ARRAYS = `type TypedArray =
  | Float32Array
  | Float64Array
  | Int8Array
  | Uint8Array
  | Int16Array
  | Uint16Array
  | Int32Array
interface ArrayType<T> {
  readonly name: string
  readonly BYTES_PER_ELEMENT: number
  new (buffer: ArrayBuffer, offset: number, length: number): T
  new (from: ArrayLike<number>): T
}
interface Call {
  name: string
  /** where the next array copied in for this call goes */
  top: number
  /** copies each array out again */
  back: (() => void)[]
}

/** A typed array in the kernels' own memory, which a call passes without copying it. */
export function buffer<T extends TypedArray>(
  Type: ArrayType<T>,
  length: number
): T {
  const size = length * Type.BYTES_PER_ELEMENT
  if (!memory) return new Type(new ArrayBuffer(size), 0, length)
  const at = (top + 15) & ~15
  if (at + size > MEMORY_BYTES)
    throw new RangeError(
      \`no room for \${size} bytes: \${MEMORY_BYTES - at} of \${MEMORY_BYTES} are left\`
    )
  const made = new Type(memory.buffer, at, length)
  top = at + size
  return made
}

/**
 * The address of an array for a call. An array of the right kind in the kernels' memory is there
 * already. Any other list of numbers is copied in as the declared kind and copied back after.
 * Anything else is refused: passed through, it was address 0, and the kernel wrote over whatever
 * lived there.
 */
function place<T extends TypedArray>(
  call: Call,
  param: string,
  Type: ArrayType<T>,
  given: T
): number {
  if (!memory) return 0
  if (given instanceof Type && given.buffer === memory.buffer)
    return given.byteOffset
  if (!Array.isArray(given) && !ArrayBuffer.isView(given))
    throw new TypeError(
      \`'\${call.name}' expects a \${Type.name} for '\${param}', got \${
        given === null ? 'null' : typeof given
      }\`
    )
  const at = (call.top + 15) & ~15
  const size = given.length * Type.BYTES_PER_ELEMENT
  if (at + size > MEMORY_BYTES)
    throw new RangeError(
      \`'\${call.name}' has no room to copy '\${param}' in: \${size} bytes, and \${
        MEMORY_BYTES - at
      } of \${MEMORY_BYTES} are left\`
    )
  const inside = new Type(memory.buffer, at, given.length)
  inside.set(given)
  call.top = at + size
  call.back.push(() => {
    for (let i = 0; i < given.length; i++) given[i] = inside[i]!
  })
  return at
}
`
