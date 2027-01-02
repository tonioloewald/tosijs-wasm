/**
 * Writes the TypeScript module that loads compiled kernels: one export for each, plus `ready` and, when
 * a kernel takes an array, `space` and `buffer`. It imports nothing, so a library can commit it and
 * emit it with `tsc`.
 *
 * What it does with memory (board #5964, "Memory first"):
 * - one memory for the module, as large as `writeModule` was told, never grown: growing would empty
 *   every array already made in it
 * - what is put in a `space` stays there between calls, and its room is used again after `free`
 * - any other array is copied in for the call, and copied back only if the kernel may write it, which
 *   the compiler knows
 */

import {
  compileKernels,
  ARRAY_TYPES,
  type Kernel,
  type ModuleResult,
} from './compiler.js'

/** Thrown when a kernel does not compile. The message names each one, and why. */
export class KernelError extends Error {
  name = 'KernelError'
}

export interface ModuleOptions {
  /**
   * The room for arrays, in bytes, rounded up to a multiple of 64 KB. 64 MB if it isn't said, and
   * 2 GB at most. It is asked for when the module loads.
   */
  memory?: number
  /** Numbers the module exports beside the kernels. */
  constants?: Record<string, number>
  /** The file the kernels are from. The module names it, and so do messages. */
  from?: string
  /** What is imported from packages, for the module to name: `some-vectors/v.kernels`. */
  packages?: string[]
}

const PAGE = 65536
const MOST = 2 ** 31

/** The text of the `.ts` module for these kernels, each of which needs a `name`. */
export function writeModule(
  kernels: Kernel[],
  options?: ModuleOptions
): string {
  return moduleOf(kernels, options).text
}

