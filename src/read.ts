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
 * It holds nothing else, and what else it holds is refused: it would be missing from the module without a
 * word. TypeScript isn't needed to read it. The types that can stand here are few, and the bodies are
 * JavaScript once `let n: i32` (the compiler's work) and `xs[i]!` are seen to.
 */
import * as acorn from 'acorn'
import {
  EVERYWHERE,
  NUMBER_TYPES,
  writtenWhole,
  type Constant,
  type Kernel,
} from './compiler.js'
import { KernelError, type ModuleOptions } from './module.js'

/** What `writeModule` takes: `writeModule(file.kernels, file.options)`. */
export interface KernelFile {
  kernels: Kernel[]
  options: ModuleOptions
}

/** The kernels of a file. `from` is its path, for messages and for the module's first line. */
export function readKernels(text: string, from = 'kernels.ts'): KernelFile {
  const code = onlyCode(text)
  const refuse = (at: number, why: string): never => {
    const line = text.slice(0, at).split('\n').length
    throw new KernelError(`${from}:${line}: ${why}`)
  }
  const constants = new Map<string, Constant>()
  const exported: Record<string, number> = {}
  const kernels: Kernel[] = []
  const names = new Set<string>()
  const declare = (name: string, at: number) => {
    if (names.has(name)) refuse(at, `\`${name}\` is declared twice`)
    names.add(name)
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
    if (take(/import\b/))
      refuse(
        start,
        'only `import type` can be in a file of kernels: a kernel can use nothing from another file'
      )

    const constant = take(/(export\s+)?const\s+([A-Za-z_$][\w$]*)\s*/)
    if (constant) {
      const [, isExported, name] = constant
      declare(name, start)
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
      if (isExported) exported[name] = number
      continue
    }

    const head = take(/(export\s+)?function\s+([A-Za-z_$][\w$]*)\s*(?=\()/)
    if (!head) {
      const line = text.slice(start).split('\n', 1)[0].trim()
      refuse(
        start,
        `a file of kernels holds functions, number constants and \`import type\`, not \`${line}\``
      )
    }
    const [, isExported, name] = head!
    declare(name, start)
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
    kernels.push({
      id: name,
      name,
      params,
      returnType: type === 'void' ? undefined : type,
      body: withoutBangs(text, code, at + 1, close),
      line: text.slice(0, at).split('\n').length,
      internal: !isExported,
      comment: commentIn(text.slice(before, start)),
      checked,
    })
    at = close + 1
  }
  if (kernels.length === 0) refuse(0, 'there is no kernel in this file')
  // Where a constant is declared doesn't matter to a function.
  const all = Object.fromEntries(constants)
  for (const kernel of kernels) kernel.constants = all
  const options: ModuleOptions = { from, constants: exported }
  if (constants.has('MEMORY')) options.memory = constants.get('MEMORY')!.value
  return { kernels, options }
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
