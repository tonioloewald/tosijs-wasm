/**
 * Writes small kernels in place of the calls to them. Engines don't do it themselves, and a call costs about a
 * nanosecond: four sines together take half the time without theirs.
 *
 * It works on the finished bytes of each kernel, so it can't change what a kernel means.
 */
import { Op, SimdOp } from './opcodes.js'

/** What is in a module of one kernel. */
interface Body<T extends string> {
  params: { type: T }[]
  bodyCode: number[]
  localTypes: T[]
  needsMemory: boolean
  returns?: T
}

/** The largest that is written in place, in bytes. */
const SMALL = 500
/** How much a module may grow by it, in bytes. After that, a call stays a call: thousands of them took a gigabyte. */
const ROOM = 256 * 1024

/** Reads a number at `i`, and says where it ends. */
function number(code: number[], i: number): [value: number, end: number] {
  let value = 0
  for (let shift = 0; ; shift += 7) {
    const byte = code[i++]
    value |= (byte & 127) << shift
    if (byte < 128) return [value, i]
  }
}
function bytesOf(value: number): number[] {
  const bytes: number[] = []
  for (; value > 127; value >>>= 7) bytes.push((value & 127) | 128)
  return [...bytes, value]
}

/** Where the instruction at `i` ends. */
function endOf(code: number[], i: number): number {
  const op = code[i++]
  const past = (at: number) => number(code, at)[1]
  // every load and store: how it is aligned, and an offset
  if (op >= 0x28 && op <= 0x3e) return past(past(i))
  switch (op) {
    case Op.f32_const:
      return i + 4
    case Op.f64_const:
      return i + 8
    case Op.block:
    case Op.loop:
    case Op.if:
      return i + 1
    case Op.br:
    case Op.br_if:
    case Op.call:
    case Op.local_get:
    case Op.local_set:
    case Op.local_tee:
    case Op.i32_const:
    case Op.i64_const:
      return past(i)
    case 0xfd: {
      const [simd, at] = number(code, i)
      if (simd === SimdOp.v128_load || simd === SimdOp.v128_store)
        return past(past(at))
      if (simd === SimdOp.v128_const || simd === SimdOp.i8x16_shuffle)
        return at + 16
      return simd >= SimdOp.i32x4_extract_lane &&
        simd <= SimdOp.f64x2_replace_lane
        ? at + 1
        : at
    }
  }
  return i
}

const OPENS: number[] = [Op.block, Op.loop, Op.if]
const LOCALS: number[] = [Op.local_get, Op.local_set, Op.local_tee]

/** Each instruction, and how many blocks are open there. */
function* instructions(
  code: number[]
): Generator<{ op: number; at: number; end: number; depth: number }> {
  let depth = 0
  for (let at = 0; at < code.length; ) {
    const op = code[at]
    const end = endOf(code, at)
    if (op === Op.end) depth--
    yield { op, at, end, depth }
    if (OPENS.includes(op)) depth++
    at = end
  }
}

/** A kernel's code as part of another's: `locals` are what its variables are there. */
function inPlace<T extends string>(
  { bodyCode: code, returns }: Body<T>,
  locals: number[],
  typeOf: (type: T) => number
): number[] {
  const all = [...instructions(code)]
  // Nearly every kernel ends by returning, and then its result is there already, with nowhere to jump. (What comes
  // after is for WebAssembly, which wants to be told that it can't get there.)
  const last = all.findLastIndex((one) => one.op !== Op.unreachable)
  const ends = all[last]?.op === Op.return
  const body = ends ? all.slice(0, last) : all
  const out: number[] = []
  let jumps = false
  for (const { op, at, end, depth } of body) {
    if (op === Op.return) {
      out.push(Op.br, ...bytesOf(depth))
      jumps = true
    } else if (LOCALS.includes(op))
      out.push(op, ...bytesOf(locals[number(code, at + 1)[0]]))
    else for (let i = at; i < end; i++) out.push(code[i])
  }
  if (!jumps && (ends || !returns)) return out
  return [Op.block, returns ? typeOf(returns) : 0x40, ...out, Op.end]
}

/** How often each other kernel is written in place in this one. */
export interface Placed {
  placed: Map<number, number>
}

/** The kernels of a module, with the small ones in place of the calls to them. */
export function inlineSmall<T extends string, B extends Body<T>>(
  kernels: B[],
  typeOf: (type: T) => number
): (B & Placed)[] {
  const done: (B & Placed)[] = []
  let room = ROOM
  const begun = new Set<number>()
  const finish = (index: number): B & Placed => {
    if (done[index]) return done[index]
    begun.add(index)
    const kernel = kernels[index]
    const code = kernel.bodyCode
    const localTypes = [...kernel.localTypes]
    let { needsMemory } = kernel
    const placed = new Map<number, number>()
    // those of the kernels put here, which the next one can use again
    const free: { type: T; local: number }[] = []
    const out: number[] = []
    for (const { op, at, end } of instructions(code)) {
      if (op === Op.call) {
        const to = number(code, at + 1)[0]
        // not in itself, nor in one that it calls
        const other = done[to] ?? (begun.has(to) ? undefined : finish(to))
        if (other && other.bodyCode.length <= room && isSmall(other)) {
          room -= other.bodyCode.length
          placed.set(to, (placed.get(to) ?? 0) + 1)
          const types = [
            ...other.params.map((p) => p.type),
            ...other.localTypes,
          ]
          const taken = types.map((type) => {
            const again = free.findIndex((one) => one.type === type)
            if (again >= 0) return free.splice(again, 1)[0]
            localTypes.push(type)
            return {
              type,
              local: kernel.params.length + localTypes.length - 1,
            }
          })
          const locals = taken.map((one) => one.local)
          for (let i = other.params.length - 1; i >= 0; i--)
            out.push(Op.local_set, ...bytesOf(locals[i]))
          for (const byte of inPlace(other, locals, typeOf)) out.push(byte)
          free.push(...taken)
          needsMemory ||= other.needsMemory
          continue
        }
      }
      for (let i = at; i < end; i++) out.push(code[i])
    }
    return (done[index] = {
      ...kernel,
      bodyCode: out,
      localTypes,
      needsMemory,
      placed,
    })
  }
  return kernels.map((_, i) => finish(i))
}

function isSmall({ bodyCode }: Body<string>): boolean {
  if (bodyCode.length > SMALL) return false
  for (const { op } of instructions(bodyCode)) if (op === Op.loop) return false
  return true
}

/** Without the kernels that have no name for JavaScript and that nothing calls any more. */
export function withoutUnused<B extends Body<string>>(
  kernels: B[],
  names: (string | undefined)[]
): { kernels: B[]; names: (string | undefined)[]; kept: number[] } {
  const used = new Set<number>()
  const use = (index: number) => {
    if (used.has(index)) return
    used.add(index)
    const code = kernels[index].bodyCode
    for (const { op, at } of instructions(code))
      if (op === Op.call) use(number(code, at + 1)[0])
  }
  names.forEach((name, i) => name !== undefined && use(i))
  const kept = [...used].sort((a, b) => a - b)
  const now = new Map(kept.map((old, i) => [old, i]))
  return {
    kept,
    names: kept.map((i) => names[i]),
    kernels: kept.map((i) => {
      const code = kernels[i].bodyCode
      const out: number[] = []
      for (const { op, at, end } of instructions(code))
        if (op === Op.call)
          out.push(op, ...bytesOf(now.get(number(code, at + 1)[0])!))
        else for (let j = at; j < end; j++) out.push(code[j])
      return { ...kernels[i], bodyCode: out }
    }),
  }
}