/** Bytes as the module has them. That is longer than base64, and smaller once it is gzipped, as most JavaScript is when it is sent. */
export const hexOf = (bytes: ArrayLike<number>) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The text, and what it was made of. */
export function moduleOf(
  kernels: Kernel[],
  {
    memory = 64 * 1024 * 1024,
    constants = {},
    from: file,
    packages = [],
  }: ModuleOptions = {}
): { text: string; compiled: ModuleResult } {
  // what goes in a comment of one line
  const inLine = (text: string) =>
    String(text).replace(/[\r\n\u2028\u2029]+/g, ' ')
  const from = file && inLine(file)
  const wrong = (why: string) =>
    new KernelError(from === undefined ? why : `${from}: ${why}`)
  if (kernels.length === 0) throw wrong('there are no kernels')
  if (!Number.isInteger(memory) || memory <= 0 || memory > MOST)
    throw wrong(`memory is a number of bytes from 1 to ${MOST}, not ${memory}`)
  // those of the file's own kernels, private ones too, and those the module exports
  const own = new Set<string>()
  const given = new Set<string>()
  const check = (name: string, what: string, names: Set<string>) => {
    if (isWord(name)) throw wrong(notAName(name))
    if (RESERVED.has(name))
      throw wrong(
        `the module written has or uses a \`${name}\` of its own: rename the ${what}`
      )
    if (names.has(name))
      throw wrong(
        `two ${
          names === own ? 'kernels' : 'exports'
        } are called \`${name}\`: rename the ${what}`
      )
    names.add(name)
  }
  for (const { name, id, internal, file } of kernels) {
    if (!name || !/^[A-Za-z_][\w$]*$/.test(name))
      throw wrong(`kernel ${id} needs a name to be exported by`)
    // the name of another file's kernel is that file's affair
    if (file === undefined) check(name, 'kernel', own)
    if (!internal) check(name, 'kernel', given)
  }
  for (const name of Object.keys(constants)) {
    if (!/^[A-Za-z_$][\w$]*$/.test(name))
      throw wrong(`a constant can't be called \`${name}\``)
    if (name.startsWith('$'))
      throw wrong(`\`${name}\`: an exported constant can't start with a $`)
    check(name, 'constant', given)
    // its value is written into the module, where text would run
    if (typeof constants[name] !== 'number')
      throw wrong(`\`${name}\` is an exported constant, and has to be a number`)
  }
  const others = kernels.flatMap((k) => (k.forKernels ? [k.name] : []))
  if (kernels.every((k) => k.internal))
    throw wrong(
      others.length
        ? `only other kernels can call \`${others[0]}\`, since JavaScript has no value for a vector, and nothing else is exported`
        : 'no kernel is exported'
    )
  const compiled = compileAll(kernels, from)

  let arrays = false
  let wholes = false
  // Inside the functions it writes, a parameter hides what has its name, so they use only names that
  // start with a $, which no parameter may.
  const exported = compiled.exports.flatMap(
    ({ exportName, params, writes }, i) => {
      const { name, returnType, comment, internal } = kernels[i]
      if (internal) return []
      const typed = params.map((p) => {
        const [param, type = 'f64'] = p.split(':').map((s) => s.trim())
        // it is written into the module, where `[a = run()]` would run
        if (!/^[A-Za-z_$][\w$]*$/.test(param))
          throw wrong(`\`${name}\` can't have a parameter called \`${param}\``)
        if (param.startsWith('$'))
          throw wrong(
            `\`${name}\` has a parameter \`${param}\`: a name can't start with a $`
          )
        const isArray = (ARRAY_TYPES as readonly string[]).includes(type)
        return { param, type, isArray }
      })
      const signature = typed
        .map((p) => `${p.param}: ${p.isArray ? p.type : 'number'}`)
        .join(', ')
      const list = typed.map((p) => p.param).join(', ')
      // WebAssembly would drop a fraction and wrap at 32 bits, and say nothing.
      const whole = typed
        .filter((p) => p.type === 'i32' || p.type === 'int')
        .map(
          ({ param }) =>
            `  if ((${param} | 0) !== ${param}) $notWhole('${name}', '${param}', ${param})\n`
        )
        .join('')
      if (whole) wholes = true
      const returns = returnType === undefined ? 'void' : 'number'
      const back = returnType === undefined ? '' : 'return '
      if (!typed.some((p) => p.isArray))
        return `${about(
          comment
        )}export function ${name}(${signature}): ${returns} {
${whole}  ${back}$kernel('${name}', '${exportName}')(${list})
}`
      arrays = true
      const takes = typed.map((p) =>
        p.isArray
          ? `{ param: '${p.param}', Type: ${p.type}, writes: ${writes.includes(
              p.param
            )} }`
          : 'null'
      )
      const says =
        writes.length === 0
          ? 'Only reads its arrays.'
          : `Writes ${writes.map((w) => `\`${w}\``).join(', ')}.`
      return `const $takes${i}: readonly ($Take | null)[] = [
  ${takes.join(',\n  ')},
]
${about(comment, says)}export function ${name}(${signature}): ${returns} {
${whole}  ${back}$run('${name}', '${exportName}', $takes${i}, [${list}])
}`
    }
  )
  // each once, in lines
  const licenses = [
    ...new Set(kernels.flatMap(({ license }) => (license ? [license] : []))),
  ].flatMap((license) => ['', ...license.split('\n')])
  const bytes = Math.ceil(memory / PAGE) * PAGE
  const numbers = Object.entries(constants)
    .map(([name, value]) => {
      const text = Object.is(value, -0) ? '-0' : String(value)
      return `export const ${name}: number = ${text}\n`
    })
    .join('')
  const text = `${head(from)}${
    others.length
      ? `// Exported only for other kernels: ${others.join(', ')}\n`
      : ''
  }${
    packages.length
      ? `// With kernels from: ${packages.map(inLine).join(', ')}\n`
      : ''
  }${licenses.map((line) => `// ${inLine(line)}`.trimEnd() + '\n').join('')}
const $BYTES =
  '${hexOf(compiled.bytes)}'
${arrays || compiled.needsMemory ? memoryOf(bytes) : NO_MEMORY}
${START}${wholes ? NOT_WHOLE : ''}
${arrays ? ARRAYS : ''}
${numbers}${exported.join('\n\n')}
`
  return { text, compiled }
}

/** The kernels, compiled, or a `KernelError` that says all that is wrong with them, and where. */
export function compileAll(kernels: Kernel[], from?: string): ModuleResult {
  const compiled = compileKernels(kernels)
  const failed = compiled.results.flatMap((r, i) => {
    const { name, line: first, file = from } = kernels[i]
    return r.success
      ? []
      : file === undefined
      ? [`\`${name}\` did not compile: ${r.error}`]
      : r.problems!.map(
          ({ message, line = first }) =>
            `${file}:${line}: \`${name}\`: ${message}`
        )
  })
  if (failed.length > 0) throw new KernelError([...new Set(failed)].join('\n'))
  return compiled
}

/** The names a module exports, and the globals it uses. Its other names start with a $. */
const RESERVED = new Set(
  (
    'ready space buffer Space TypedArray ArrayType ' +
    'WebAssembly parseInt WeakMap Math Object Error TypeError RangeError Promise Uint8Array ' +
    'ArrayBuffer Array Number String Set Function undefined ' +
    ARRAY_TYPES.join(' ')
  ).split(' ')
)

