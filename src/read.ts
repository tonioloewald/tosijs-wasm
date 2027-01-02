/**
 * Reads a file of kernels, `nearest.kernels.ts`: a TypeScript file where every function is a kernel
 * (the owner's choice, board #6031).
 *
 *     import type { f64, i32 } from 'tosijs-wasm/kernel'
 *
 *     const STEP = 4
 *
 *     export function sum(xs: Float64Array, n: i32): f64 { … }
 *
 * It can import kernels and constants from other such files. Those it uses are compiled into its own module, which
 * so still imports nothing. With `export { dot } from './vectors.kernels'` it exports them as well.
 *
 * It holds nothing else, and what else it holds is refused: it would be missing from the module without a
 * word. TypeScript isn't needed to read it. The types that can stand here are few, and the bodies are
 * JavaScript once `let n: i32` (the compiler's work) and `xs[i]!` are seen to.
 */
import * as acorn from 'acorn'
import {
  EVERYWHERE,
  NUMBER_TYPES,
  takenForOperation,
  vectorIn,
  writtenWhole,
  type Constant,
  type Kernel,
} from './compiler.js'
import { isWord, KernelError, notAName, type ModuleOptions } from './module.js'

/** What `writeModule` takes: `writeModule(file.kernels, file.options)`. */
export interface KernelFile {
  kernels: Kernel[]
  options: ModuleOptions
  /** What the file says about its size. Only the command looks at that, and not `writeModule`. */
  limits: Limits
}

/** In bytes, gzipped: from where the command warns, and from where it writes no module. */
export interface Limits {
  warn?: number
  max?: number
}

/**
 * Opens a file that another one imports: `path` is as the import says it, `./vectors.kernels`, and `importer` is the
 * file it is in. Gives its text, and the one name it has for messages and for what it imports itself.
 * Throws a `KernelError` if there is none.
 */
export type Open = (
  path: string,
  importer: string
) => { text: string; from: string }

/**
 * The kernels of a file, and of the files it imports those that it uses. `from` is its path, for messages and for
 * the module's first line. Without `open` it can't import any.
 */
export function readKernels(
  text: string,
  from = 'kernels.ts',
  open?: Open
): KernelFile {
  const file = readOne(text, from, open, new Map(), [from])
  const { kernels, options, limits } = file
  const packages = new Set(file.packages)
  const done = (all: Kernel[]): KernelFile => {
    if (packages.size) options.packages = [...packages].sort()
    return { kernels: all, options, limits }
  }
  if (file.reach.size === kernels.length && !file.passes.size)
    return done(kernels)

  // Two files may have kernels of the same name, so each kernel says which ones its calls mean.
  const queue = [
    ...kernels.map((kernel) => ({ kernel, file })),
    ...file.passes.keys(),
  ]
  const met = new Set(queue.map((one) => one.kernel))
  const idOf = (to: Reached) =>
    to.file === file ? to.kernel.id : `${to.file.from}#${to.kernel.id}`
  const linked: Kernel[] = []
  for (const one of queue) {
    const { kernel } = one
    for (const name of one.file.packages) packages.add(name)
    const calls: [string, string][] = []
    // what is called, and perhaps a name or two more: `dot(x)`, or `(dot)(x)`
    for (const word of new Set(
      onlyCode(kernel.body).match(/[\w$]+(?=[\s)]*\()/g)
    )) {
      const to = one.file.reach.get(word)
      if (!to) continue
      calls.push([word, idOf(to)])
      if (met.has(to.kernel)) continue
      met.add(to.kernel)
      queue.push(to)
    }
    const passedAs = file.passes.get(one)
    linked.push({
      ...kernel,
      id: idOf(one),
      calls: Object.fromEntries(calls),
      // its own file checks it
      ...(one.file !== file && { file: one.file.from, checked: undefined }),
      // and exports and describes it, unless this one does too
      ...(one.file !== file &&
        passedAs === undefined && {
          internal: true,
          forKernels: undefined,
          comment: undefined,
        }),
      ...(passedAs !== undefined && { name: passedAs }),
    })
  }
  return done(linked)
}

