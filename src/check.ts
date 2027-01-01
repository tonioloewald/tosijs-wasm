/**
 * Checks the kernels of a file against the JavaScript each one names, in a test:
 *
 *     export function area(xs: Float32Array, n: i32): Checked<f64, typeof areaPlain, 0.001> {
 *
 * The two are often different methods, one in singles and one in doubles, so they agree within a distance
 * and not to the last bit. `compare` is for answers that can't be compared as they are: a squared
 * distance, or which of two equally near triangles.
 *
 * Whatever is missing fails. A kernel that says it is checked, and isn't, would be worse than one that
 * says nothing.
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { stale } from './command.js'
import { KernelError, writeModule } from './module.js'
import { opener, SOURCE } from './open.js'
import { readKernels } from './read.js'

/** The functions of a module of kernels, and no other thing it exports. */
type Kernels = Record<string, unknown>
type Call<F> = F extends (...args: infer Args) => unknown ? Args : never
type Compare<F> = F extends (...args: infer Args) => infer Result
  ? (args: Args, result: Result) => ArrayLike<number>
  : never

export interface Check<K extends Kernels> {
  /** The file of kernels: its path, or `new URL('./nearest.kernels.ts', import.meta.url)`. */
  file: string | URL
  /** What was written for it: `import * as kernels from './nearest.wasm'`. */
  kernels: K
  /** The JavaScript the kernels name, by those names: `{ nearestPlain }`. */
  javascript: Record<string, (...args: any[]) => unknown>
  /** The arguments to try, for each kernel. They are copied, so neither side sees what the other wrote. */
  calls: { [Name in keyof K]?: Call<K[Name]>[] }
  /**
   * The numbers to compare, from the arguments after the call and from what it returned. It is asked for
   * the kernel and for the JavaScript. Without it, that is all of them: the result, and every element of
   * every array.
   */
  compare?: { [Name in keyof K]?: Compare<K[Name]> }
}

/**
 * Runs each kernel that says it is `Checked`, and its JavaScript, on every call, and throws where they
 * are further apart than the kernel allows. Gives the largest difference found for each kernel.
 */
export function checkKernels<K extends Kernels>({
  file,
  kernels: module,
  javascript,
  calls,
  compare = {},
}: Check<K>): Record<string, number> {
  const path = /^file:/.test(String(file)) ? fileURLToPath(file) : String(file)
  if (!SOURCE.test(path))
    throw new KernelError(
      `${path} is not a file of kernels: its name has to end in .kernels.ts`
    )
  const { kernels, options } = readKernels(
    readFileSync(path, 'utf8'),
    path,
    opener(process.cwd())
  )
  const old = stale(path, writeModule(kernels, options))
  if (old) throw new KernelError(old)

  const checked = kernels.filter((k) => k.checked)
  if (checked.length === 0)
    throw new KernelError(
      `no kernel in ${path} says what it is checked against: have one return \`Checked<f64, typeof plain, 0.001>\``
    )
  for (const [what, of] of Object.entries({ calls, compare }))
    for (const name of Object.keys(of))
      if (!checked.some((k) => k.name === name))
        throw new KernelError(
          `\`${what}\` has \`${name}\`, and no kernel of that name is \`Checked\``
        )

  const largest: Record<string, number> = {}
  for (const { name: maybe, params, checked: how } of checked) {
    const name = maybe!
    const { against, within } = how!
    const kernel = module[name]
    if (typeof kernel !== 'function')
      throw new KernelError(
        `\`kernels\` has no \`${name}\`: give it all of the module, \`import * as kernels\``
      )
    if (!Object.hasOwn(javascript, against))
      throw new KernelError(
        `\`${name}\` is checked against \`${against}\`, and \`javascript\` doesn't have it`
      )
    const all = (calls as Record<string, unknown[][] | undefined>)[name]
    if (!all?.length)
      throw new KernelError(
        `\`${name}\` is checked against \`${against}\`, and \`calls\` has none for it`
      )
    const names = params.map((p) => p.split(':')[0].trim())
    const chosen = (
      compare as Record<
        string,
        ((args: unknown[], result: unknown) => ArrayLike<number>) | undefined
      >
    )[name]
    const answers = (run: Function, given: unknown[]): Answer[] => {
      const args = copies(given)
      const result = run(...args)
      return chosen
        ? Array.from(chosen(args, result), (value, i) => {
            const what = `number ${i} of \`compare\``
            if (typeof value !== 'number')
              throw new KernelError(`\`${name}\`: ${what} is ${value}`)
            return { what, value }
          })
        : everything(names, args, result)
    }

    largest[name] = 0
    all.forEach((given, i) => {
      const where = `\`${name}\`, call ${i + 1}`
      const got = answers(kernel, given)
      const want = answers(javascript[against], given)
      if (got.length !== want.length)
        throw new KernelError(
          `${where}: there are ${got.length} number(s) to compare, and ${want.length} from \`${against}\``
        )
      if (got.length === 0)
        throw new KernelError(`${where}: there is nothing to compare`)
      let worst = 0
      let most = -1
      got.forEach(({ value }, at) => {
        const apart = between(value, want[at].value)
        if (apart > most) [most, worst] = [apart, at]
      })
      if (most > within)
        throw new KernelError(
          `${where}: ${got[worst].what} is ${got[worst].value}, and ${want[worst].value} in \`${against}\`: ${most} apart, and ${within} is allowed`
        )
      largest[name] = Math.max(largest[name], most)
    })
  }
  return largest
}

/** A number that is compared, and what to call it. */
interface Answer {
  what: string
  value: number
}

/** How far apart two numbers are. `NaN` and the infinities are only near themselves. */
function between(a: number, b: number): number {
  if (a === b || (Number.isNaN(a) && Number.isNaN(b))) return 0
  const apart = Math.abs(a - b)
  return Number.isNaN(apart) ? Infinity : apart
}

const isArray = (value: unknown): value is number[] | Float64Array =>
  Array.isArray(value) || (ArrayBuffer.isView(value) && 'length' in value)

/** Arguments of its own for a call. An array that is given twice stays one array. */
function copies(args: unknown[]): unknown[] {
  const made = new Map<unknown, unknown>()
  return args.map((arg) => {
    if (!isArray(arg)) return arg
    if (!made.has(arg)) made.set(arg, arg.slice())
    return made.get(arg)
  })
}

/** What a call returned, and every element of its arrays. */
function everything(
  names: string[],
  args: unknown[],
  result: unknown
): Answer[] {
  const answers: Answer[] = []
  if (typeof result === 'number')
    answers.push({ what: 'what it returns', value: result })
  args.forEach((arg, i) => {
    if (isArray(arg))
      arg.forEach((value: number, at: number) =>
        answers.push({ what: `\`${names[i]}[${at}]\``, value })
      )
  })
  return answers
}