const WORDS = new Set(
  (
    'arguments await break case catch class const continue debugger default delete do else enum eval export extends ' +
    'false finally for function if implements import in instanceof interface let new null package private protected ' +
    'public return static super switch this throw true try typeof var void while with yield __proto__'
  ).split(' ')
)

/** Whether JavaScript has a use of its own for it, so that no function or constant of a module can be called that. */
export const isWord = (name: string) => WORDS.has(name)
export const notAName = (name: string) =>
  `nothing can be called \`${name}\`, which is a word of JavaScript: give it another name`

/** What every module starts with, so that the command only writes over its own. */
export const WRITTEN = '// Written by tosijs-wasm'

const head = (from?: string) => `${WRITTEN}${
  from === undefined
    ? '. To change it, change the kernels and write it again.'
    : ` from ${from
        .split(/[/\\]/)
        .pop()}. To change it, change that and run tosijs-wasm.`
}
/* eslint-disable */
`

/** The comment above a kernel: its own, and what is known about its arrays. */
function about(comment?: string, says?: string): string {
  if (!comment) return says ? `/** ${says} */\n` : ''
  const lines = [
    ...comment.replaceAll('*/', '* /').split('\n'),
    ...(says ? ['', says] : []),
  ]
  return `/**\n${lines.map((l) => ` * ${l}`.trimEnd()).join('\n')}\n */\n`
}

const NO_MEMORY = `const $imports: WebAssembly.Imports = {}
const $memoryFailure: unknown = undefined`

const memoryOf = (bytes: number) => `const $MEMORY_BYTES = ${bytes}
let $memoryFailure: unknown
/** None where there is no WebAssembly, or not this much room: a space then makes ordinary arrays. */
const $memory: WebAssembly.Memory | undefined = (() => {
  const pages = $MEMORY_BYTES / 65536
  try {
    return new WebAssembly.Memory({ initial: pages, maximum: pages })
  } catch (e) {
    $memoryFailure = e
    return undefined
  }
})()
const $imports: WebAssembly.Imports = $memory ? { env: { memory: $memory } } : {}`

// The first try is synchronous, so a kernel can be called as soon as it is imported. A browser's
// main thread refuses that for a large module, and an engine with no compiler to spare can throw
// from either call (tosijs-ui saw it in Firefox), so both are guarded.
const START = `let $compute: Record<string, (...args: number[]) => number> | undefined
let $failure: unknown

/**
 * Resolves when the kernels can be called, which is usually at once. Rejects, saying why, where they
 * never can be: no WebAssembly, or a page whose security policy forbids it.
 */
export const ready: Promise<void> = $start()
ready.catch((e) => ($failure = e))

function $start(): Promise<void> {
  if ($memoryFailure !== undefined) {
    $failure = $memoryFailure
    return Promise.reject($memoryFailure)
  }
  const use = (instance: WebAssembly.Instance) => {
    $compute = instance.exports as unknown as typeof $compute
  }
  const bytes = new Uint8Array($BYTES.length / 2)
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = parseInt($BYTES.slice(2 * i, 2 * i + 2), 16)
  try {
    use(new WebAssembly.Instance(new WebAssembly.Module(bytes), $imports))
    return Promise.resolve()
  } catch {
    try {
      return WebAssembly.instantiate(bytes, $imports).then((made) =>
        use(made.instance)
      )
    } catch (e) {
      $failure = e
      return Promise.reject(e)
    }
  }
}

function $kernel(name: string, exported: string) {
  if ($compute) return $compute[exported]!
  if ($failure !== undefined)
    throw new Error(\`'\${name}' can't run here: \${$failure}\`)
  throw new Error(\`'\${name}' isn't ready: await \\\`ready\\\` first\`)
}
`