/** A kernel, and the file it is in. */
interface Reached {
  kernel: Kernel
  file: OneFile
}

interface OneFile extends KernelFile {
  from: string
  /** The kernels it can call, its own and those it imports, by what they are called in it. */
  reach: Map<string, Reached>
  /** What another file can import. */
  exports: Map<string, Reached | Constant>
  /** The kernels of other files that it exports itself, and as what: `export { dot } from './vectors.kernels'`. */
  passes: Map<Reached, string>
  /** What it imports that isn't a file beside it. */
  packages: Set<string>
}

/** One file, and through it those it imports. `trail` is the files that led here, this one last. */
function readOne(
  text: string,
  from: string,
  open: Open | undefined,
  known: Map<string, OneFile>,
  trail: string[]
): OneFile {
  const code = onlyCode(text)
  const refuse = (at: number, why: string): never => {
    const line = text.slice(0, at).split('\n').length
    throw new KernelError(`${from}:${line}: ${why}`)
  }
  const constants = new Map<string, Constant>()
  const exported: Record<string, number> = {}
  const kernels: Kernel[] = []
  const options: ModuleOptions = { from, constants: exported }
  const reach: OneFile['reach'] = new Map()
  const exports: OneFile['exports'] = new Map()
  const packages = new Set<string>()
  const passes: OneFile['passes'] = new Map()
  const file: OneFile = {
    from,
    kernels,
    options,
    limits: {},
    reach,
    exports,
    packages,
    passes,
  }
  // What a name means in the file, and what it means to others, are two things: `export { a as b } from` declares no `b`.
  const names = { here: new Set<string>(), exported: new Set<string>() }
  const declare = (name: string, at: number, where: keyof typeof names) => {
    if (names[where].has(name)) refuse(at, `\`${name}\` is declared twice`)
    if (isWord(name)) refuse(at, notAName(name))
    names[where].add(name)
  }
  const notAnOperation = (name: string, at: number) => {
    const why = takenForOperation(name)
    if (why) refuse(at, why)
  }
  /** What `import { … } from 'path'` brings, or `export { … } from 'path'` passes on. */
  const bring = (
    start: number,
    how: 'import' | 'export',
    what: string,
    path: string
  ) => {
    if (!/\.kernels(\.[jt]s)?$/.test(path))
      refuse(
        start,
        `\`${path}\` isn't a file of kernels, and a kernel can use nothing else from another file` +
          (/\.wasm(\.[jt]s)?$/.test(path)
            ? `: write \`${path.replace(/\.wasm(\.[jt]s)?$/, '.kernels$1')}\``
            : ', but for its types, with `import type`')
      )
    const list = /^\s*\{([^}]*)\}\s*from\s*$/.exec(what)?.[1]
    if (list === undefined)
      refuse(start, `${how} kernels by name: \`${how} { dot } from '${path}'\``)
    if (!open)
      refuse(
        start,
        `\`${path}\` can't be opened here: \`readKernels\` needs a function that does`
      )
    let other!: ReturnType<Open>
    try {
      other = open!(path, from)
    } catch (e) {
      if (!(e instanceof KernelError)) throw e
      refuse(start, e.message)
    }
    if (trail.includes(other.from))
      refuse(
        start,
        `these files import each other: ${[
          ...trail.slice(trail.indexOf(other.from)),
          other.from,
        ].join(' → ')}`
      )
    let theirs = known.get(other.from)
    if (!theirs) {
      theirs = readOne(other.text, other.from, open, known, [
        ...trail,
        other.from,
      ])
      known.set(other.from, theirs)
    }
    if (!/^[./#]/.test(path)) packages.add(path)
    for (const one of list!.split(',').map((s) => s.trim())) {
      if (!one) continue // after the last comma
      if (/^type\s+(?!as\b)/.test(one))
        refuse(start, `\`${one}\`: types have an \`import type\` of their own`)
      const said = /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/.exec(
        one
      )
      if (!said) refuse(start, `\`${one}\` can't be ${how}ed`)
      const [, name, mine = name] = said!
      const thing = theirs.exports.get(name)
      if (!thing) refuse(start, `${other.from} exports no \`${name}\``)
      declare(mine, start, how === 'import' ? 'here' : 'exported')
      if ('value' in thing!) {
        if (how === 'import') constants.set(mine, thing)
        else {
          exported[mine] = thing.value
          exports.set(mine, thing)
        }
        continue
      }
      notAnOperation(mine, start)
      if (how === 'import') {
        reach.set(mine, thing!)
        continue
      }
      for (const [{ kernel }, already] of passes)
        if (kernel === thing!.kernel)
          refuse(start, `\`${name}\` is exported already, as \`${already}\``)
      passes.set(thing!, mine)
      exports.set(mine, thing!)
    }
  }

  let at = 0
  /** Matches here and goes past it, or gives nothing. */
  const take = (pattern: RegExp): RegExpExecArray | null => {
    const sticky = new RegExp(pattern.source, 'y')
    sticky.lastIndex = at
    const found = sticky.exec(code)
    if (found) at = sticky.lastIndex
    return found
  }
  /** The end of the bracket that opens here. */
  const closing = (open: string, close: string): number => {
    for (let i = at, depth = 0; i < code.length; i++) {
      if (code[i] === open) depth++
      else if (code[i] === close && --depth === 0) return i
    }
    return refuse(at, `this \`${open}\` is never closed`)
  }

  for (;;) {
    const before = at
    take(/[\s;]*/)
    if (at === code.length) break
    const start = at
    if (take(/import\s+type\b[^'";]*(['"])\s*\1/)) continue
    const brought = take(
      /(import|export(?=\s*[{*]))\b([^'"`;(]*)(['"])([^'"\n]*)\3/
    )
    if (brought) {
      const [, how, what, , path] = brought
      const end = at - 1
      bring(
        start,
        how as 'import' | 'export',
        what,
        text.slice(end - path.length, end)
      )
      continue
    }

    const constant = take(/(export\s+)?const\s+([A-Za-z_$][\w$]*)\s*/)
    if (constant) {
      const [, isExported, name] = constant
      declare(name, start, 'here')
      if (isExported) declare(name, start, 'exported')
      const said = take(/:([^=]*)(?==)/)?.[1].trim()
      if (said !== undefined && !Object.hasOwn(NUMBER_TYPES, said))
        refuse(
          start,
          `\`${name}\` is a \`${said}\`, and a constant is an i32, f32 or f64 (or number)`
        )
      if (!take(/=/)) refuse(start, `\`${name}\` needs a value`)
      let node!: acorn.Expression
      try {
        node = acorn.parseExpressionAt(code, at, {
          ecmaVersion: 2022,
          preserveParens: true,
        })
      } catch {
        refuse(start, `the value of \`${name}\` can't be read`)
      }
      const value = valueOf(node, constants, text)
      if (typeof value === 'string')
        refuse(
          start,
          `\`${name}\` has to be a number worked out from numbers and the constants above it, and \`${value}\` isn't`
        )
      at = node.end
      if (!take(/[^\S\n]*(?:[;\n]|$)/))
        refuse(start, `\`${name}\` has something after its value`)
      const known = value as Value
      const type =
        said === undefined
          ? known.whole
            ? 'i32'
            : 'f64'
          : (NUMBER_TYPES[said] as Constant['type'])
      if (type === 'i32' && (known.value | 0) !== known.value)
        refuse(
          start,
          `\`${name}\` is an i32, and ${known.value} isn't a whole number of 32 bits`
        )
      const number = type === 'f32' ? Math.fround(known.value) : known.value
      constants.set(name, { type, value: number })
      if (isExported) {
        exported[name] = number
        exports.set(name, { type, value: number })
      }
      continue
    }

    const head = take(/(export\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?=\()/)
    if (!head) {
      const line = text.slice(start).split('\n', 1)[0].trim()
      refuse(
        start,
        `a file of kernels holds functions, number constants and imports, not \`${line}\`` +
          (/^export\s*\{[^}]*\}\s*;?$/.test(line)
            ? `: to export what it imports, write \`${line.replace(
                /\s*;$/,
                ''
              )} from '…'\``
            : '')
      )
    }
    const [, isExported, name] = head!
    const end = closing('(', ')')
    const params = code
      .slice(at + 1, end)
      .split(',')
      .map((p) => p.trim().replace(/\s+/g, ' '))
    if (params.at(-1) === '') params.pop() // after the last comma
    for (const param of params)
      if (!/^[A-Za-z_$][\w$]*\s*:\s*[^=]+$/.test(param))
        refuse(
          start,
          `\`${name}\`: \`${param}\` is not a parameter a kernel can have: write a name and its type, \`n: i32\``
        )
    at = end + 1
    const returns = take(/\s*:([^{]*)(?=\{)/)?.[1].trim()
    if (returns === undefined)
      refuse(
        start,
        `\`${name}\` has to say what it returns: i32, f32, f64 or void`
      )
    let type = returns!
    let checked: Kernel['checked']
    if (/^Checked\b/.test(type)) {
      const said =
        /^Checked\s*<\s*([\w$]+)\s*,\s*typeof\s+([A-Za-z_$][\w$]*)\s*,\s*([\d.][\w.+-]*)\s*,?\s*>$/.exec(
          type
        )
      const within = Number(said?.[3].replace(/(?<=\d)_(?=\d)/g, ''))
      if (!said || !Number.isFinite(within))
        refuse(
          start,
          `\`${name}\`: \`${type}\` can't be read: write \`Checked<f64, typeof ${name}Plain, 0.001>\`, with the name of a function and a number`
        )
      if (!isExported)
        refuse(
          start,
          `\`${name}\` isn't exported, so nothing can check it: check a kernel that calls it`
        )
      type = said![1]
      checked = { against: said![2], within }
    }
    const close = closing('{', '}')
    const returnType = type === 'void' ? undefined : type
    const vector = isExported && vectorIn(params, returnType)
    if (vector && checked)
      refuse(
        start,
        `\`${name}\` has \`${vector}\` among its types, which JavaScript has no value for, so nothing can check it: check a kernel that calls it`
      )
    const comment = commentIn(text.slice(before, start))
    const kernel: Kernel = {
      id: name,
      name,
      params,
      returnType,
      body: withoutBangs(text, code, at + 1, close),
      line: text.slice(0, at).split('\n').length,
      internal: !isExported || !!vector,
      forKernels: !!vector,
      comment: comment?.replace(LICENSE, '').trimEnd() || undefined,
      license: LICENSE.exec(comment ?? '')?.[1].trim(),
      checked,
    }
    kernels.push(kernel)
    declare(name, start, 'here')
    notAnOperation(name, start)
    reach.set(name, { kernel, file })
    if (isExported) {
      declare(name, start, 'exported')
      exports.set(name, { kernel, file })
    }
    at = close + 1
  }
  if (kernels.length + passes.size === 0)
    refuse(0, 'there is no kernel in this file')
  // Where a constant is declared doesn't matter to a function.
  const all = Object.fromEntries(constants)
  for (const kernel of kernels) kernel.constants = all
  if (constants.has('MEMORY')) options.memory = constants.get('MEMORY')!.value
  file.limits = {
    warn: constants.get('WARN_GZIPPED')?.value,
    max: constants.get('MAX_GZIPPED')?.value,
  }
  return file
}

/**
 * The text with its comments, and what is in its strings, made spaces. Everything stays where it was, so
 * brackets can be matched and a place in one is the same place in the other.
 */
function onlyCode(text: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, ' ')
  return text.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(['"])(?:\\[^\n]|(?!\1)[^\\\n])*\1|`(?:\\[\s\S]|[^\\`])*`/g,
    (all) =>
      all[0] === '/' ? blank(all) : all[0] + blank(all.slice(1, -1)) + all[0]
  )
}

/**
 * A body without the `!` of `xs[i]!`, which only says to TypeScript that there is an element. A `!` that
 * means "not" never comes after a value.
 */
function withoutBangs(
  text: string,
  code: string,
  from: number,
  to: number
): string {
  let body = text.slice(from, to)
  for (const { index } of code.slice(from, to).matchAll(/(?<=\])!(?!=)/g))
    body = body.slice(0, index) + ' ' + body.slice(index! + 1)
  return body
}

/** From `@license` on, a comment is for whoever gets the module, whichever file the kernel is from. */
const LICENSE = /(?:^|\n)\s*@license\b([\s\S]*)/

/** What the last comment before a function says, if it is one for its reader: `/** … *\/`. */
function commentIn(text: string): string | undefined {
  const last = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*$/.exec(text)?.[1]
  if (last === undefined) return
  const lines = last.split('\n').map((l) => l.replace(/^\s*\* ?/, '').trimEnd())
  return lines.join('\n').trim() || undefined
}

/** A constant's value, and whether it is written as a whole number: `4`, but not `4.0`. */
interface Value {
  value: number
  whole: boolean
}

const OPERATIONS: Record<string, (a: number, b: number) => number> = {
  '+': (a, b) => a + b,
  '-': (a, b) => a - b,
  '*': (a, b) => a * b,
  '/': (a, b) => a / b,
  '%': (a, b) => a % b,
  '**': (a, b) => a ** b,
  '|': (a, b) => a | b,
  '&': (a, b) => a & b,
  '^': (a, b) => a ^ b,
  '<<': (a, b) => a << b,
  '>>': (a, b) => a >> b,
  '>>>': (a, b) => a >>> b,
}

/** What an expression over numbers and constants is, or the part of it that can't be in one. */
function valueOf(
  node: acorn.Expression,
  constants: Map<string, Constant>,
  text: string
): Value | string {
  // As the compiler takes a literal: a whole number is an i32 unless it is written with a point.
  const made = (value: number, whole = true): Value => ({
    value,
    whole: whole && (value | 0) === value && !Object.is(value, -0),
  })
  const no = text.slice(node.start, node.end)
  const of = (n: acorn.Node) => valueOf(n as acorn.Expression, constants, text)
  switch (node.type) {
    case 'ParenthesizedExpression':
      return of(node.expression)
    case 'Literal':
      return typeof node.value === 'number'
        ? made(node.value, writtenWhole(node.raw!))
        : no
    case 'Identifier': {
      const known = constants.get(node.name) ?? EVERYWHERE.get(node.name)
      return known ? made(known.value, known.type === 'i32') : no
    }
    case 'UnaryExpression': {
      const value = of(node.argument)
      if (typeof value === 'string' || node.operator === '+') return value
      return node.operator === '-' ? made(-value.value, value.whole) : no
    }
    case 'BinaryExpression': {
      const [a, b] = [of(node.left), of(node.right)]
      if (typeof a === 'string') return a
      if (typeof b === 'string') return b
      const operation = OPERATIONS[node.operator]
      return operation
        ? made(operation(a.value, b.value), a.whole && b.whole)
        : no
    }
    case 'MemberExpression': {
      // Math.PI and its like
      const name = /^Math\.(\w+)$/.exec(no)?.[1]
      const value = name && (Math as any)[name]
      return typeof value === 'number' ? made(value) : no
    }
    default:
      return no
  }
}