const NOT_WHOLE = `
function $notWhole(name: string, param: string, given: number): never {
  throw new RangeError(
    \`'\${name}' takes a whole number of 32 bits for '\${param}', not \${given}: give it Math.trunc(\${param}), or \${param} | 0 to wrap round\`
  )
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
/** A part of the memory that is in use. */
interface $Block {
  at: number
  size: number
}
/** How a kernel takes an array. */
interface $Take {
  param: string
  Type: ArrayType<TypedArray>
  writes: boolean
}
/** Where an array that stays between calls is. */
interface $Place {
  at: number
  Type: unknown
  /** The kernels' copy of an array of yours, or nothing for one that is itself in there. */
  copy?: TypedArray
  freed?: boolean
}
/** An array of the call that is being made. */
interface $Placed {
  how: $Take
  given: TypedArray
  at: number
  /** the copy made for this call, and its room */
  copy?: TypedArray
  block?: $Block
}

/** Arrays that stay in the kernels' memory until the space is freed. */
export interface Space {
  /** A new array of zeros in the kernels' memory, which a call uses where it is. */
  buffer<T extends TypedArray>(Type: ArrayType<T>, length: number): T
  /**
   * Copies an array of yours in, once, and gives it back. Calls with that same array then use the copy.
   * When you change the array, say so with \`changed\`; what a kernel writes to it needs no telling.
   */
  keep<T extends TypedArray>(array: T): T
  /** Copies an array that is kept in again. */
  changed(array: TypedArray): void
  /**
   * Gives the room back. Arrays made by \`buffer\` can't be used after this, and a kernel refuses them.
   * An array that was kept is an ordinary one again.
   */
  free(): void
}

/** What is in use, in order of address. */
const $taken: $Block[] = []
/** Every array that stays, whichever space it is in. */
const $places = new WeakMap<object, $Place>()
/** The arrays of yours that are kept. */
const $keeping = new Set<TypedArray>()
const $KINDS = [
  Float32Array,
  Float64Array,
  Int8Array,
  Uint8Array,
  Int16Array,
  Uint16Array,
  Int32Array,
] as unknown as readonly (ArrayType<TypedArray> & Function)[]

/** The first free room of this size. */
function $claim(bytes: number, what: string): $Block {
  const size = Math.max(16, Math.ceil(bytes / 16) * 16)
  let at = 0
  let i = 0
  let largest = 0
  for (; i < $taken.length; i++) {
    const next = $taken[i]!
    if (next.at - at >= size) break
    largest = Math.max(largest, next.at - at)
    at = next.at + next.size
  }
  if (i === $taken.length && !(at + size <= $MEMORY_BYTES))
    throw new RangeError(
      \`no room for \${what}: \${bytes} bytes, and the largest free piece is \${Math.max(
        largest,
        $MEMORY_BYTES - at
      )} of \${$MEMORY_BYTES}\`
    )
  const block = { at, size }
  $taken.splice(i, 0, block)
  return block
}

function $release(block: $Block): void {
  $taken.splice($taken.indexOf(block), 1)
}

/** Room for arrays that belong together, such as those of one body. Free it when that goes. */
export function space(): Space {
  const blocks: $Block[] = []
  const buffers: $Place[] = []
  const kept: TypedArray[] = []
  let freed = false
  const live = () => {
    if (freed) throw new Error('this space was freed')
  }
  return {
    buffer(Type, length) {
      live()
      if (!Number.isInteger(length) || length < 0)
        throw new RangeError(\`a buffer can't have a length of \${length}\`)
      const size = length * Type.BYTES_PER_ELEMENT
      if (!$memory) return new Type(new ArrayBuffer(size), 0, length)
      const block = $claim(size, 'a buffer')
      blocks.push(block)
      const made = new Type($memory.buffer, block.at, length)
      made.fill(0) // the room may have been used before
      const place: $Place = { at: block.at, Type }
      buffers.push(place)
      $places.set(made, place)
      return made
    },
    keep(array) {
      live()
      const Type = $KINDS.find((Kind) => (array as unknown) instanceof Kind)
      if (!Type)
        throw new TypeError(\`only an array a kernel can take can be kept\`)
      if (!$memory) return array
      if ($places.has(array) || array.buffer === $memory.buffer)
        throw new Error(
          "this array is in the kernels' memory already, so it can't be kept"
        )
      if ($sharesKept(array))
        throw new Error(
          "this array shares memory with one that is kept, so it can't be kept too"
        )
      const block = $claim(array.byteLength, 'an array to keep')
      blocks.push(block)
      const copy = new Type($memory.buffer, block.at, array.length)
      copy.set(array)
      $places.set(array, { at: block.at, Type, copy })
      kept.push(array)
      $keeping.add(array)
      return array
    },
    changed(array) {
      live()
      if (!$memory) return
      if (!kept.includes(array))
        throw new Error("this space doesn't keep that array")
      $places.get(array)!.copy!.set(array)
    },
    free() {
      if (freed) return
      freed = true
      for (const block of blocks) $release(block)
      for (const place of buffers) place.freed = true
      for (const array of kept) {
        $places.delete(array)
        $keeping.delete(array)
      }
    },
  }
}

const $always = space()
/** An array in the kernels' memory for good. In a \`space\`, its room can be given back. */
export function buffer<T extends TypedArray>(
  Type: ArrayType<T>,
  length: number
): T {
  return $always.buffer(Type, length)
}

/** Do two arrays share any memory outside the kernels'? */
function $overlap(a: TypedArray, b: TypedArray): boolean {
  if (a === b) return true
  return (
    ArrayBuffer.isView(a) &&
    ArrayBuffer.isView(b) &&
    a.buffer === b.buffer &&
    a.byteOffset < b.byteOffset + b.byteLength &&
    b.byteOffset < a.byteOffset + a.byteLength
  )
}

/** Does an array that isn't kept share memory with one that is? Then its copy would be left behind. */
function $sharesKept(array: TypedArray): boolean {
  for (const kept of $keeping)
    if (kept !== array && $overlap(kept, array)) return true
  return false
}

/**
 * Adds an array to the call: where it is, if it stays in the kernels' memory, or in a copy made for
 * the call.
 */
function $placeIn(
  call: $Placed[],
  name: string,
  how: $Take,
  given: TypedArray
): number {
  const { param, Type, writes } = how
  if (
    !Array.isArray(given) &&
    !(ArrayBuffer.isView(given) && 'length' in given)
  )
    throw new TypeError(
      \`'\${name}' expects a \${Type.name} for '\${param}', got \${
        given === null ? 'null' : typeof given
      }\`
    )
  const place = $places.get(given)
  if (place?.freed)
    throw new Error(
      \`'\${name}' was given '\${param}' after the space it was in was freed\`
    )
  // A view somebody made of our memory: it can't be told from one whose room was given back, and is
  // somebody else's now.
  if (!place && given.buffer === $memory!.buffer)
    throw new TypeError(
      \`'\${name}' was given a part of a buffer for '\${param}': pass the buffer itself, and where to start as a number\`
    )
  if (writes && !place && $sharesKept(given))
    throw new TypeError(
      \`'\${name}' was given an array for '\${param}' that shares memory with one that is kept, and writes to it: pass the one that is kept\`
    )
  // It has one address already if it stays, or if this call has it under another name.
  const found =
    place?.Type === Type
      ? place
      : call.find((o) => o.given === given && o.how.Type === Type)
  // Two copies of the same memory wouldn't see what is written to the other.
  const apart = call.find(
    (o) =>
      (writes || o.how.writes) && o.at !== found?.at && $overlap(given, o.given)
  )
  if (apart)
    throw new TypeError(
      \`'\${name}' was given '\${apart.how.param}' and '\${param}' that share memory, and writes to it: pass one array for both, and where to start as numbers\`
    )
  if (found) {
    const placed: $Placed = { how, given, at: found.at }
    if (found.copy) placed.copy = found.copy
    call.push(placed)
    return found.at
  }
  const block = $claim(
    given.length * Type.BYTES_PER_ELEMENT,
    \`the copy of '\${param}' that '\${name}' needs\`
  )
  const copy = new Type($memory!.buffer, block.at, given.length)
  call.push({ how, given, at: block.at, copy, block }) // first, so that its room is given back
  copy.set(given)
  // A whole number would be cut off or wrap round, and nobody would know.
  if (!(given instanceof (Type as unknown as Function)) && !/^F/.test(Type.name))
    for (let i = 0; i < given.length; i++)
      if (copy[i] !== given[i])
        throw new RangeError(
          \`'\${name}' takes a \${Type.name}, and '\${param}' holds \${given[i]} at [\${i}], which can't be in one\`
        )
  return block.at
}

/** Copies what a kernel wrote back to the array it was given. */
function $copyBack({ how, given, copy }: $Placed): void {
  if (!how.writes || !copy) return
  if (given instanceof (how.Type as unknown as Function)) given.set(copy)
  else {
    // It was converted on the way in, so only what the kernel changed goes back: a Float32Array's 1.1
    // isn't JavaScript's.
    const was = new how.Type(given)
    for (let i = 0; i < given.length; i++)
      if (!Object.is(was[i], copy[i])) given[i] = copy[i]!
  }
  const kept = $places.get(given)?.copy
  if (kept && kept !== copy) kept.set(given)
}

/** Calls a kernel that takes arrays. */
function $run(
  name: string,
  exported: string,
  takes: readonly ($Take | null)[],
  given: readonly (TypedArray | number)[]
): number {
  const run = $kernel(name, exported)
  const call: $Placed[] = []
  try {
    const args = given.map((value, i) => {
      const how = takes[i]
      return how
        ? $placeIn(call, name, how, value as TypedArray)
        : (value as number)
    })
    try {
      return run(...args)
    } finally {
      // even if it stopped half way, as JavaScript would leave them
      call.forEach($copyBack)
    }
  } finally {
    for (const { block } of call) if (block) $release(block)
  }
}
`
