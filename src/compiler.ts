/**
 * Compiles kernels to WebAssembly.
 *
 * A kernel is a function over numbers and typed arrays, written in a small part of JavaScript:
 * arithmetic, `if`, `for`, reading and writing the arrays, the `Math` functions WebAssembly has, and
 * the `f32x4_*` operations, four numbers at a time. docs/kernels.md is the reference.
 *
 * `compileKernels` puts any number of them in one module, so that one can call another without
 * going through JavaScript. The bytes are written here directly; there is no other tool.
 *
 * From tjs-lang 0.14.11, where this was `src/lang/wasm.ts`.
 */

import * as acorn from 'acorn'

/** One kernel, as the compiler takes it. */
export interface Kernel {
  /** What the results call it. */
  id: string
  /** Its name: other kernels in the same module call it by this. */
  name?: string
  /** `name: type`, one for each parameter. A bare name is an `f64`. */
  params: string[]
  /** `i32`, `f32` or `f64` (or `number`), or nothing when it returns nothing. */
  returnType?: string
  /** What is between its braces. */
  body: string
  /** Numbers it can use by name. */
  constants?: Record<string, Constant>
  /** Only other kernels call it: `writeModule` doesn't export it. */
  internal?: boolean
  /** It is exported, and only for the kernels of other files: it takes or gives a vector. */
  forKernels?: boolean
  /** The file it is from, if that isn't the module's. Then only a kernel that says so in `calls` can call it. */
  file?: string
  /** The kernels it can call, by what it calls them, as their `id`s. All of the module's by `name` if it isn't said. */
  calls?: Record<string, string>
  /** What it is for: `writeModule` puts it above the function. */
  comment?: string
  /** The JavaScript it is checked against, by name, and how far from it an answer may be. */
  checked?: { against: string; within: number }
  /** The line of its file that the body starts on, for messages. */
  line?: number
}

/** A number with a name. */
export interface Constant {
  type: 'i32' | 'f32' | 'f64'
  value: number
}

/** Why a kernel doesn't compile, and where. */
export interface Problem {
  message: string
  /** Counted from `line` of the kernel, or from 1. Missing when it is about the kernel as a whole. */
  line?: number
}

// ============================================================================
// WASM Binary Encoding Constants
// ============================================================================

/** WASM value type codes */
const Type = {
  i32: 0x7f,
  i64: 0x7e,
  f32: 0x7d,
  f64: 0x7c,
  f32x4: 0x7b,
  f64x2: 0x7b,
  i32x4: 0x7b,
  mask32x4: 0x7b,
  mask64x2: 0x7b,
  funcref: 0x70,
  externref: 0x6f,
  void: 0x40, // empty block type
} as const

/** WASM section codes */
const Section = {
  custom: 0,
  type: 1,
  import: 2,
  function: 3,
  table: 4,
  memory: 5,
  global: 6,
  export: 7,
  start: 8,
  element: 9,
  code: 10,
  data: 11,
} as const

/** WASM opcodes */
const Op = {
  // Control flow
  unreachable: 0x00,
  nop: 0x01,
  block: 0x02,
  loop: 0x03,
  if: 0x04,
  else: 0x05,
  end: 0x0b,
  br: 0x0c,
  br_if: 0x0d,
  br_table: 0x0e,
  return: 0x0f,
  call: 0x10,
  call_indirect: 0x11,

  // Parametric
  drop: 0x1a,
  select: 0x1b,

  // Variable access
  local_get: 0x20,
  local_set: 0x21,
  local_tee: 0x22,
  global_get: 0x23,
  global_set: 0x24,

  // Memory operations
  i32_load: 0x28,
  i64_load: 0x29,
  f32_load: 0x2a,
  f64_load: 0x2b,
  i32_load8_s: 0x2c,
  i32_load8_u: 0x2d,
  i32_load16_s: 0x2e,
  i32_load16_u: 0x2f,
  i32_store: 0x36,
  i64_store: 0x37,
  f32_store: 0x38,
  f64_store: 0x39,
  i32_store8: 0x3a,
  i32_store16: 0x3b,
  memory_size: 0x3f,
  memory_grow: 0x40,

  // Constants
  i32_const: 0x41,
  i64_const: 0x42,
  f32_const: 0x43,
  f64_const: 0x44,

  // i32 comparison
  i32_eqz: 0x45,
  i32_eq: 0x46,
  i32_ne: 0x47,
  i32_lt_s: 0x48,
  i32_lt_u: 0x49,
  i32_gt_s: 0x4a,
  i32_gt_u: 0x4b,
  i32_le_s: 0x4c,
  i32_le_u: 0x4d,
  i32_ge_s: 0x4e,
  i32_ge_u: 0x4f,

  // i64 comparison
  i64_eqz: 0x50,
  i64_eq: 0x51,
  i64_ne: 0x52,
  i64_lt_s: 0x53,
  i64_lt_u: 0x54,
  i64_gt_s: 0x55,
  i64_gt_u: 0x56,
  i64_le_s: 0x57,
  i64_le_u: 0x58,
  i64_ge_s: 0x59,
  i64_ge_u: 0x5a,

  // f32 comparison
  f32_eq: 0x5b,
  f32_ne: 0x5c,
  f32_lt: 0x5d,
  f32_gt: 0x5e,
  f32_le: 0x5f,
  f32_ge: 0x60,

  // f64 comparison
  f64_eq: 0x61,
  f64_ne: 0x62,
  f64_lt: 0x63,
  f64_gt: 0x64,
  f64_le: 0x65,
  f64_ge: 0x66,

  // i32 arithmetic
  i32_clz: 0x67,
  i32_ctz: 0x68,
  i32_popcnt: 0x69,
  i32_add: 0x6a,
  i32_sub: 0x6b,
  i32_mul: 0x6c,
  i32_div_s: 0x6d,
  i32_div_u: 0x6e,
  i32_rem_s: 0x6f,
  i32_rem_u: 0x70,
  i32_and: 0x71,
  i32_or: 0x72,
  i32_xor: 0x73,
  i32_shl: 0x74,
  i32_shr_s: 0x75,
  i32_shr_u: 0x76,
  i32_rotl: 0x77,
  i32_rotr: 0x78,

  // i64 arithmetic
  i64_add: 0x7c,
  i64_sub: 0x7d,
  i64_mul: 0x7e,
  i64_div_s: 0x7f,

  // f32 arithmetic
  f32_abs: 0x8b,
  f32_neg: 0x8c,
  f32_ceil: 0x8d,
  f32_floor: 0x8e,
  f32_trunc: 0x8f,
  f32_nearest: 0x90,
  f32_sqrt: 0x91,
  f32_add: 0x92,
  f32_sub: 0x93,
  f32_mul: 0x94,
  f32_div: 0x95,
  f32_min: 0x96,
  f32_max: 0x97,
  f32_copysign: 0x98,

  // f64 arithmetic
  f64_abs: 0x99,
  f64_neg: 0x9a,
  f64_ceil: 0x9b,
  f64_floor: 0x9c,
  f64_trunc: 0x9d,
  f64_nearest: 0x9e,
  f64_sqrt: 0x9f,
  f64_add: 0xa0,
  f64_sub: 0xa1,
  f64_mul: 0xa2,
  f64_div: 0xa3,
  f64_min: 0xa4,
  f64_max: 0xa5,
  f64_copysign: 0xa6,

  // Conversions
  i32_wrap_i64: 0xa7,
  i32_trunc_f32_s: 0xa8,
  i32_trunc_f32_u: 0xa9,
  i32_trunc_f64_s: 0xaa,
  i32_trunc_f64_u: 0xab,
  i64_extend_i32_s: 0xac,
  i64_extend_i32_u: 0xad,
  f32_convert_i32_s: 0xb2,
  f32_convert_i32_u: 0xb3,
  f32_convert_i64_s: 0xb4,
  f32_demote_f64: 0xb6,
  f64_convert_i32_s: 0xb7,
  f64_convert_i32_u: 0xb8,
  f64_convert_i64_s: 0xb9,
  f64_promote_f32: 0xbb,
  i32_reinterpret_f32: 0xbc,
  f32_reinterpret_i32: 0xbe,
  f64_reinterpret_i64: 0xbf,

  // Sign extension
  i32_extend8_s: 0xc0,
  i32_extend16_s: 0xc1,
} as const

/** Reverse lookup: opcode byte -> instruction name */
const OpName: Record<number, string> = Object.fromEntries(
  Object.entries(Op).map(([name, code]) => [code, name.replace(/_/g, '.')])
)

// ============================================================================
// SIMD (v128/f32x4) Constants
// ============================================================================

/** WASM SIMD prefix byte — all SIMD instructions start with this */
const SIMD_PREFIX = 0xfd

/** SIMD sub-opcodes (follow the 0xfd prefix, LEB128-encoded) */
const SimdOp = {
  // Memory
  v128_load: 0x00,
  v128_store: 0x0b,

  // Constants
  v128_const: 0x0c,

  // Splat (one number → every lane)
  i32x4_splat: 0x11,
  f32x4_splat: 0x13,
  f64x2_splat: 0x14,

  // Lane access
  i32x4_extract_lane: 0x1b,
  i32x4_replace_lane: 0x1c,
  f32x4_extract_lane: 0x1f,
  f32x4_replace_lane: 0x20,
  f64x2_extract_lane: 0x21,
  f64x2_replace_lane: 0x22,

  // Rounding
  f32x4_ceil: 0x67,
  f32x4_floor: 0x68,
  f32x4_trunc: 0x69,
  f64x2_ceil: 0x74,
  f64x2_floor: 0x75,
  f64x2_trunc: 0x7a,

  // Arithmetic
  f32x4_abs: 0xe0,
  f32x4_neg: 0xe1,
  f32x4_sqrt: 0xe3,
  f32x4_add: 0xe4,
  f32x4_sub: 0xe5,
  f32x4_mul: 0xe6,
  f32x4_div: 0xe7,
  f32x4_min: 0xe8,
  f32x4_max: 0xe9,
  f64x2_abs: 0xec,
  f64x2_neg: 0xed,
  f64x2_sqrt: 0xef,
  f64x2_add: 0xf0,
  f64x2_sub: 0xf1,
  f64x2_mul: 0xf2,
  f64x2_div: 0xf3,
  f64x2_min: 0xf4,
  f64x2_max: 0xf5,
  i32x4_abs: 0xa0,
  i32x4_neg: 0xa1,
  i32x4_shl: 0xab,
  i32x4_shr: 0xac,
  i32x4_shru: 0xad,
  i32x4_add: 0xae,
  i32x4_sub: 0xb1,
  i32x4_mul: 0xb5,
  i32x4_min: 0xb6,
  i32x4_max: 0xb8,
  v128_not: 0x4d,
  v128_and: 0x4e,
  v128_or: 0x50,
  v128_xor: 0x51,

  // Whole numbers ↔ singles
  i32x4_trunc_sat_f32x4: 0xf8,
  f32x4_convert_i32x4: 0xfa,

  // Comparisons → a mask (every bit of a lane 1 where true, 0 where not)
  i32x4_eq: 0x37,
  i32x4_ne: 0x38,
  i32x4_lt: 0x39,
  i32x4_gt: 0x3b,
  i32x4_le: 0x3d,
  i32x4_ge: 0x3f,
  f32x4_eq: 0x41,
  f32x4_ne: 0x42,
  f32x4_lt: 0x43,
  f32x4_gt: 0x44,
  f32x4_le: 0x45,
  f32x4_ge: 0x46,
  f64x2_eq: 0x47,
  f64x2_ne: 0x48,
  f64x2_lt: 0x49,
  f64x2_gt: 0x4a,
  f64x2_le: 0x4b,
  f64x2_ge: 0x4c,

  v128_any_true: 0x53,
  // A mask → one bit for each lane, the first lane in the lowest
  f32x4_bitmask: 0xa4, // i32x4's too
  f64x2_bitmask: 0xc4,

  // Lane-wise blend: bitselect(a, b, mask) — bits of a where mask=1, else b.
  v128_bitselect: 0x52,
} as const

/** Reverse lookup for SIMD opcodes */
const SimdOpName: Record<number, string> = Object.fromEntries(
  Object.entries(SimdOp).map(([name, code]) => [code, name.replace(/_/g, '.')])
)

/** Encode a SIMD instruction (0xfd prefix + LEB128 sub-opcode) */
function encodeSIMD(subOp: number): number[] {
  return [SIMD_PREFIX, ...encodeULEB128(subOp)]
}

/** Encode a SIMD instruction with memarg (align + offset) */
function encodeSIMDMemarg(
  subOp: number,
  align: number,
  offset: number
): number[] {
  return [
    SIMD_PREFIX,
    ...encodeULEB128(subOp),
    ...encodeULEB128(align),
    ...encodeULEB128(offset),
  ]
}

// ============================================================================
// LEB128 Encoding
// ============================================================================

function encodeULEB128(value: number): number[] {
  const result: number[] = []
  do {
    let byte = value & 0x7f
    value >>>= 7
    if (value !== 0) byte |= 0x80
    result.push(byte)
  } while (value !== 0)
  return result
}

function encodeSLEB128(value: number): number[] {
  const result: number[] = []
  let more = true
  while (more) {
    let byte = value & 0x7f
    value >>= 7
    if (
      (value === 0 && (byte & 0x40) === 0) ||
      (value === -1 && (byte & 0x40) !== 0)
    ) {
      more = false
    } else {
      byte |= 0x80
    }
    result.push(byte)
  }
  return result
}

function encodeF32(value: number): number[] {
  const buffer = new ArrayBuffer(4)
  new Float32Array(buffer)[0] = value
  return [...new Uint8Array(buffer)]
}

function encodeF64(value: number): number[] {
  const buffer = new ArrayBuffer(8)
  new Float64Array(buffer)[0] = value
  return [...new Uint8Array(buffer)]
}

function encodeString(s: string): number[] {
  const bytes = new TextEncoder().encode(s)
  return [...encodeULEB128(bytes.length), ...bytes]
}

function encodeSection(id: number, contents: number[]): number[] {
  return [id, ...encodeULEB128(contents.length), ...contents]
}

// ============================================================================
// Disassembly (for debugging)
// ============================================================================

/** Decode ULEB128 from bytes, return [value, bytesConsumed] */
function decodeULEB128(bytes: number[], offset: number): [number, number] {
  let result = 0
  let shift = 0
  let i = offset
  while (i < bytes.length) {
    const byte = bytes[i]
    result |= (byte & 0x7f) << shift
    i++
    if ((byte & 0x80) === 0) break
    shift += 7
  }
  return [result, i - offset]
}

/** Decode f64 from 8 bytes */
function decodeF64(bytes: number[], offset: number): number {
  const buffer = new ArrayBuffer(8)
  const view = new Uint8Array(buffer)
  for (let i = 0; i < 8; i++) view[i] = bytes[offset + i]
  return new Float64Array(buffer)[0]
}

/** Disassemble function body bytes to WAT-like text */
function disassemble(
  code: number[],
  params: TypedParam[],
  localTypes: WasmValueType[],
  /** What it returns, or nothing. */
  returns?: ReturnType
): string {
  const lines: string[] = []
  let indent = 1
  const ind = () => '  '.repeat(indent)

  // Function signature
  const paramStr = params
    .map((p, _i) => `(param $${p.name} ${p.type})`)
    .join(' ')
  const localStr = localTypes
    .map((t, i) => `(local $L${params.length + i} ${t})`)
    .join(' ')
  lines.push(
    `(func (export "compute") ${paramStr}${
      returns ? ` (result ${returns})` : ''
    }`
  )
  if (localStr) lines.push(`  ${localStr}`)

  let i = 0
  while (i < code.length) {
    const op = code[i]
    const name = OpName[op] || `unknown(0x${op.toString(16)})`
    i++

    // Handle instructions with immediates
    if (op === Op.local_get || op === Op.local_set || op === Op.local_tee) {
      const [idx, len] = decodeULEB128(code, i)
      i += len
      const paramName =
        idx < params.length ? `$${params[idx].name}` : `$L${idx}`
      lines.push(`${ind()}${name} ${paramName}`)
    } else if (op === Op.br || op === Op.br_if) {
      const [depth, len] = decodeULEB128(code, i)
      i += len
      lines.push(`${ind()}${name} ${depth}`)
    } else if (op === Op.i32_const) {
      const [val, len] = decodeULEB128(code, i)
      i += len
      lines.push(`${ind()}i32.const ${val}`)
    } else if (op === Op.f32_const) {
      const buffer = new ArrayBuffer(4)
      const view = new Uint8Array(buffer)
      for (let j = 0; j < 4; j++) view[j] = code[i + j]
      const val = new Float32Array(buffer)[0]
      i += 4
      lines.push(`${ind()}f32.const ${val}`)
    } else if (op === Op.f64_const) {
      const val = decodeF64(code, i)
      i += 8
      lines.push(`${ind()}f64.const ${val}`)
    } else if (op === Op.block || op === Op.loop) {
      const blockType = code[i]
      i++
      lines.push(
        `${ind()}${name}${
          blockType === Type.void ? '' : ` (result ${typeName(blockType)})`
        }`
      )
      indent++
    } else if (op === Op.if) {
      const blockType = code[i]
      i++
      lines.push(
        `${ind()}if${
          blockType === Type.void ? '' : ` (result ${typeName(blockType)})`
        }`
      )
      indent++
    } else if (op === Op.else) {
      indent--
      lines.push(`${ind()}else`)
      indent++
    } else if (op === Op.end) {
      indent = Math.max(1, indent - 1)
      lines.push(`${ind()}end`)
    } else if (
      op === Op.f64_load ||
      op === Op.f64_store ||
      op === Op.f32_load ||
      op === Op.f32_store ||
      (op >= Op.i32_load8_s && op <= Op.i32_load16_u) ||
      op === Op.i32_store8 ||
      op === Op.i32_store16 ||
      op === Op.i32_load ||
      op === Op.i32_store
    ) {
      const [_align, len1] = decodeULEB128(code, i)
      i += len1
      const [offset, len2] = decodeULEB128(code, i)
      i += len2
      lines.push(`${ind()}${name}${offset ? ` offset=${offset}` : ''}`)
    } else if (op === SIMD_PREFIX) {
      // SIMD instruction: 0xfd + LEB128 sub-opcode
      const [subOp, subLen] = decodeULEB128(code, i)
      i += subLen
      const simdName =
        SimdOpName[subOp] || `simd.unknown(0x${subOp.toString(16)})`
      if (subOp === SimdOp.v128_load || subOp === SimdOp.v128_store) {
        const [_align, len1] = decodeULEB128(code, i)
        i += len1
        const [offset, len2] = decodeULEB128(code, i)
        i += len2
        lines.push(`${ind()}${simdName}${offset ? ` offset=${offset}` : ''}`)
      } else if (subOp === SimdOp.v128_const) {
        const bytes = code.slice(i, i + 16)
        i += 16
        lines.push(
          `${ind()}v128.const ${bytes
            .map((b) => '0x' + b.toString(16).padStart(2, '0'))
            .join(' ')}`
        )
      } else if (
        subOp >= SimdOp.i32x4_extract_lane &&
        subOp <= SimdOp.f64x2_replace_lane
      ) {
        const lane = code[i]
        i++
        lines.push(`${ind()}${simdName} ${lane}`)
      } else {
        lines.push(`${ind()}${simdName}`)
      }
    } else {
      lines.push(`${ind()}${name}`)
    }
  }

  lines.push(')')
  return lines.join('\n')
}

// ============================================================================
// Type System
// ============================================================================

/** WebAssembly's name for a value type's code. */
const typeName = (code: number) =>
  code === Type.f32x4
    ? 'v128'
    : Object.entries(Type).find(([, c]) => c === code)?.[0]

/** One number, or several side by side. */
type VectorType = 'f32x4' | 'f64x2' | 'i32x4' | 'mask32x4' | 'mask64x2'
/**
 * What an expression can be. WebAssembly has one type for all the vectors, so it would take a pair of
 * doubles for four singles and give nonsense: they are told apart here.
 */
type WasmValueType = 'i32' | 'i64' | 'f32' | 'f64' | VectorType
type ReturnType = 'i32' | 'f32' | 'f64' | VectorType

const VECTORS: Record<string, string> = {
  f32x4: 'an f32x4',
  f64x2: 'an f64x2',
  i32x4: 'an i32x4',
  mask32x4: 'an f32x4 mask',
  mask64x2: 'an f64x2 mask',
}
const isVector = (type: WasmValueType): type is VectorType => type in VECTORS
/** What the operations on a vector of this type start with. */
const lanesOf = (type: VectorType) =>
  type === 'i32x4' ? type : type.endsWith('x4') ? 'f32x4' : 'f64x2'
const say = (type: WasmValueType) => VECTORS[type] ?? `a number (${type})`

/** Typed array info */
interface TypedArrayInfo {
  elementType: WasmValueType
  bytesPerElement: number
  loadOp: number
  storeOp: number
}

const TYPED_ARRAYS: Record<string, TypedArrayInfo> = {
  // @ts-expect-error: not a key, but no prototype: `constructor` isn't in here
  __proto__: null,
  Int8Array: {
    elementType: 'i32',
    bytesPerElement: 1,
    loadOp: Op.i32_load8_s,
    storeOp: Op.i32_store8,
  },
  Uint8Array: {
    elementType: 'i32',
    bytesPerElement: 1,
    loadOp: Op.i32_load8_u,
    storeOp: Op.i32_store8,
  },
  Uint8ClampedArray: {
    elementType: 'i32',
    bytesPerElement: 1,
    loadOp: Op.i32_load8_u,
    storeOp: Op.i32_store8,
  },
  Int16Array: {
    elementType: 'i32',
    bytesPerElement: 2,
    loadOp: Op.i32_load16_s,
    storeOp: Op.i32_store16,
  },
  Uint16Array: {
    elementType: 'i32',
    bytesPerElement: 2,
    loadOp: Op.i32_load16_u,
    storeOp: Op.i32_store16,
  },
  Int32Array: {
    elementType: 'i32',
    bytesPerElement: 4,
    loadOp: Op.i32_load,
    storeOp: Op.i32_store,
  },
  Uint32Array: {
    elementType: 'i32',
    bytesPerElement: 4,
    loadOp: Op.i32_load,
    storeOp: Op.i32_store,
  },
  Float32Array: {
    elementType: 'f32',
    bytesPerElement: 4,
    loadOp: Op.f32_load,
    storeOp: Op.f32_store,
  },
  Float64Array: {
    elementType: 'f64',
    bytesPerElement: 8,
    loadOp: Op.f64_load,
    storeOp: Op.f64_store,
  },
}

/** Parameter with type annotation */
interface TypedParam {
  name: string
  type: WasmValueType
  isArray?: boolean
  arrayType?: string // e.g., "Float32Array"
}

// ============================================================================
// Compilation Context
// ============================================================================

/**
 * Signature of a wasm function in the current module. Used to resolve
 * cross-function calls (wasm-to-wasm `call <index>` instructions) without
 * routing through JS. Populated by compileKernels before compiling
 * any individual body, so forward references and mutual recursion work.
 */
export interface ModuleFunctionSig {
  /** Function index in the composed module */
  index: number
  /** Parameter types (used for arg-type checking + auto-conversion) */
  params: TypedParam[]
  /** What it returns, or nothing */
  returns?: ReturnType
}

interface CompileContext {
  /** Parameter definitions */
  params: TypedParam[]
  /** Local variable definitions (name -> local index, type) */
  locals: Map<string, Local>
  /**
   * The variables that something is put in that may not be a whole number, or past an i32, and the first
   * such thing. Found by compiling the kernel.
   */
  fractional: Map<acorn.VariableDeclarator, acorn.Expression | undefined>
  /** The variables that a number is put in somewhere that a single can't be sure to hold. */
  wide: Set<acorn.VariableDeclarator>
  /** Types said in the body, `let n: i32`, by where the name starts. */
  said: Map<number, WasmValueType>
  /** The text the nodes are of, for messages. */
  source: string
  /** The numbers of its file, by name. A variable with the same name hides one. */
  constants: Map<string, Constant>
  /** Next available local index */
  nextLocalIndex: number
  /** Locals that can be used again, and those in use: the kernel's variables, and our own. */
  free: WasmLocal[]
  named: WasmLocal[]
  own: WasmLocal[]
  /** Local types for the locals section */
  localTypes: WasmValueType[]
  /** Warnings collected during compilation */
  warnings: string[]
  /** Errors collected during compilation */
  errors: string[]
  /** Where each of them is: the start of the innermost statement round it. */
  places: number[]
  /** How many blocks are open here: a branch says how many of them it leaves. */
  nesting: number
  /** For each loop round this, how many were open just inside the block that ends it, or its turn. */
  loops: {
    break: number
    continue: number
    broken: boolean
    /** The variables that are new on each turn: those declared in its body. */
    fresh: Set<string>
  }[]
  /** The variable or array that what is being compiled is put in. */
  into?: string
  /** For each variable and array, the names that are read to make what is put in it. */
  madeOf: Map<string, Set<string>>
  /** The types found so far. Asked again for each part, one inside sixty others took for ever. */
  types: WeakMap<acorn.Node, WasmValueType>
  /** Whether we need to import Math functions */
  needsMathImports: Set<string>
  /** Whether we need memory */
  needsMemory: boolean
  /** What the kernel says it returns, or nothing */
  returns?: ReturnType
  /** Names declared in the CURRENT block scope (a duplicate is an error only here). */
  scopeNames: Set<string>
  /** Names this block, or one round it, declares further down: they can't be used yet. */
  coming: Set<string>
  /** WAT text representation lines (for debugging) */
  wat: string[]
  /** Current indentation level for WAT */
  watIndent: number
  /**
   * Other wasm functions in the same composed module that this body can
   * call directly via `call <index>` instructions (no JS↔wasm boundary).
   * Populated when compiling via compileKernels; empty for the
   * single-block compileKernel path.
   */
  moduleFunctions: Map<string, ModuleFunctionSig>
  /** The array parameters this body stores into itself. */
  writes: Set<string>
  /** Array parameters handed to another kernel, which may store into them. */
  handsOn: HandedOn[]
}

interface Local {
  index: number
  type: WasmValueType
  /** Where a variable of the body was declared. A parameter and a local of our own have none. */
  declared?: acorn.VariableDeclarator
  /** The kernel says its type, so it can't be made another. */
  said?: boolean
  /** It is a `const`. */
  fixed?: boolean
}

interface WasmLocal {
  index: number
  type: WasmValueType
}

/** `name` is passed as parameter `param` of the function at index `to`. */
interface HandedOn {
  name: string
  to: number
  param: number
}

function createContext(
  params: TypedParam[],
  returns: ReturnType | undefined,
  moduleFunctions: Map<string, ModuleFunctionSig>,
  body: Pick<
    CompileContext,
    'fractional' | 'wide' | 'said' | 'source' | 'constants' | 'madeOf'
  >
): CompileContext {
  const ctx: CompileContext = {
    ...body,
    params,
    locals: new Map(),
    nextLocalIndex: params.length,
    free: [],
    named: [],
    own: [],
    localTypes: [],
    warnings: [],
    errors: [],
    places: [],
    nesting: 0,
    loops: [],
    needsMathImports: new Set(),
    needsMemory: false,
    returns,
    scopeNames: new Set(params.map((p) => p.name)),
    coming: new Set(),
    wat: [],
    watIndent: 1,
    moduleFunctions,
    writes: new Set(),
    handsOn: [],
    types: new WeakMap(),
  }

  // Add params to locals map
  params.forEach((p, i) => {
    ctx.locals.set(p.name, { index: i, type: p.type, said: true })
  })

  return ctx
}

function declareLocal(
  ctx: CompileContext,
  name: string,
  type: WasmValueType,
  more?: Pick<Local, 'declared' | 'said' | 'fixed'>
): number {
  if (ctx.scopeNames.has(name)) {
    ctx.errors.push(`Duplicate local declaration: ${name}`)
    return ctx.locals.get(name)!.index
  }
  const index = takeLocal(ctx, type, ctx.named)
  ctx.locals.set(name, { index, type, ...more })
  ctx.scopeNames.add(name)
  ctx.coming.delete(name)
  return index
}

/**
 * A WebAssembly local: one that isn't used any more, or a new one. A browser makes room for each on every
 * call, and until it has optimized a kernel it pays for them all: the first call of a large one took 5%
 * less this way (board #6140). What the last user put in it is still there, so set it before it is read.
 */
function takeLocal(
  ctx: CompileContext,
  type: WasmValueType,
  inUse: WasmLocal[]
): number {
  const at = ctx.free.findLastIndex((l) => l.type === type)
  const local =
    at >= 0 ? ctx.free.splice(at, 1)[0] : { index: ctx.nextLocalIndex++, type }
  if (at < 0) ctx.localTypes.push(type)
  inUse.push(local)
  return local.index
}

/** A variable of the compiler's own, by its encoded index. It lasts until its statement ends. */
const ownLocal = (ctx: CompileContext, type: WasmValueType): number[] =>
  encodeULEB128(takeLocal(ctx, type, ctx.own))

/**
 * Run `body` in a new block scope, as `let`/`const` in JavaScript: names declared inside get
 * their own locals and vanish at the end, and then another variable can have their place. Two sibling `for (let i …)` loops used to
 * collide ("Duplicate local declaration: i").
 */
function inScope<T>(
  ctx: CompileContext,
  body: () => T,
  statements: acorn.Statement[] = []
): T {
  const savedLocals = ctx.locals
  const savedComing = ctx.coming
  ctx.coming = new Set([...ctx.coming, ...declaredIn(statements)])
  const savedNames = ctx.scopeNames
  const named = ctx.named.length
  ctx.locals = new Map(ctx.locals)
  ctx.scopeNames = new Set()
  try {
    return body()
  } finally {
    ctx.locals = savedLocals
    ctx.coming = savedComing
    ctx.scopeNames = savedNames
    ctx.free.push(...ctx.named.splice(named))
  }
}

/** The names that these statements declare for the block they are in. */
const declaredIn = (statements: acorn.Statement[]): string[] =>
  statements.flatMap((s) =>
    s.type === 'VariableDeclaration'
      ? s.declarations.flatMap(({ id }) =>
          id.type === 'Identifier' ? [id.name] : []
        )
      : []
  )

function getLocal(ctx: CompileContext, name: string): Local | undefined {
  return ctx.coming.has(name) ? undefined : ctx.locals.get(name)
}

/** The number of the file that `name` is, if no variable hides it. */
function getConstant(ctx: CompileContext, name: string): Constant | undefined {
  return ctx.coming.has(name) || getLocal(ctx, name)
    ? undefined
    : ctx.constants.get(name) ?? EVERYWHERE.get(name)
}

/** The numbers that have a name in every JavaScript file. */
export const EVERYWHERE = new Map<string, Constant>([
  ['Infinity', { type: 'f64', value: Infinity }],
  ['NaN', { type: 'f64', value: NaN }],
])

// ============================================================================
// AST Compilation
// ============================================================================

/** `push(...code)` fails on a very long list. */
function append(to: number[], code: number[]): void {
  for (const byte of code) to.push(byte)
}

/** The statements of a block. A variable's place is free after the last one that mentions it. */
function compileStatements(
  statements: acorn.Statement[],
  ctx: CompileContext
): number[] {
  const last = new Map<string, acorn.Statement>()
  for (const statement of statements)
    eachName(statement, (name) => last.set(name, statement))
  const done = new Map<acorn.Statement, string[]>()
  for (const name of new Set(declaredIn(statements))) {
    const statement = last.get(name)!
    done.set(statement, [...(done.get(statement) ?? []), name])
  }
  const code: number[] = []
  for (const statement of statements) {
    append(code, compileStatement(statement, ctx))
    for (const name of done.get(statement) ?? []) {
      const index = ctx.locals.get(name)?.index
      const at = ctx.named.findIndex((l) => l.index === index)
      if (at >= 0) ctx.free.push(...ctx.named.splice(at, 1))
    }
  }
  return code
}

/** Every name in a piece of the program, whatever it is the name of. */
function eachName(node: unknown, tell: (name: string) => void): void {
  if (Array.isArray(node)) for (const one of node) eachName(one, tell)
  else if (node && typeof node === 'object') {
    const { type, name } = node as acorn.Identifier
    if (type === 'Identifier') tell(name)
    else for (const part of Object.values(node)) eachName(part, tell)
  }
}

/** Compile a statement, return WASM instructions */
function compileStatement(
  node: acorn.Statement,
  ctx: CompileContext
): number[] {
  const own = ctx.own.length
  const code = statementCode(node, ctx)
  ctx.free.push(...ctx.own.splice(own))
  while (ctx.places.length < ctx.errors.length) ctx.places.push(node.start)
  return code
}

function statementCode(node: acorn.Statement, ctx: CompileContext): number[] {
  switch (node.type) {
    case 'ExpressionStatement': {
      // Expression statement - compile and drop result
      return compileUnused((node as acorn.ExpressionStatement).expression, ctx)
    }

    case 'ReturnStatement': {
      const { argument } = node as acorn.ReturnStatement
      if (!argument) {
        if (ctx.returns)
          ctx.errors.push(
            '`return` without a value, in a kernel that says it returns one'
          )
        return [Op.return]
      }
      if (!ctx.returns) {
        ctx.errors.push(
          'it returns a value, so it has to say its type: i32, f32 or f64'
        )
        return []
      }
      return [
        ...compileAs(argument, ctx.returns, ctx, 'what it returns'),
        Op.return,
      ]
    }

    case 'VariableDeclaration': {
      const decl = node as acorn.VariableDeclaration
      const code: number[] = []
      if (decl.kind === 'var')
        ctx.errors.push(
          '`var` is not supported, because its scope is the whole kernel: write `let`'
        )
      for (const declarator of decl.declarations) {
        if (declarator.id.type !== 'Identifier') {
          ctx.errors.push('Destructuring is not supported in a kernel')
          continue
        }
        const name = (declarator.id as acorn.Identifier).name
        // With no value it is undefined in JavaScript, which is NaN to arithmetic. It has to be said:
        // a WebAssembly local keeps what the last turn of a loop left in it.
        const { init } = declarator
        const said = ctx.said.get(declarator.id.start)
        const from = init ? inferExprType(init, ctx) : 'f64'
        if (init && !isWhole(init, ctx)) notWhole(ctx, declarator, init)
        if (!init) {
          notWhole(ctx, declarator)
          if (said === 'i32')
            ctx.errors.push(
              `\`${name}\` is an i32, so it needs a value: with none it is NaN`
            )
          if (said && isVector(said)) {
            ctx.errors.push(
              `\`${name}\` is an ${said}, so it needs a value: start with ${said}_splat(0)`
            )
            declareLocal(ctx, name, said, { declared: declarator, said: true })
            continue
          }
        }
        // A whole number to start with, and a fraction later, or a single and then a double: it has to
        // hold both.
        const type =
          said ??
          ((from === 'i32' && ctx.fractional.has(declarator)) ||
          (from === 'f32' && ctx.wide.has(declarator))
            ? 'f64'
            : from)
        const value = init
          ? puttingIn(name, ctx, () =>
              compileAs(init, type, ctx, `\`${name}\``)
            )
          : [Op.f64_const, ...encodeF64(NaN), ...convert('f64', type, ctx, '')]
        const index = declareLocal(ctx, name, type, {
          declared: declarator,
          said: said !== undefined,
          fixed: decl.kind === 'const',
        })
        code.push(...value, Op.local_set, ...encodeULEB128(index))
      }
      return code
    }

    case 'WhileStatement':
    case 'DoWhileStatement':
      return compileLoop(node, ctx)

    case 'BreakStatement':
    case 'ContinueStatement': {
      const { label } = node as acorn.BreakStatement
      const loop = ctx.loops.at(-1)
      if (label || !loop) {
        ctx.errors.push(
          'a label is not supported: `break` and `continue` are for the loop they are in'
        )
        return []
      }
      const breaks = node.type === 'BreakStatement'
      if (breaks) loop.broken = true
      const target = breaks ? loop.break : loop.continue
      return [Op.br, ...encodeULEB128(ctx.nesting - target)]
    }

    case 'LabeledStatement':
      ctx.errors.push(
        'a label is not supported: `break` and `continue` are for the loop they are in'
      )
      return []

    case 'ForStatement': {
      const forStmt = node as acorn.ForStatement
      // The init's `let` is scoped to the loop, as in JavaScript.
      return inScope(
        ctx,
        () => compileLoop(forStmt, ctx),
        forStmt.init?.type === 'VariableDeclaration' ? [forStmt.init] : []
      )
    }

    case 'IfStatement': {
      const ifStmt = node as acorn.IfStatement
      return compileIf(ifStmt, ctx)
    }

    case 'BlockStatement': {
      const block = node as acorn.BlockStatement
      return inScope(ctx, () => compileStatements(block.body, ctx), block.body)
    }

    // A stray `;` is a statement that does nothing; it was refused as "EmptyStatement" (#4121).
    case 'EmptyStatement':
      return []

    default:
      ctx.errors.push(`Unsupported statement type: ${node.type}`)
      return []
  }
}

/** The array parameter `node` names, if it does and no inner variable hides it. */
function arrayParam(
  node: acorn.Node | undefined,
  ctx: CompileContext
): TypedParam | undefined {
  if (node?.type !== 'Identifier') return
  const { name } = node as acorn.Identifier
  const index = ctx.params.findIndex((p) => p.name === name)
  const param = ctx.params[index]
  return param?.isArray && getLocal(ctx, name)?.index === index
    ? param
    : undefined
}

/**
 * The address of the array a vector load or store names. It must hold what the vector does: from any
 * other array it would read the bits of something else.
 */
function compileVectorPointer(
  operation: string,
  node: acorn.Expression,
  ctx: CompileContext
): number[] {
  const wanted = operation.startsWith('f32x4')
    ? 'Float32Array'
    : operation.startsWith('i32x4')
    ? 'Int32Array'
    : 'Float64Array'
  const param = arrayParam(node, ctx)
  if (param?.arrayType === wanted)
    return [Op.local_get, ...encodeULEB128(getLocal(ctx, param.name)!.index)]
  ctx.errors.push(
    param
      ? `${operation} takes ${aOr(wanted)}, and \`${param.name}\` is ${aOr(
          param.arrayType!
        )}`
      : `${
          node.type === 'Identifier' ? node.name : 'the pointer'
        } is not a typed array parameter`
  )
  return []
}

/** "a Float32Array", "an Int32Array" */
const aOr = (type: string) => `${type.startsWith('Int') ? 'an' : 'a'} ${type}`

/**
 * Compiles any loop:
 *
 *     block            `break` leaves this
 *       loop
 *         leave if the condition is false   (do while: after the body)
 *         block        `continue` leaves this
 *           body
 *         end
 *         update
 *         round again
 */
function compileLoop(
  node: acorn.ForStatement | acorn.WhileStatement | acorn.DoWhileStatement,
  ctx: CompileContext
): number[] {
  const code: number[] = []
  if (node.type === 'ForStatement' && node.init)
    append(
      code,
      node.init.type === 'VariableDeclaration'
        ? compileStatement(node.init, ctx)
        : compileUnused(node.init, ctx)
    )
  const leave = node.test
    ? [...compileCondition(node.test, ctx), Op.i32_eqz, Op.br_if, 1]
    : []
  code.push(Op.block, Type.void, Op.loop, Type.void)
  if (node.type !== 'DoWhileStatement') append(code, leave)

  code.push(Op.block, Type.void)
  ctx.nesting += 3
  ctx.loops.push({
    break: ctx.nesting - 2,
    continue: ctx.nesting,
    broken: false,
    fresh: declaredWithin(node.body),
  })
  append(code, compileStatement(node.body, ctx))
  const { broken } = ctx.loops.pop()!
  if (broken) BROKEN.add(node)
  ctx.nesting -= 3
  code.push(Op.end)

  if (node.type === 'DoWhileStatement') append(code, leave)
  if (node.type === 'ForStatement' && node.update)
    append(code, compileUnused(node.update, ctx))
  code.push(Op.br, 0, Op.end, Op.end)
  return code
}

/** The loops that have a `break`. */
const BROKEN = new WeakSet<acorn.Node>()

/** Can what comes after this statement be reached? As TypeScript works it out, more or less. */
function goesOn(node: acorn.Statement | null | undefined): boolean {
  switch (node?.type) {
    case 'ReturnStatement':
    case 'BreakStatement':
    case 'ContinueStatement':
      return false
    case 'BlockStatement':
      return node.body.every(goesOn)
    case 'IfStatement':
      return goesOn(node.consequent) || goesOn(node.alternate)
    case 'ForStatement':
    case 'WhileStatement':
    case 'DoWhileStatement': {
      const { test } = node
      const forever = !test || (test.type === 'Literal' && test.value === true)
      return !forever || BROKEN.has(node)
    }
    default:
      return true
  }
}

/** Compile an if statement */
function compileIf(node: acorn.IfStatement, ctx: CompileContext): number[] {
  const code = [...compileCondition(node.test, ctx), Op.if, Type.void]
  ctx.nesting++
  append(code, compileStatement(node.consequent, ctx))
  if (node.alternate)
    append(code, [Op.else, ...compileStatement(node.alternate, ctx)])
  ctx.nesting--
  code.push(Op.end)
  return code
}

/** Expressions whose value nobody reads: only there can a kernel that returns nothing be called. */
const NOT_USED = new WeakSet<acorn.Node>()
function notUsed(node: acorn.Expression): void {
  NOT_USED.add(node)
  if (node.type === 'SequenceExpression') node.expressions.forEach(notUsed)
  else if (node.type === 'LogicalExpression') notUsed(node.right)
  else if (node.type === 'ConditionalExpression') {
    notUsed(node.consequent)
    notUsed(node.alternate)
  }
}

/** Whether this is a call of something that gives nothing. The code for it ends in a 0, for a `drop`. */
const givesNothing = (node: acorn.Expression, ctx: CompileContext): boolean => {
  if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier')
    return false
  const { name } = node.callee
  const fn = ctx.moduleFunctions.get(name)
  return fn ? !fn.returns : name in SIMD && name.endsWith('_store')
}

/**
 * An expression that is there for what it does. Nobody reads its value, so it isn't saved, and nothing is left to
 * drop (board #6164).
 */
function compileUnused(node: acorn.Expression, ctx: CompileContext): number[] {
  notUsed(node)
  if (node.type === 'AssignmentExpression')
    return compileAssignment(node, ctx, false)
  if (node.type === 'UpdateExpression') return compileUpdate(node, ctx, false)
  if (node.type === 'SequenceExpression')
    return node.expressions.flatMap((one) => compileUnused(one, ctx))
  const code = compileExpression(node, ctx)
  return givesNothing(node, ctx) ? code.slice(0, -2) : [...code, Op.drop]
}

/** Whether a condition compiles to exactly 0 or 1. A number doesn't: 1 & 2 is 0, but `1 && 2` is true. */
const isYesOrNo = (node: acorn.Expression): boolean =>
  node.type === 'LogicalExpression'
    ? isYesOrNo(node.left) && isYesOrNo(node.right)
    : node.type === 'BinaryExpression' && COMPARISONS.includes(node.operator)

/**
 * How many operations an expression takes, if it may be worked out even where JavaScript would skip it: it reads
 * no array, calls nothing, changes nothing and can't fail. Infinity if it may not.
 */
const work = (node: acorn.Node): number => {
  const n = node as any
  switch (n.type) {
    case 'Identifier':
    case 'Literal':
      return 0
    case 'BinaryExpression':
      return ['+', '-', '*', ...COMPARISONS].includes(n.operator)
        ? 1 + work(n.left) + work(n.right)
        : Infinity
    case 'LogicalExpression':
      return 1 + work(n.left) + work(n.right)
    case 'UnaryExpression':
      return ['-', '!'].includes(n.operator) ? 1 + work(n.argument) : Infinity
    case 'ConditionalExpression':
      return 1 + work(n.test) + work(n.consequent) + work(n.alternate)
    default:
      return Infinity
  }
}

/**
 * Whether the right of `&&` or `||` may be worked out where JavaScript would skip it. Then there is no branch,
 * which the processor could guess wrong. The starfield's `plot`, which asks whether a star is in
 * the picture, takes a sixth less time for it (board #6045).
 */
const isCheap = (node: acorn.Node): boolean => work(node) < Infinity

/**
 * The most operations that the two sides of a `? :` may take together to be both worked out, without a branch. In
 * Chrome, up to here it is as fast as a branch that is always guessed right, and up to five times faster than
 * one that isn't. With twice as many it is a third slower than the first (board #6199).
 */
const LITTLE = 4

/** Compiles what is put in a variable, or in an array. */
function puttingIn<T>(
  name: string | undefined,
  ctx: CompileContext,
  compile: () => T
): T {
  const { into } = ctx
  ctx.into = name
  const code = compile()
  ctx.into = into
  return code
}

/** For each variable and array in `node`, the names that are read to make what is put in it. */
function whatMakes(
  node: unknown,
  made = new Map<string, Set<string>>()
): Map<string, Set<string>> {
  if (!node || typeof node !== 'object') return made
  const put = (to: acorn.Node, value: acorn.Node) => {
    const name = nameOf(to)
    if (name === undefined) return
    if (!made.has(name)) made.set(name, new Set())
    eachName(value, (from) => made.get(name)!.add(from))
  }
  const { type, left, right, id, init } = node as any
  if (type === 'AssignmentExpression') put(left, right)
  if (type === 'VariableDeclarator' && init) put(id, init)
  for (const part of Object.values(node)) whatMakes(part, made)
  return made
}

/** The variables declared anywhere in it. */
function declaredWithin(node: unknown, names = new Set<string>()): Set<string> {
  if (!node || typeof node !== 'object') return names
  const { type, id } = node as acorn.VariableDeclarator
  if (type === 'VariableDeclarator' && id.type === 'Identifier')
    names.add(id.name)
  for (const part of Object.values(node)) declaredWithin(part, names)
  return names
}

/** The variable, or the array of an element. */
const nameOf = (node: any): string | undefined =>
  node.type === 'Identifier'
    ? node.name
    : node.type === 'MemberExpression' && node.object.type === 'Identifier'
    ? node.object.name
    : undefined

/**
 * Whether a test in a loop needs what it settled on the last turn: `s = s + x > 1000 ? 0 : s + x`. Without a branch
 * each turn would wait for the one before it. With one, the processor guesses and goes on, and such a guess is
 * nearly always right: a wrapping sum takes a third of the time (board #6199). Something has to last from
 * one turn to the next for that, so not `let t = xs[i]; t = t < 0 ? 0 : t`.
 */
function waitsForItself(test: acorn.Expression, ctx: CompileContext): boolean {
  const { into } = ctx
  const fresh = ctx.loops.at(-1)?.fresh
  if (into === undefined || !fresh) return false
  // each name twice: reached by way of something that lasts, or not
  const seen = new Set<string>()
  const next: [name: string, lasts: boolean][] = []
  const reach = (name: string, lasted: boolean) => {
    const lasts = lasted || !fresh.has(name)
    if (seen.has(`${name} ${lasts}`)) return
    seen.add(`${name} ${lasts}`)
    next.push([name, lasts])
  }
  eachName(test, (name) => reach(name, false))
  for (let one; (one = next.pop()); )
    for (const name of ctx.madeOf.get(one[0]) ?? []) reach(name, one[1])
  return seen.has(`${into} true`)
}

/** Whether working `node` out changes a variable. */
const changesOne = (node: unknown): boolean =>
  Array.isArray(node)
    ? node.some(changesOne)
    : !!node &&
      typeof node === 'object' &&
      (['AssignmentExpression', 'UpdateExpression'].includes(
        (node as acorn.Node).type
      ) ||
        Object.values(node).some(changesOne))

/** An expression as a condition: 1 where JavaScript would take it as true, 0 where not. */
function compileCondition(
  node: acorn.Expression,
  ctx: CompileContext
): number[] {
  if (
    node.type === 'LogicalExpression' &&
    (node.operator === '&&' || node.operator === '||')
  ) {
    const left = compileCondition(node.left, ctx)
    const right = compileCondition(node.right, ctx)
    if (isYesOrNo(node.left) && isYesOrNo(node.right) && isCheap(node.right))
      return [
        ...left,
        ...right,
        node.operator === '&&' ? Op.i32_and : Op.i32_or,
      ]
    const [yes, no] =
      node.operator === '&&'
        ? [right, [Op.i32_const, 0]]
        : [[Op.i32_const, 1], right]
    return [...left, Op.if, Type.i32, ...yes, Op.else, ...no, Op.end]
  }
  return truth(compileExpression(node, ctx), inferExprType(node, ctx), ctx)
}

function truth(
  code: number[],
  type: WasmValueType,
  ctx: CompileContext
): number[] {
  // neither 0 nor NaN is above 0
  if (type === 'f64')
    return [...code, Op.f64_abs, Op.f64_const, ...encodeF64(0), Op.f64_gt]
  if (type === 'f32')
    return [...code, Op.f32_abs, Op.f32_const, ...encodeF32(0), Op.f32_gt]
  if (isVector(type))
    ctx.errors.push(
      `${say(
        type
      )} is not a condition: it is several at a time. Ask f32x4_any_true or f64x2_any_true ` +
        'of a mask'
    )
  return code
}

/** An expression, as this type. `what` is what it is for, for the message when it can't be. */
function compileAs(
  node: acorn.Expression,
  to: WasmValueType,
  ctx: CompileContext,
  what: string
): number[] {
  const from = inferExprType(node, ctx)
  // a vector is refused as one
  // `n >>> 0` is whole, but may be past an i32 (then this throws), so it isn't what `isWhole` asks
  const shifted = node.type === 'BinaryExpression' && node.operator === '>>>'
  if (to === 'i32' && !isVector(from) && !isWhole(node, ctx) && !shifted)
    ctx.errors.push(mayHaveFraction(what, textOf(node, ctx)))
  // Going to an i32 drops the fraction by itself.
  const inner = to === 'i32' ? truncated(node) : undefined
  if (inner)
    return [
      ...compileExpression(inner, ctx),
      ...convert(inferExprType(inner, ctx), to, ctx, what),
    ]
  return [...compileExpression(node, ctx), ...convert(from, to, ctx, what)]
}

/** Notes that `put` is put in a variable, so that it can't be an i32. With nothing put in it, it is NaN. */
function notWhole(
  ctx: CompileContext,
  declared: acorn.VariableDeclarator,
  put?: acorn.Expression
): void {
  if (!ctx.fractional.has(declared)) ctx.fractional.set(declared, put)
}

/** What to say when `operator` needs an i32 and one of these isn't: which, and what made it so. */
function needsWhole(
  operator: string,
  sides: acorn.Expression[],
  ctx: CompileContext
): string | undefined {
  const names = sides.flatMap(namesIn)
  for (const name of names) {
    const local = getLocal(ctx, name)
    const put = local?.declared && ctx.fractional.get(local.declared)
    if (!put || local.type !== 'f64') continue
    const text = writtenOut(put, ctx)
    const why = `\`${operator}\` needs integer (i32) operands in WASM, and \`${name}\` is an f64, because \`${text}\` is put in it`
    if (put.type !== 'BinaryExpression' || put.operator !== '>>>')
      return `${why}: ${SAY_I32}`
    // The bitwise operators take the 32 bits, whatever their sign. `%` doesn't.
    return `${why} and can be past an i32${
      operator === '%'
        ? ''
        : `: put \`(${text}) | 0\` in it, and write \`${name} >>> 0\` where you need the number`
    }`
  }
}

/** The variables an expression is made of, through its arithmetic. */
const namesIn = (node: acorn.Expression | acorn.PrivateIdentifier): string[] =>
  node.type === 'Identifier'
    ? [node.name]
    : node.type === 'BinaryExpression'
    ? [...namesIn(node.left), ...namesIn(node.right)]
    : node.type === 'UnaryExpression'
    ? namesIn(node.argument)
    : []

/** Its text. What `h >>>= k` puts in `h` is nowhere in the text, so that is written out. */
function writtenOut(node: acorn.Expression, ctx: CompileContext): string {
  const { left, right } = node as acorn.BinaryExpression
  const short =
    node.type === 'BinaryExpression' &&
    ctx.source.slice(left.end, right.start).includes(`${node.operator}=`)
  if (!short) return textOf(node, ctx)
  const by = textOf(right, ctx)
  return `${textOf(left, ctx)} ${node.operator} ${
    /^\w+$/.test(by) ? by : `(${by})`
  }`
}

/** The `x` of `Math.trunc(x)`. */
const truncated = (node: acorn.Expression): acorn.Expression | undefined =>
  mathMethod(node) === 'trunc' &&
  (node as acorn.CallExpression).arguments.length === 1
    ? ((node as acorn.CallExpression).arguments[0] as acorn.Expression)
    : undefined

const mathMethod = (node: acorn.Expression): string | undefined => {
  if (node.type !== 'CallExpression') return
  const { callee } = node
  return callee.type === 'MemberExpression' &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'Math' &&
    !callee.computed &&
    callee.property.type === 'Identifier'
    ? callee.property.name
    : undefined
}

const textOf = (node: acorn.Node, ctx: CompileContext): string =>
  ctx.source.slice(node.start, node.end)

/** Why a fraction is refused where only an i32 will do. It was dropped, without a word. */
const mayHaveFraction = (what: string, text: string): string =>
  `${what} is a whole number (i32), and \`${text}\` may have a fraction: write ` +
  `\`Math.trunc(${text})\` to drop it`

/**
 * Whether an expression can only be a whole number, by the way it is made (or NaN, or infinite, which
 * throw when they are made an i32). A variable is whole if all that is put in it is.
 */
function isWhole(node: acorn.Expression, ctx: CompileContext): boolean {
  if (inferExprType(node, ctx) === 'i32') return true
  const whole = (n: acorn.Node) => isWhole(n as acorn.Expression, ctx)
  switch (node.type) {
    case 'Literal':
      return (
        Number.isInteger(node.value) && Math.abs(node.value as number) < 2 ** 31
      )
    case 'Identifier': {
      const constant = getConstant(ctx, node.name)
      if (constant)
        return (
          Number.isInteger(constant.value) && Math.abs(constant.value) < 2 ** 31
        )
      const declared = getLocal(ctx, node.name)?.declared
      return declared !== undefined && !ctx.fractional.has(declared)
    }
    case 'BinaryExpression':
      if (node.operator === '>>>') return fitsShifted(node.right, ctx)
      return (
        WHOLE_ONLY.includes(node.operator) ||
        (['+', '-', '*'].includes(node.operator) &&
          whole(node.left) &&
          whole(node.right))
      )
    case 'UnaryExpression':
      // the least i32 is written as the negative of a number that isn't one
      return (
        node.operator === '~' ||
        whole(node.argument) ||
        (node.operator === '-' &&
          node.argument.type === 'Literal' &&
          node.argument.value === 2 ** 31)
      )
    case 'UpdateExpression':
      return whole(node.argument)
    case 'AssignmentExpression': {
      if (node.left.type === 'Identifier') return whole(node.left)
      // of an element: what was put in it, before it is made to fit
      const operator = node.operator.slice(0, -1)
      if (operator === '>>>') return fitsShifted(node.right, ctx)
      return (
        WHOLE_ONLY.includes(operator) ||
        (['', '+', '-', '*'].includes(operator) &&
          whole(node.right) &&
          (operator === '' || whole(node.left)))
      )
    }
    case 'ConditionalExpression':
      return whole(node.consequent) && whole(node.alternate)
    case 'LogicalExpression':
      return whole(node.left) && whole(node.right)
    case 'SequenceExpression':
      return whole(node.expressions.at(-1)!)
    case 'CallExpression': {
      const method = mathMethod(node)
      if (method === undefined) return false
      return (
        ['floor', 'ceil', 'trunc', 'clz32'].includes(method) ||
        (['abs', 'min', 'max'].includes(method) && node.arguments.every(whole))
      )
    }
    default:
      return false
  }
}

/** Whether it is a number written out, or a constant, that is the same in single precision. */
function fitsSingle(node: acorn.Expression, ctx: CompileContext): boolean {
  if (node.type === 'UnaryExpression' && node.operator === '-')
    return fitsSingle(node.argument, ctx)
  const value =
    node.type === 'Literal'
      ? node.value
      : node.type === 'Identifier'
      ? getConstant(ctx, node.name)?.value
      : undefined
  return typeof value === 'number' && Math.fround(value) === value
}

function convert(
  from: WasmValueType,
  to: WasmValueType,
  ctx: CompileContext,
  what: string
): number[] {
  const op = convertOp(from, to)
  if (op === undefined)
    ctx.errors.push(`${what} holds ${say(to)}, and this is ${say(from)}`)
  return op == null ? [] : [op]
}

/** The type that holds either operand's values, for arithmetic. */
function wider(a: WasmValueType, b: WasmValueType): WasmValueType {
  if (a === b) return a
  if (isVector(a)) return a
  if (isVector(b)) return b
  if (a === 'f64' || b === 'f64') return 'f64'
  if (a === 'f32' || b === 'f32') return 'f32'
  return 'i32'
}

/** The type of a choice between two values. An f32 can't hold every i32, and nothing may be lost. */
function either(a: WasmValueType, b: WasmValueType): WasmValueType {
  return a === b ? a : isVector(a) || isVector(b) ? wider(a, b) : 'f64'
}

const SAY_I32 = 'make one with `let n: i32 = Math.trunc(x)`'

const COMPARISONS = ['<', '>', '<=', '>=', '==', '!=', '===', '!==']
const BITWISE = ['|', '&', '^', '<<', '>>', '>>>']
/** The operators that WebAssembly has for whole numbers only. */
const WHOLE_ONLY = ['%', ...BITWISE]

/** The type of `a op b`. */
function resultOf(
  operator: string,
  a: WasmValueType,
  b: WasmValueType
): WasmValueType {
  if (COMPARISONS.includes(operator) || WHOLE_ONLY.includes(operator))
    return 'i32'
  // `/` is JavaScript's division, so two integers divide as f64. `i32.div_s` TRUNCATED: 7 / 2 was 3,
  // and `x / w - 0.5` silently `0 - 0.5` for x < w.
  if (operator === '/' && a === 'i32' && b === 'i32') return 'f64'
  return wider(a, b)
}

/** The same, of two expressions. */
function typeOf(
  operator: string,
  left: acorn.Expression,
  right: acorn.Expression,
  ctx: CompileContext
): WasmValueType {
  if (WHOLE_ONLY.includes(operator))
    return isDouble(left, ctx) ||
      isDouble(right, ctx) ||
      (operator === '>>>' && !fitsShifted(right, ctx))
      ? 'f64'
      : 'i32'
  return resultOf(operator, inferExprType(left, ctx), inferExprType(right, ctx))
}

/**
 * Whether an operand of `%` or a bitwise operator makes the result an f64. An f64 does, or
 * `(Math.floor(x) % 86400000) * 1000` would wrap. Not what `>>>` gives of two i32s, which is an f64
 * only to hold 32 bits: `h ^ (h >>> n)` stays an i32.
 */
const isDouble = (node: acorn.Expression, ctx: CompileContext): boolean =>
  inferExprType(node, ctx) === 'f64' &&
  !(
    node.type === 'BinaryExpression' &&
    node.operator === '>>>' &&
    !isDouble(node.left as acorn.Expression, ctx) &&
    !isDouble(node.right, ctx)
  )

/** Whether a number is written as a whole one: `4` and `0xfe`, but not `4.0` or `1E3`. */
export const writtenWhole = (raw: string): boolean =>
  /^0[xob]/i.test(raw) || !/[.e]/i.test(raw)

/** Whether `x >>> by` is always an i32: when it moves at least one place. 0 leaves 2 ** 31 and more. */
function fitsShifted(by: acorn.Expression, ctx: CompileContext): boolean {
  const places =
    by.type === 'Literal'
      ? by.value
      : by.type === 'Identifier'
      ? getConstant(ctx, by.name)?.value
      : undefined
  return typeof places === 'number' && (places & 31) !== 0
}

/** `-0`: no i32 is that. */
const isMinusZero = (node: acorn.Expression): boolean =>
  node.type === 'UnaryExpression' &&
  node.operator === '-' &&
  node.argument.type === 'Literal' &&
  node.argument.value === 0

/** Infer the WASM type of an expression */
function inferExprType(
  node: acorn.Expression,
  ctx: CompileContext
): WasmValueType {
  const known = ctx.types.get(node)
  if (known) return known
  const type = findType(node, ctx)
  // what a name is may change, until its own `let`
  if (node.type !== 'Identifier') ctx.types.set(node, type)
  return type
}

function findType(node: acorn.Expression, ctx: CompileContext): WasmValueType {
  switch (node.type) {
    case 'Literal': {
      const lit = node as acorn.Literal
      if (typeof lit.value === 'number') {
        // `0.0` is an f64 though its value is whole
        if (!writtenWhole(lit.raw!)) return 'f64'
        // Check if it's an integer that fits in i32
        if (
          Number.isInteger(lit.value) &&
          lit.value >= -2147483648 &&
          lit.value <= 2147483647
        ) {
          return 'i32'
        }
        return 'f64'
      }
      return typeof lit.value === 'boolean' ? 'i32' : 'f64'
    }

    case 'Identifier': {
      const { name } = node as acorn.Identifier
      return (getLocal(ctx, name) ?? getConstant(ctx, name))?.type ?? 'f64'
    }

    case 'BinaryExpression': {
      return typeOf(
        node.operator,
        node.left as acorn.Expression,
        node.right,
        ctx
      )
    }

    case 'AssignmentExpression': {
      // a variable's own type; for an element, the value before it is made to fit
      if (node.left.type === 'Identifier') return inferExprType(node.left, ctx)
      return node.operator === '='
        ? inferExprType(node.right, ctx)
        : typeOf(
            node.operator.slice(0, -1),
            node.left as acorn.Expression,
            node.right,
            ctx
          )
    }

    case 'UpdateExpression':
      return inferExprType(node.argument, ctx)

    case 'ConditionalExpression':
      return either(
        inferExprType(node.consequent, ctx),
        inferExprType(node.alternate, ctx)
      )

    case 'LogicalExpression':
      return either(
        inferExprType(node.left, ctx),
        inferExprType(node.right, ctx)
      )

    case 'SequenceExpression':
      return inferExprType(node.expressions.at(-1)!, ctx)

    case 'UnaryExpression': {
      const unary = node as acorn.UnaryExpression
      // true or false, or 32 bits
      if (unary.operator === '!') return 'i32'
      if (unary.operator === '~')
        return isDouble(unary.argument, ctx) ? 'f64' : 'i32'
      if (isMinusZero(node)) return 'f64'
      // For negation and bitwise not, result type matches argument type
      return inferExprType(unary.argument as acorn.Expression, ctx)
    }

    case 'MemberExpression': {
      // Array access - check array type
      const member = node as acorn.MemberExpression
      const param = arrayParam(member.object, ctx)
      return (
        (param?.arrayType && TYPED_ARRAYS[param.arrayType]?.elementType) ||
        'f64'
      )
    }

    case 'CallExpression': {
      const call = node as acorn.CallExpression
      if (call.callee.type === 'MemberExpression') {
        const callee = call.callee as acorn.MemberExpression
        if (
          callee.object.type === 'Identifier' &&
          (callee.object as acorn.Identifier).name === 'Math'
        ) {
          return mathMethod(node) === 'clz32' &&
            call.arguments.length === 1 &&
            !isDouble(call.arguments[0] as acorn.Expression, ctx)
            ? 'i32'
            : 'f64'
        }
      }
      // SIMD intrinsics
      if (call.callee.type === 'Identifier') {
        const name = (call.callee as acorn.Identifier).name
        const simd = SIMD[name]
        if (simd) return simd.gives
        // A kernel that returns nothing leaves a 0 for the statement it is in to drop.
        const fn = ctx.moduleFunctions.get(name)
        if (fn) return fn.returns ?? 'i32'
      }
      return 'f64'
    }

    default:
      return 'f64'
  }
}

const constantCode = ({ type, value }: Constant): number[] =>
  type === 'i32'
    ? [Op.i32_const, ...encodeSLEB128(value)]
    : type === 'f32'
    ? [Op.f32_const, ...encodeF32(value)]
    : [Op.f64_const, ...encodeF64(value)]

/** Why there is no `name`. */
const unknown = (ctx: CompileContext, name: string, what: string) =>
  ctx.coming.has(name)
    ? `\`${name}\` is used before its own \`let\` or \`const\``
    : `Unknown ${what}: ${name}`

/** Why `name` can't be assigned to. */
const notAVariable = (ctx: CompileContext, name: string) =>
  getConstant(ctx, name)
    ? `\`${name}\` is a constant, so it can't be changed`
    : unknown(ctx, name, 'variable')

const fixed = (name: string) =>
  `\`${name}\` is a \`const\`, so it can't be changed: write \`let\``

/** Compile an expression, return WASM instructions */
function compileExpression(
  node: acorn.Expression,
  ctx: CompileContext
): number[] {
  switch (node.type) {
    case 'Literal': {
      const lit = node as acorn.Literal
      if (typeof lit.value === 'number') {
        const type = inferExprType(node, ctx)
        if (type === 'i32') {
          return [Op.i32_const, ...encodeSLEB128(lit.value | 0)]
        } else if (type === 'f32') {
          return [Op.f32_const, ...encodeF32(lit.value)]
        } else {
          return [Op.f64_const, ...encodeF64(lit.value)]
        }
      }
      if (typeof lit.value === 'boolean')
        return [Op.i32_const, lit.value ? 1 : 0]
      ctx.errors.push(`Unsupported literal type: ${typeof lit.value}`)
      return [Op.f64_const, ...encodeF64(0)]
    }

    case 'Identifier': {
      const name = (node as acorn.Identifier).name
      if (arrayParam(node, ctx)) {
        // Its value here would be an address, which is no number JavaScript has.
        ctx.errors.push(
          `\`${name}\` is an array, used as a number: read one of its elements, as in \`${name}[0]\``
        )
        return [Op.f64_const, ...encodeF64(0)]
      }
      const local = getLocal(ctx, name)
      if (local) {
        return [Op.local_get, ...encodeULEB128(local.index)]
      }
      const constant = getConstant(ctx, name)
      if (constant) return constantCode(constant)
      ctx.errors.push(unknown(ctx, name, 'identifier'))
      return [Op.f64_const, ...encodeF64(0)]
    }

    case 'BinaryExpression': {
      const bin = node as acorn.BinaryExpression
      return compileBinaryExpr(bin, ctx)
    }

    case 'UnaryExpression': {
      const unary = node as acorn.UnaryExpression
      return compileUnaryExpr(unary, ctx)
    }

    case 'AssignmentExpression': {
      const assign = node as acorn.AssignmentExpression
      return compileAssignment(assign, ctx)
    }

    case 'UpdateExpression': {
      const update = node as acorn.UpdateExpression
      return compileUpdate(update, ctx)
    }

    case 'MemberExpression': {
      const member = node as acorn.MemberExpression
      return compileArrayAccess(member, ctx)
    }

    case 'CallExpression': {
      const call = node as acorn.CallExpression
      return compileCall(call, ctx)
    }

    case 'ConditionalExpression': {
      const type = inferExprType(node, ctx)
      const { test, consequent, alternate } = node
      const asked = compileCondition(test, ctx)
      const [yes, no] = [consequent, alternate].map((side) =>
        compileAs(side, type, ctx, 'one side of `? :`')
      )
      const is = (side: acorn.Node, value: number) =>
        side.type === 'Literal' && (side as acorn.Literal).value === value
      if (
        type === 'i32' &&
        isYesOrNo(test) &&
        is(consequent, 1) &&
        is(alternate, 0)
      )
        return asked
      // The sides come first on the stack, so the test may not change what they read.
      if (
        work(consequent) + work(alternate) <= LITTLE &&
        !changesOne(test) &&
        !waitsForItself(test, ctx)
      )
        return [...yes, ...no, ...asked, Op.select]
      return [...asked, Op.if, Type[type], ...yes, Op.else, ...no, Op.end]
    }

    case 'LogicalExpression': {
      if (node.operator === '??') {
        ctx.errors.push('Unsupported operator: ??')
        return []
      }
      // The value is the left one, or the right: whichever settled it.
      const type = inferExprType(node, ctx)
      const what = `one side of \`${node.operator}\``
      const left = compileAs(node.left, type, ctx, what)
      const kept = ownLocal(ctx, type)
      const get = [Op.local_get, ...kept]
      const right = compileAs(node.right, type, ctx, what)
      const [yes, no] = node.operator === '&&' ? [right, get] : [get, right]
      return [
        ...left,
        ...truth([Op.local_tee, ...kept], type, ctx),
        Op.if,
        Type[type],
        ...yes,
        Op.else,
        ...no,
        Op.end,
      ]
    }

    case 'SequenceExpression': {
      const seq = node as acorn.SequenceExpression
      const code: number[] = []
      for (const one of seq.expressions.slice(0, -1))
        append(code, compileUnused(one, ctx))
      append(code, compileExpression(seq.expressions.at(-1)!, ctx))
      return code
    }

    default:
      ctx.errors.push(`Unsupported expression type: ${node.type}`)
      return [Op.f64_const, ...encodeF64(0)]
  }
}

/** Compile a binary expression */
function compileBinaryExpr(
  node: acorn.BinaryExpression,
  ctx: CompileContext
): number[] {
  const { operator, right } = node
  const left = node.left as acorn.Expression
  const sides = [left, right].map((side) => ({
    node: side,
    ...operand(operator, side, ctx),
  }))
  // A single can't be every i32, so the two are compared as doubles: 16777217 isn't 16777216.
  if (
    COMPARISONS.includes(operator) &&
    sides.some((s) => s.type === 'f32') &&
    sides.some((s) => s.type === 'i32' && !fitsSingle(s.node, ctx))
  )
    for (const side of sides) {
      side.code = [...side.code, ...convert(side.type, 'f64', ctx, operator)]
      side.type = 'f64'
    }
  const [l, r] = sides
  const why =
    WHOLE_ONLY.includes(operator) &&
    needsWhole(
      operator,
      sides.filter((s) => s.type !== 'i32').map((s) => s.node),
      ctx
    )
  if (why) {
    ctx.errors.push(why)
    return []
  }
  if (!WHOLE_ONLY.includes(operator) || inferExprType(node, ctx) !== 'f64')
    return operate(operator, l.code, l.type, r.code, r.type, ctx)
  const [kept, again] = keepSign(operator, l.code, ctx)
  return [
    ...operate(operator, kept, l.type, r.code, r.type, ctx),
    ...asDouble(operator, again),
  ]
}

/**
 * One side of `operator`. Those that need an i32 take any number that can only be whole, such as
 * `Math.min(n, 4)`. Past 32 bits it throws. (Its type stays f64: `Math.max(n, 0) * 100000` mustn't wrap.)
 */
function operand(
  operator: string,
  node: acorn.Expression,
  ctx: CompileContext
): { type: WasmValueType; code: number[] } {
  const given = BITWISE.includes(operator)
    ? bitsOf(node, ctx)
    : { type: inferExprType(node, ctx), code: compileExpression(node, ctx) }
  return WHOLE_ONLY.includes(operator) &&
    given.type === 'f64' &&
    isWhole(node, ctx)
    ? { type: 'i32', code: [...given.code, Op.i32_trunc_f64_s] }
    : given
}

/**
 * What `%` divides, kept so that its sign can be given to the remainder: `-14 % 7` is `-0`. The code
 * for the i32, and the code that gives it again as an f64.
 */
function keepSign(
  operator: string,
  code: number[],
  ctx: CompileContext
): [number[], number[]] {
  if (operator !== '%') return [code, []]
  // before it was made an i32, when it was an f64: that has a -0 too
  const double = code.at(-1) === Op.i32_trunc_f64_s
  const at = ownLocal(ctx, double ? 'f64' : 'i32')
  return double
    ? [
        [...code.slice(0, -1), Op.local_tee, ...at, Op.i32_trunc_f64_s],
        [Op.local_get, ...at],
      ]
    : [
        [...code, Op.local_tee, ...at],
        [Op.local_get, ...at, Op.f64_convert_i32_s],
      ]
}

/** The i32 that `%` or a bitwise operator gave, as the f64 JavaScript has. */
const asDouble = (operator: string, divided: number[]): number[] =>
  operator === '>>>'
    ? [Op.f64_convert_i32_u]
    : operator === '%'
    ? [Op.f64_convert_i32_s, ...divided, Op.f64_copysign]
    : [Op.f64_convert_i32_s]

/**
 * An operand of a bitwise operator. That takes the 32 bits of a number, so what `>>>` gives is as good
 * before it is made a number: `h ^ (h >>> n)`.
 */
function bitsOf(
  node: acorn.Expression,
  ctx: CompileContext
): { type: WasmValueType; code: number[] } {
  const type = inferExprType(node, ctx)
  const code = compileExpression(node, ctx)
  return type === 'f64' &&
    node.type === 'BinaryExpression' &&
    node.operator === '>>>' &&
    code.at(-1) === Op.f64_convert_i32_u
    ? { type: 'i32', code: code.slice(0, -1) }
    : { type, code }
}

const OPERATORS: Record<string, Partial<Record<WasmValueType, number>>> = {
  '+': { i32: Op.i32_add, f32: Op.f32_add, f64: Op.f64_add },
  '-': { i32: Op.i32_sub, f32: Op.f32_sub, f64: Op.f64_sub },
  '*': { i32: Op.i32_mul, f32: Op.f32_mul, f64: Op.f64_mul },
  '/': { f32: Op.f32_div, f64: Op.f64_div },
  '%': { i32: Op.i32_rem_s },
  '<': { i32: Op.i32_lt_s, f32: Op.f32_lt, f64: Op.f64_lt },
  '>': { i32: Op.i32_gt_s, f32: Op.f32_gt, f64: Op.f64_gt },
  '<=': { i32: Op.i32_le_s, f32: Op.f32_le, f64: Op.f64_le },
  '>=': { i32: Op.i32_ge_s, f32: Op.f32_ge, f64: Op.f64_ge },
  '==': { i32: Op.i32_eq, f32: Op.f32_eq, f64: Op.f64_eq },
  '===': { i32: Op.i32_eq, f32: Op.f32_eq, f64: Op.f64_eq },
  '!=': { i32: Op.i32_ne, f32: Op.f32_ne, f64: Op.f64_ne },
  '!==': { i32: Op.i32_ne, f32: Op.f32_ne, f64: Op.f64_ne },
  '|': { i32: Op.i32_or },
  '&': { i32: Op.i32_and },
  '^': { i32: Op.i32_xor },
  '<<': { i32: Op.i32_shl },
  '>>': { i32: Op.i32_shr_s },
  '>>>': { i32: Op.i32_shr_u },
}

/** The names of the operations that do an operator's work on vectors. */
const IN_LANES: Record<string, string> = {
  '+': 'add',
  '-': 'sub',
  '*': 'mul',
  '/': 'div',
  '<': 'lt',
  '>': 'gt',
  '<=': 'le',
  '>=': 'ge',
  '==': 'eq',
  '===': 'eq',
  '!=': 'ne',
  '!==': 'ne',
  '&': 'and',
  '|': 'or',
  '^': 'xor',
  '<<': 'shl',
  '>>': 'shr',
  '>>>': 'shru',
}

/** `left operator right`: every way of writing one comes here. `resultOf` says what it gives. */
function operate(
  operator: string,
  left: number[],
  leftType: WasmValueType,
  right: number[],
  rightType: WasmValueType,
  ctx: CompileContext
): number[] {
  const ops = OPERATORS[operator]
  if (!ops) {
    ctx.errors.push(`Unsupported operator: ${operator}`)
    return []
  }
  const vector = [leftType, rightType].find(isVector)
  if (vector) {
    const use = `${lanesOf(vector)}_${IN_LANES[operator]}`
    ctx.errors.push(
      `\`${operator}\` works on one number, and this is ${say(vector)}` +
        (use in SIMD ? `: use ${use}` : '')
    )
    return []
  }
  const type =
    operator === '/'
      ? resultOf(operator, leftType, rightType)
      : wider(leftType, rightType)
  // The instruction for THESE types, or none. Substituting another type's emitted `i32.rem_s` on f64
  // values: an invalid module that took every kernel beside it down with it. WebAssembly has no float
  // remainder or bitwise instructions, and JavaScript's ToInt32 is not one instruction either.
  const opcode = ops[type]
  if (opcode === undefined) {
    ctx.errors.push(
      `\`${operator}\` needs integer (i32) operands in WASM, and these are ${type}: ${SAY_I32}`
    )
    return []
  }
  return [
    ...left,
    ...convert(leftType, type, ctx, operator),
    ...right,
    ...convert(rightType, type, ctx, operator),
    opcode,
  ]
}

/** Compile a unary expression */
function compileUnaryExpr(
  node: acorn.UnaryExpression,
  ctx: CompileContext
): number[] {
  if (isMinusZero(node)) return [Op.f64_const, ...encodeF64(-0)]
  // (`!` compiles its argument as a condition, below, and twice would double with each one inside another)
  const { code: arg, type } =
    node.operator === '~'
      ? operand('^', node.argument, ctx)
      : {
          code:
            node.operator === '!' ? [] : compileExpression(node.argument, ctx),
          type: inferExprType(node.argument, ctx),
        }
  if (isVector(type)) {
    const use = `${lanesOf(type)}_${node.operator === '~' ? 'not' : 'neg'}`
    ctx.errors.push(
      `\`${node.operator}\` works on one number, and this is ${say(type)}` +
        ('-~'.includes(node.operator) && use in SIMD ? `: use ${use}` : '')
    )
    return []
  }

  switch (node.operator) {
    case '-':
      if (type === 'i32') {
        // 0 - x
        return [Op.i32_const, 0, ...arg, Op.i32_sub]
      } else if (type === 'f32') {
        return [...arg, Op.f32_neg]
      } else {
        return [...arg, Op.f64_neg]
      }

    case '!':
      return [
        ...compileCondition(node.argument as acorn.Expression, ctx),
        Op.i32_eqz,
      ]

    case '~':
      // Bitwise not: x ^ -1
      if (type !== 'i32') {
        ctx.errors.push(
          needsWhole('~', [node.argument as acorn.Expression], ctx) ??
            `\`~\` needs integer (i32) operands in WASM, and this is ${type}: ${SAY_I32}`
        )
        return []
      }
      return [
        ...arg,
        Op.i32_const,
        ...encodeSLEB128(-1),
        Op.i32_xor,
        ...(isDouble(node.argument, ctx) ? [Op.f64_convert_i32_s] : []),
      ]

    default:
      ctx.errors.push(`Unsupported unary operator: ${node.operator}`)
      return arg
  }
}

/** Compile an assignment expression */
function compileAssignment(
  node: acorn.AssignmentExpression,
  ctx: CompileContext,
  used = true
): number[] {
  return puttingIn(nameOf(node.left), ctx, () =>
    assignmentCode(node, ctx, used)
  )
}

function assignmentCode(
  node: acorn.AssignmentExpression,
  ctx: CompileContext,
  used: boolean
): number[] {
  // Handle array element assignment: arr[i] = value
  if (node.left.type === 'MemberExpression') {
    return compileArrayStore(
      node.left as acorn.MemberExpression,
      node.right as acorn.Expression,
      node.operator,
      ctx,
      used && 'new'
    )
  }

  // Handle simple variable assignment
  if (node.left.type !== 'Identifier') {
    ctx.errors.push('Assignment target must be identifier or array element')
    return []
  }

  const name = (node.left as acorn.Identifier).name
  if (arrayParam(node.left, ctx)) {
    ctx.errors.push(
      `\`${name}\` is an array parameter, and can't be assigned to: it always names the array it was given`
    )
    return []
  }
  const local = getLocal(ctx, name)
  if (!local) {
    ctx.errors.push(notAVariable(ctx, name))
    return []
  }

  if (local.fixed) {
    ctx.errors.push(fixed(name))
    return []
  }

  // `h ^= k` is `h = h ^ k`
  const short = node.operator.slice(0, -1)
  if (WHOLE_ONLY.includes(short)) {
    const { start, end, left, right } = node
    const long = { type: 'BinaryExpression', operator: short }
    return compileAssignment(
      {
        ...node,
        operator: '=',
        right: { ...long, start, end, left, right } as acorn.BinaryExpression,
      },
      ctx,
      used
    )
  }

  const { type } = local
  const what = `\`${name}\``
  const { right } = node
  const plain = node.operator === '='
  const operator = plain ? '=' : arithmeticOf(node.operator, ctx)
  if (!operator) return []
  const whole =
    isWhole(right, ctx) &&
    (plain || (operator !== '/' && isWhole(node.left, ctx)))
  if (!whole) {
    if (local.declared)
      notWhole(
        ctx,
        local.declared,
        plain ? right : ({ ...node, type: 'BinaryExpression', operator } as any)
      )
    // One whose type isn't said is an f64 the next time round.
    if (type === 'i32' && local.said && !plain)
      ctx.errors.push(
        mayHaveFraction(what, `${name} ${operator} (${textOf(right, ctx)})`)
      )
  }
  const put = inferExprType(right, ctx)
  if (
    local.declared &&
    (plain
      ? put !== 'f32' && !fitsSingle(right, ctx)
      : resultOf(operator, type, put) === 'f64')
  )
    ctx.wide.add(local.declared)
  // `local.tee` also gives the value
  const set = [
    used ? Op.local_tee : Op.local_set,
    ...encodeULEB128(local.index),
  ]
  if (plain) {
    if (type === 'i32' && !whole && !local.said)
      return [...compileExpression(right, ctx), ...set]
    return [...compileAs(right, type, ctx, what), ...set]
  }
  const value = compileExpression(right, ctx)
  const valueType = inferExprType(right, ctx)
  const get = [Op.local_get, ...encodeULEB128(local.index)]
  return [
    ...operate(operator, get, type, value, valueType, ctx),
    ...convert(resultOf(operator, type, valueType), type, ctx, what),
    ...set,
  ]
}

/** `+` for `+=`, and so on. */
function arithmeticOf(
  assignment: string,
  ctx: CompileContext
): string | undefined {
  const operator = assignment.slice(0, -1)
  if (['+', '-', '*', '/', ...WHOLE_ONLY].includes(operator)) return operator
  ctx.errors.push(`Unsupported compound assignment: ${assignment}`)
  return undefined
}

/** Compile an update expression (++, --) */
function compileUpdate(
  node: acorn.UpdateExpression,
  ctx: CompileContext,
  used = true
): number[] {
  if (node.argument.type === 'MemberExpression') {
    const { start, end } = node
    const one = { type: 'Literal', value: 1, raw: '1', start, end }
    return compileArrayStore(
      node.argument,
      one as acorn.Literal,
      node.operator === '++' ? '+=' : '-=',
      ctx,
      used && (node.prefix ? 'new' : 'old')
    )
  }
  if (node.argument.type !== 'Identifier') {
    ctx.errors.push(
      `\`${node.operator}\` is for a variable or an element of an array`
    )
    return []
  }

  const name = (node.argument as acorn.Identifier).name
  if (arrayParam(node.argument, ctx)) {
    ctx.errors.push(
      `\`${name}\` is an array parameter, and can't be assigned to: it always names the array it was given`
    )
    return []
  }
  const local = getLocal(ctx, name)
  if (!local) {
    ctx.errors.push(notAVariable(ctx, name))
    return []
  }

  if (local.fixed) {
    ctx.errors.push(fixed(name))
    return []
  }

  const get = [Op.local_get, ...encodeULEB128(local.index)]
  const stepped = operate(
    node.operator === '++' ? '+' : '-',
    get,
    local.type,
    [Op.i32_const, 1],
    'i32',
    ctx
  )
  if (!used) return [...stepped, Op.local_set, ...encodeULEB128(local.index)]
  return node.prefix
    ? [...stepped, Op.local_tee, ...encodeULEB128(local.index)]
    : [...get, ...stepped, Op.local_set, ...encodeULEB128(local.index)] // the value it had
}

/** The index, if it is a whole number written out, or a constant that is one. */
function writtenIndex(
  node: acorn.Expression,
  ctx: CompileContext
): number | undefined {
  const value =
    node.type === 'Literal'
      ? node.value
      : node.type === 'Identifier'
      ? getConstant(ctx, node.name)?.value
      : undefined
  return typeof value === 'number' &&
    value >= 0 &&
    inferExprType(node, ctx) === 'i32'
    ? value
    : undefined
}

/** Which array and element `xs[i]` is, and the code for its address. */
function compileElement(
  node: acorn.MemberExpression,
  ctx: CompileContext
): { name: string; info: TypedArrayInfo; address: number[] } | undefined {
  if (node.object.type !== 'Identifier') {
    ctx.errors.push('Array access requires identifier')
    return
  }
  const name = (node.object as acorn.Identifier).name
  const info = TYPED_ARRAYS[arrayParam(node.object, ctx)?.arrayType ?? '']
  if (!info) {
    ctx.errors.push(`${name} is not a typed array parameter`)
    return
  }
  if (!node.computed) {
    const text = textOf(node, ctx)
    ctx.errors.push(
      text === `${name}.length`
        ? `\`${text}\` isn't known in a kernel: take it as a parameter, ` +
            `\`(${name}: ${
              arrayParam(node.object, ctx)!.arrayType
            }, n: i32)\`, and pass \`${text}\` in the call`
        : `\`${text}\`: a kernel can only read and write an array's elements, \`${name}[i]\``
    )
    return
  }
  ctx.needsMemory = true
  const index = node.property as acorn.Expression
  const array = [Op.local_get, ...encodeULEB128(getLocal(ctx, name)!.index)]
  const bytes = info.bytesPerElement
  const at = writtenIndex(index, ctx)
  if (at !== undefined && at * bytes >= 2 ** 31) {
    ctx.errors.push(
      `\`${textOf(node, ctx)}\` is further than a kernel's memory reaches`
    )
    return
  }
  if (at !== undefined)
    return {
      name,
      info,
      address: at
        ? [...array, Op.i32_const, ...encodeSLEB128(at * bytes), Op.i32_add]
        : array,
    }
  return {
    name,
    info,
    address: [
      ...array,
      ...compileAs(index, 'i32', ctx, `the index of \`${name}\``),
      ...(bytes > 1 ? [Op.i32_const, Math.log2(bytes), Op.i32_shl] : []),
      Op.i32_add,
    ],
  }
}

/** Compile array element access: arr[i] */
function compileArrayAccess(
  node: acorn.MemberExpression,
  ctx: CompileContext
): number[] {
  const element = compileElement(node, ctx)
  // align=0, offset=0
  return element ? [...element.address, element.info.loadOp, 0, 0] : []
}

/**
 * Compile array element store: arr[i] = value, arr[i] += value. The place is worked out before the
 * value, as in JavaScript, and what it gives is the value before it was made to fit the array, or for `xs[i]++`
 * the one that was there, or nothing.
 */
function compileArrayStore(
  target: acorn.MemberExpression,
  value: acorn.Expression,
  assignment: string,
  ctx: CompileContext,
  gives: 'new' | 'old' | false
): number[] {
  const element = compileElement(target, ctx)
  if (!element) return []
  const { name, info, address } = element
  ctx.writes.add(name)

  let { code, type } = operand(assignment.slice(0, -1), value, ctx)
  const start = [...address]
  let had: number[] | undefined
  if (assignment !== '=') {
    const operator = arithmeticOf(assignment, ctx)
    if (!operator) return []
    const at = ownLocal(ctx, 'i32')
    start.push(Op.local_tee, ...at)
    const old = [Op.local_get, ...at, info.loadOp, 0, 0]
    if (gives === 'old') {
      had = ownLocal(ctx, info.elementType)
      old.push(Op.local_tee, ...had)
    }
    const wide =
      WHOLE_ONLY.includes(operator) &&
      typeOf(operator, target, value, ctx) === 'f64'
    const [kept, again] = wide ? keepSign(operator, old, ctx) : [old, []]
    code = operate(operator, kept, info.elementType, code, type, ctx)
    if (wide) code.push(...asDouble(operator, again))
    type = typeOf(operator, target, value, ctx)
  }
  const stored = gives === 'new' ? ownLocal(ctx, type) : undefined
  const given = had ?? stored
  return [
    ...start,
    ...code,
    ...(stored ? [Op.local_tee, ...stored] : []),
    ...convert(type, info.elementType, ctx, `\`${name}\``),
    info.storeOp,
    0,
    0,
    ...(given ? [Op.local_get, ...given] : []),
  ]
}

/** Compile a function call */
function compileCall(
  node: acorn.CallExpression,
  ctx: CompileContext
): number[] {
  const called = node.callee.type === 'Identifier' ? node.callee.name : ''
  const fn = ctx.moduleFunctions.get(called)
  if (!NOT_USED.has(node) && givesNothing(node, ctx))
    ctx.errors.push(`\`${called}\` gives nothing, so its value can't be used`)

  // Handle Math.xxx calls
  if (node.callee.type === 'MemberExpression') {
    const callee = node.callee as acorn.MemberExpression
    if (
      callee.object.type === 'Identifier' &&
      (callee.object as acorn.Identifier).name === 'Math' &&
      !callee.computed &&
      callee.property.type === 'Identifier'
    ) {
      const method = (callee.property as acorn.Identifier).name
      return compileMathCall(method, node.arguments as acorn.Expression[], ctx)
    }
  }

  // Handle SIMD intrinsics: f32x4_xxx(...), v128_load(...)
  if (node.callee.type === 'Identifier') {
    const calleeName = (node.callee as acorn.Identifier).name
    if (OPERATION.test(calleeName)) {
      return compileSIMDCall(
        calleeName,
        node.arguments as acorn.Expression[],
        ctx
      )
    }

    // Wasm-to-wasm call: the callee is another `wasm function` in the same
    // composed module. This is the cross-function `call <index>` path —
    // the consumer's wasm body calls a library kernel directly, with no
    // JS↔wasm boundary crossing.
    if (fn) {
      return compileWasmFunctionCall(
        fn,
        calleeName,
        node.arguments as acorn.Expression[],
        ctx
      )
    }
  }

  // Name the callee (#4121): "Unsupported function call: Identifier" named the node type.
  // A name that is not a WASM intrinsic or another `wasm function` in this module (imported
  // ones only through composition) cannot be called from WASM.
  const calleeText =
    node.callee.type === 'Identifier'
      ? (node.callee as acorn.Identifier).name
      : node.callee.type === 'MemberExpression' &&
        (node.callee as any).object?.type === 'Identifier' &&
        (node.callee as any).property?.type === 'Identifier'
      ? `${(node.callee as any).object.name}.${
          (node.callee as any).property.name
        }`
      : node.callee.type
  ctx.errors.push(
    node.callee.type === 'Identifier'
      ? `there is no kernel \`${calleeText}\` here, and nothing else can be called: a kernel can call the ` +
          'others of its file, those it imports, `Math` and the `f32x4_*`, `f64x2_*` and `i32x4_*` operations'
      : `Unsupported function call: ${calleeText}`
  )
  return [Op.f64_const, ...encodeF64(0)]
}

/**
 * Emit a `call <index>` to another wasm function in the same module.
 * Each argument is compiled and, if its inferred type doesn't match the
 * called function's parameter type, an explicit conversion instruction is
 * inserted (truncate for f→i, promote/demote for f32↔f64, etc.).
 * Void-returning calls push a dummy `i32.const 0` so an enclosing
 * ExpressionStatement's automatic drop has something to discard.
 */
function compileWasmFunctionCall(
  fn: ModuleFunctionSig,
  name: string,
  args: acorn.Expression[],
  ctx: CompileContext
): number[] {
  if (args.length !== fn.params.length) {
    ctx.errors.push(
      `wasm function ${name} expects ${fn.params.length} arguments, got ${args.length}`
    )
    return [Op.f64_const, ...encodeF64(0)]
  }

  const code: number[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    const wanted = fn.params[i]
    if (wanted.isArray) {
      const given = arrayParam(arg, ctx)
      if (given?.arrayType !== wanted.arrayType) {
        ctx.errors.push(
          `\`${name}\` takes ${aOr(wanted.arrayType!)} for \`${wanted.name}\`` +
            (given ? `, got \`${given.name}\`, ${aOr(given.arrayType!)}` : '')
        )
        return [Op.f64_const, ...encodeF64(0)]
      }
      code.push(
        Op.local_get,
        ...encodeULEB128(getLocal(ctx, given!.name)!.index)
      )
      ctx.handsOn.push({ name: given!.name, to: fn.index, param: i })
      continue
    }
    code.push(
      ...compileAs(arg, wanted.type, ctx, `\`${wanted.name}\` of \`${name}\``)
    )
  }

  code.push(Op.call, ...encodeULEB128(fn.index))

  // Void calls don't leave a value on the stack — push a dummy i32 0 so
  // ExpressionStatement's drop has something to remove. Same pattern used
  // by f32x4_store (line ~1632) for stores that have no return value.
  if (!fn.returns) {
    code.push(Op.i32_const, 0)
  }

  return code
}

/**
 * Return the wasm opcode that converts `from` to `to`, or:
 *   - `null` when no conversion is needed (types match — but caller should
 *     have already checked this; included for safety)
 *   - `undefined` when no conversion is available (a vector is never made into anything else)
 */
function convertOp(
  from: WasmValueType,
  to: WasmValueType
): number | null | undefined {
  if (from === to) return null
  if (isVector(from) || isVector(to)) return undefined
  // i64 conversions aren't in the current opcode table — skip for now
  if (from === 'i64' || to === 'i64') return undefined
  switch (`${from}->${to}`) {
    case 'f64->i32':
      return Op.i32_trunc_f64_s
    case 'f32->i32':
      return Op.i32_trunc_f32_s
    case 'i32->f64':
      return Op.f64_convert_i32_s
    case 'i32->f32':
      return Op.f32_convert_i32_s
    case 'f32->f64':
      return Op.f64_promote_f32
    case 'f64->f32':
      return Op.f32_demote_f64
    default:
      return undefined
  }
}

/** What an operation on vectors takes and gives. */
interface Simd {
  /** Nothing when the bits only get another type. */
  op?: number
  takes: ('address' | 'offset' | 'lane' | 'number' | 'count' | VectorType)[]
  gives: WasmValueType
}

const SIMD: Record<string, Simd> = Object.create(null)
for (const [lanes, one, mask] of [
  ['f32x4', 'f32', 'mask32x4'],
  ['f64x2', 'f64', 'mask64x2'],
  ['i32x4', 'i32', 'mask32x4'],
] as const) {
  const add = (
    names: string,
    takes: Simd['takes'],
    gives: WasmValueType,
    op?: number
  ) => {
    for (const name of names.split(' '))
      SIMD[`${lanes}_${name}`] = {
        op: op ?? SimdOp[`${lanes}_${name}` as keyof typeof SimdOp],
        takes,
        gives,
      }
  }
  add('splat', ['number'], lanes)
  add('load', ['address', 'offset'], lanes, SimdOp.v128_load)
  add('store', ['address', 'offset', lanes], 'i32', SimdOp.v128_store)
  add('extract_lane', [lanes, 'lane'], one)
  add('replace_lane', [lanes, 'lane', 'number'], lanes)
  add('abs neg', [lanes], lanes)
  add('add sub mul min max', [lanes, lanes], lanes)
  if (lanes === 'i32x4') {
    for (const name of ['and', 'or', 'xor'] as const)
      add(name, [lanes, lanes], lanes, SimdOp[`v128_${name}`])
    add('not', [lanes], lanes, SimdOp.v128_not)
    add('shl shr shru', [lanes, 'count'], lanes)
  } else {
    add('sqrt ceil floor trunc', [lanes], lanes)
    add('div', [lanes, lanes], lanes)
  }
  add('eq ne lt le gt ge', [lanes, lanes], mask)
  // (mask, a, b): a where the mask is true. v128.bitselect wants the mask last.
  add('select', [mask, lanes, lanes], lanes, SimdOp.v128_bitselect)
  add('any_true', [mask], 'i32', SimdOp.v128_any_true)
  add(
    'bitmask',
    [mask],
    'i32',
    lanes === 'i32x4' ? SimdOp.f32x4_bitmask : undefined
  )
}
// From one kind to another, by value (named as in WebAssembly) and by their bits.
for (const [to, name, from] of [
  ['i32x4', 'trunc_sat', 'f32x4'],
  ['f32x4', 'convert', 'i32x4'],
  ['i32x4', 'reinterpret', 'f32x4'],
  ['f32x4', 'reinterpret', 'i32x4'],
  ['i32x4', 'reinterpret', 'f64x2'],
  ['f64x2', 'reinterpret', 'i32x4'],
] as const) {
  const full = `${to}_${name}_${from}`
  SIMD[full] = {
    op: SimdOp[full as keyof typeof SimdOp],
    takes: [from],
    gives: to,
  }
}

/** Their names. src/kernel.ts declares each for the editor and `tsc`. */
export const OPERATIONS = Object.keys(SIMD)

/** Compiles an operation on vectors, checking what it is given: WebAssembly wouldn't. */
function compileSIMDCall(
  name: string,
  args: acorn.Expression[],
  ctx: CompileContext
): number[] {
  const simd = SIMD[name]
  if (!simd) {
    ctx.errors.push(`Unknown SIMD intrinsic: ${name}`)
    return []
  }
  if (args.length !== simd.takes.length) {
    ctx.errors.push(
      `${name} takes ${simd.takes.length} arguments, got ${args.length}`
    )
    return []
  }
  const lanes = name.slice(0, 5)
  const one = lanes.slice(0, 3) as 'f32' | 'f64' | 'i32'
  const last = lanes.endsWith('x4') ? 3 : 1
  let lane: number[] = []
  const given = simd.takes.map((takes, i) => {
    const arg = args[i]
    switch (takes) {
      case 'address':
        ctx.needsMemory = true
        return compileVectorPointer(name, arg, ctx)
      case 'offset':
        return [
          ...compileAs(arg, 'i32', ctx, `the offset of ${name}`),
          Op.i32_add,
        ]
      case 'number':
        return compileAs(arg, one, ctx, `a lane of ${lanes}`)
      case 'count':
        return compileAs(arg, 'i32', ctx, `how far ${name} shifts`)
      case 'lane': {
        const at =
          arg.type === 'Literal'
            ? arg.value
            : arg.type === 'Identifier'
            ? getConstant(ctx, arg.name)?.value
            : undefined
        if (
          !Number.isInteger(at) ||
          (at as number) < 0 ||
          (at as number) > last
        )
          ctx.errors.push(
            `${name}: the lane is a number written out, or a constant, from 0 to ${last}`
          )
        else lane = [at as number]
        return []
      }
      default: {
        const type = inferExprType(arg, ctx)
        if (type !== takes)
          ctx.errors.push(
            `${name} takes ${say(takes)}, and this is ${say(type)}`
          )
        return compileExpression(arg, ctx)
      }
    }
  })
  if (name.endsWith('_select')) {
    // WebAssembly wants the mask last, and JavaScript works it out first.
    const mask = given.shift()!
    if (args.slice(1).some((arg) => changes(arg))) {
      const kept = ownLocal(ctx, simd.takes[0] as WasmValueType)
      given.unshift([...mask, Op.local_set, ...kept])
      given.push([Op.local_get, ...kept])
    } else given.push(mask)
  }
  if (name.endsWith('_store')) {
    ctx.writes.add((args[0] as acorn.Identifier).name)
    // It gives nothing, so leave a 0 for the statement it is in to drop.
    return [
      ...given.flat(),
      ...encodeSIMDMemarg(simd.op!, 2, 0),
      Op.i32_const,
      0,
    ]
  }
  // align 2 (four bytes) is all a Float32Array promises
  if (name.endsWith('_load'))
    return [...given.flat(), ...encodeSIMDMemarg(simd.op!, 2, 0)]
  if (simd.op === undefined) return given.flat()
  return [...given.flat(), ...encodeSIMD(simd.op), ...lane]
}

/** Whether working it out can change a variable or an array. */
function changes(node: any): boolean {
  if (Array.isArray(node)) return node.some(changes)
  if (!node || typeof node.type !== 'string') return false
  return (
    node.type === 'AssignmentExpression' ||
    node.type === 'UpdateExpression' ||
    (node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      !(node.callee.name in SIMD)) ||
    Object.values(node).some(changes)
  )
}

/** Compile Math.xxx calls */
function compileMathCall(
  method: string,
  args: acorn.Expression[],
  ctx: CompileContext
): number[] {
  const one: Record<string, number> = {
    // @ts-expect-error: not a key, but no prototype: `constructor` isn't in here
    __proto__: null,
    abs: Op.f64_abs,
    ceil: Op.f64_ceil,
    floor: Op.f64_floor,
    trunc: Op.f64_trunc,
    sqrt: Op.f64_sqrt,
  }
  const any: Record<string, number> = {
    // @ts-expect-error: not a key, but no prototype: `constructor` isn't in here
    __proto__: null,
    min: Op.f64_min,
    max: Op.f64_max,
  }
  const number = (arg: acorn.Expression) =>
    compileAs(arg, 'f64', ctx, `Math.${method}`)
  if (method in one) {
    if (args.length === 1) return [...number(args[0]), one[method]]
    ctx.errors.push(`Math.${method} takes 1 argument, got ${args.length}`)
    return []
  }
  if (method in any) {
    if (args.length > 0)
      return args.flatMap((arg, i) =>
        i === 0 ? number(arg) : [...number(arg), any[method]]
      )
    ctx.errors.push(`Math.${method} takes at least one argument`)
    return []
  }

  // As `~`: the 32 bits of a whole number, and of an f64 it gives an f64, so what comes after doesn't wrap.
  if (method === 'clz32') {
    if (args.length !== 1) {
      ctx.errors.push(`Math.clz32 takes 1 argument, got ${args.length}`)
      return []
    }
    const { type, code } = operand('|', args[0], ctx)
    if (type === 'i32')
      return [
        ...code,
        Op.i32_clz,
        ...(isDouble(args[0], ctx) ? [Op.f64_convert_i32_s] : []),
      ]
    ctx.errors.push(
      needsWhole('Math.clz32', args, ctx) ??
        `\`Math.clz32\` needs an integer (i32) in WASM, and this is ${say(
          type
        )}: ${SAY_I32}`
    )
    return []
  }

  // Functions that need imports (sin, cos, etc.)
  const needsImport = [
    'sin',
    'cos',
    'tan',
    'asin',
    'acos',
    'atan',
    'atan2',
    'exp',
    'log',
    'pow',
  ]
  if (needsImport.includes(method)) {
    ctx.needsMathImports.add(method)
    // Will be handled by import section
    // For now, error
    ctx.errors.push(`Math.${method} requires JS import (not yet implemented)`)
    return [Op.f64_const, ...encodeF64(0)]
  }

  ctx.errors.push(`Unknown Math method: ${method}`)
  return [Op.f64_const, ...encodeF64(0)]
}

// ============================================================================
// Module Building
// ============================================================================

/** Parse type annotation from capture string like "arr: Float32Array" */
export const NUMBER_TYPES: Record<string, WasmValueType> = {
  // @ts-expect-error: not a key, but no prototype: `constructor` isn't in here
  __proto__: null,
  i32: 'i32',
  f32: 'f32',
  f64: 'f64',
  number: 'f64',
  int: 'i32',
}

/** And the vectors, which only a kernel's own code has: JavaScript has none. */
const typeOfName = (name: string): WasmValueType | undefined =>
  NUMBER_TYPES[name] ??
  (Object.hasOwn(VECTORS, name) ? (name as VectorType) : undefined)
const ONLY_INSIDE =
  'which JavaScript has no value for: only a function without `export` can take or return one'

/** The vector a kernel with these types takes or gives, which JavaScript has no value for; or nothing. */
export const vectorIn = (params: string[], returnType?: string) =>
  [...params.map((p) => p.split(':')[1]?.trim()), returnType].find(
    (type) => type !== undefined && Object.hasOwn(VECTORS, type)
  )

/** What starts like this is called as an operation, whatever else has its name. */
const OPERATION = /^(f32x4|f64x2|i32x4|v128)_/

/** Why a kernel can't be called `name`, if it can't. */
export const takenForOperation = (name: string): string | undefined =>
  OPERATION.test(name)
    ? `\`${name}\` would be taken for an operation: a kernel's name can't start with \`f32x4_\`, \`f64x2_\`, \`i32x4_\` or \`v128_\``
    : undefined

/** The typed arrays a kernel may take. */
export const ARRAY_TYPES = [
  'Float32Array',
  'Float64Array',
  'Int8Array',
  'Uint8Array',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
] as const

/**
 * Why a parameter's type is refused, or nothing. An unknown name used to mean `f64`, so `n: I32`
 * compiled and `half(5)` was 2.5 (board #6015).
 */
function whyNotAType(param: string, internal?: boolean): string | undefined {
  const [name, type] = param.split(':').map((s) => s.trim())
  if (
    type === undefined ||
    type in NUMBER_TYPES ||
    (ARRAY_TYPES as readonly string[]).includes(type)
  )
    return
  const say = (why: string) => `parameter \`${name}\` is \`${type}\`, ${why}`
  if (Object.hasOwn(VECTORS, type))
    return internal ? undefined : say(ONLY_INSIDE)
  if (type === 'i64')
    return say(
      'which is not supported yet: a JavaScript number cannot be passed as one. Use i32 for a ' +
        '32-bit integer or f64 for a number'
    )
  if (type === 'Uint32Array')
    return say(
      'which is not supported yet: numbers from 2^31 up would read as negative. Use Int32Array'
    )
  if (type === 'Uint8ClampedArray')
    return say(
      'which is not supported yet: a number over 255 would wrap round, not clamp. Use Uint8Array'
    )
  return say(
    `which is not a type a kernel can take. The types are i32, f32, f64 (or number), ` +
      ARRAY_TYPES.join(', ')
  )
}

function parseTypeAnnotation(param: string): TypedParam {
  const parts = param.split(':').map((s) => s.trim())
  const name = parts[0]

  if (parts.length === 1) {
    // No annotation - default to f64
    return { name, type: 'f64' }
  }

  const typeStr = parts[1]

  // Check for typed arrays
  if (TYPED_ARRAYS[typeStr]) {
    return { name, type: 'i32', isArray: true, arrayType: typeStr }
  }

  return { name, type: typeOfName(typeStr) ?? 'f64' }
}

/**
 * Per-function intermediate: everything needed to embed one function inside
 * a (single- or multi-function) WASM module.
 */
interface CompiledFunction {
  params: TypedParam[]
  bodyCode: number[]
  localTypes: WasmValueType[]
  needsMemory: boolean
  returns?: ReturnType
  writes: Set<string>
  handsOn: HandedOn[]
}

/** Encode a single function signature as a Type-section entry body */
function encodeFuncType(params: TypedParam[], returns?: ReturnType): number[] {
  const paramWasmTypes = params.map((p) => Type[p.type])
  const returnSpec = returns ? [0x01, Type[returns]] : [0x00] // one result, or none
  return [
    0x60, // func type
    ...encodeULEB128(params.length),
    ...paramWasmTypes,
    ...returnSpec,
  ]
}

/** Encode the locals + body bytes for one function as a Code-section entry */
function encodeFuncBody(
  bodyCode: number[],
  localTypes: WasmValueType[]
): number[] {
  // Encode locals: group by type
  const localGroups: number[][] = []
  if (localTypes.length > 0) {
    let currentType = localTypes[0]
    let count = 1
    for (let i = 1; i < localTypes.length; i++) {
      if (localTypes[i] === currentType) {
        count++
      } else {
        localGroups.push([...encodeULEB128(count), Type[currentType]])
        currentType = localTypes[i]
        count = 1
      }
    }
    localGroups.push([...encodeULEB128(count), Type[currentType]])
  }

  const localsEncoded = [
    ...encodeULEB128(localGroups.length),
    ...localGroups.flat(),
  ]

  const funcBody = [...localsEncoded, ...bodyCode, Op.end]

  // The Code-section entry is a length-prefixed sequence of (locals + body)
  return [...encodeULEB128(funcBody.length), ...funcBody]
}

/** Encode the memory-import section (used when any function needs memory) */
function encodeMemoryImport(): number[] {
  return encodeSection(Section.import, [
    0x01, // one import
    ...encodeString('env'),
    ...encodeString('memory'),
    0x02, // memory
    0x00, // flags: no max
    0x01, // initial: 1 page (64KB)
  ])
}

/** Build a complete WASM module containing N functions. */
function buildMultiFunctionModule(
  functions: Omit<CompiledFunction, 'writes' | 'handsOn'>[],
  exportNames: string[]
): number[] {
  if (functions.length !== exportNames.length) {
    throw new Error('functions and exportNames length mismatch')
  }

  // Magic number and version
  const header = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]

  // Type section: one entry per function (no dedup; modules are tiny)
  const typeEntries = functions.map((f) => encodeFuncType(f.params, f.returns))
  const typeSection = encodeSection(Section.type, [
    ...encodeULEB128(typeEntries.length),
    ...typeEntries.flat(),
  ])

  // Import section: shared memory if any function needs it
  const anyNeedsMemory = functions.some((f) => f.needsMemory)
  const importSection = anyNeedsMemory ? encodeMemoryImport() : []

  // Function section: each function references its own type by index
  const funcSection = encodeSection(Section.function, [
    ...encodeULEB128(functions.length),
    ...functions.map((_, i) => encodeULEB128(i)).flat(),
  ])

  // Export section: each function exported under its given name
  const exportSection = encodeSection(Section.export, [
    ...encodeULEB128(functions.length),
    ...exportNames
      .map((name, i) => [
        ...encodeString(name),
        0x00, // export kind: function
        ...encodeULEB128(i), // function index
      ])
      .flat(),
  ])

  // Code section: one body per function
  const codeBodies = functions.map((f) =>
    encodeFuncBody(f.bodyCode, f.localTypes)
  )
  const codeSection = encodeSection(Section.code, [
    ...encodeULEB128(codeBodies.length),
    ...codeBodies.flat(),
  ])

  // Assemble module
  const sections = [...header, ...typeSection]
  if (importSection.length > 0) append(sections, importSection)
  for (const section of [funcSection, exportSection, codeSection])
    append(sections, section)
  return sections
}

/**
 * Build a single-function module. Kept for the per-kernel path (legacy
 * `compileKernel`, `createWasmFunction`). Always exports `compute`.
 */
function buildModule(
  params: TypedParam[],
  bodyCode: number[],
  localTypes: WasmValueType[],
  needsMemory: boolean,
  returns?: ReturnType
): number[] {
  return buildMultiFunctionModule(
    [{ params, bodyCode, localTypes, needsMemory, returns }],
    ['compute']
  )
}

// ============================================================================
// Public API
// ============================================================================

/** Compile result */
export interface WasmCompileResult {
  /** The compiled WebAssembly module bytes */
  bytes: Uint8Array
  /** Any warnings during compilation */
  warnings: string[]
  /** Whether compilation succeeded */
  success: boolean
  /** Error message if compilation failed */
  error?: string
  /** Whether the module needs imported memory */
  needsMemory?: boolean
  /** WAT text representation (for debugging) */
  wat?: string
}

/**
 * Per-kernel compile result: the intermediate before module wrapping.
 * Used to compose multiple kernels into a single multi-function module.
 */
interface OneResult {
  success: boolean
  /** Compiled function pieces (when success === true) */
  fn?: CompiledFunction
  /** WAT disassembly (when success === true) */
  wat?: string
  /** Warnings (always present) */
  warnings: string[]
  /** Error message (when success === false) */
  error?: string
  /** The same, one by one. */
  problems?: Problem[]
}

/**
 * The first statement that computes a value and throws it away. A kernel returns only with
 * `return`, as JavaScript does, so a last line that is a bare `a + b` is a mistake: it compiled to a
 * function with no result.
 */
function discardedValue(body: string): string | null {
  const prefix = 'function kernel() {'
  let program: any
  try {
    program = acorn.parse(`${prefix}${body}\n}`, { ecmaVersion: 2022 })
  } catch {
    return null // not plain JS (the compiler reports its own errors)
  }
  const hasEffect = (node: any): boolean => {
    if (!node || typeof node !== 'object') return false
    if (Array.isArray(node)) return node.some(hasEffect)
    // Calls to the PURE intrinsics only compute: `f32x4_*` and `f64x2_*` (except the stores,
    // which write memory) and `Math.*`. Counting them as effects let the dot-product shape —
    // `f32x4_extract_lane(acc, 0) + …` as the last statement — through.
    if (node.type === 'CallExpression') {
      const c = node.callee
      const pure =
        (c?.type === 'Identifier' &&
          c.name in SIMD &&
          !c.name.endsWith('_store')) ||
        (c?.type === 'MemberExpression' &&
          c.object?.type === 'Identifier' &&
          c.object.name === 'Math')
      if (!pure) return true
      return hasEffect(node.arguments)
    }
    if (
      node.type === 'NewExpression' ||
      node.type === 'AssignmentExpression' ||
      node.type === 'UpdateExpression' ||
      node.type === 'AwaitExpression' ||
      (node.type === 'UnaryExpression' && node.operator === 'delete')
    )
      return true
    return Object.keys(node).some(
      (k) => k !== 'loc' && typeof node[k] === 'object' && hasEffect(node[k])
    )
  }
  const visit = (stmt: any): any => {
    if (!stmt) return null
    if (stmt.type === 'ExpressionStatement')
      return hasEffect(stmt.expression) ? null : stmt.expression
    for (const child of [
      ...(stmt.type === 'BlockStatement' ? stmt.body : []),
      stmt.body?.type ? stmt.body : null,
      stmt.consequent,
      stmt.alternate,
    ]) {
      const hit = child && visit(child)
      if (hit) return hit
    }
    return null
  }
  const hit = visit(program.body[0].body)
  return hit
    ? body.slice(hit.start - prefix.length, hit.end - prefix.length)
    : null
}

/**
 * Compile a kernel to its function-level intermediate (params, bytecode,
 * locals, etc.) WITHOUT wrapping in a module. Used by both the single-kernel
 * path (`compileKernel`) and the multi-kernel path (`compileKernels`).
 *
 * @param moduleFunctions Map of other wasm functions in the same composed
 *   module. When the body calls one of these by name, the compiler emits a
 *   `call <index>` instruction instead of treating it as an unknown
 *   identifier. Empty by default (single-kernel compilation has nothing to
 *   call into).
 */
function compileToFunction(
  given: Kernel,
  moduleFunctions: Map<string, ModuleFunctionSig> = new Map()
): OneResult {
  const kernel = { ...given, returnType: returnTypeOf(given) }
  const lineAt = (text: string, at: number) =>
    (given.line ?? 1) + text.slice(0, at).split('\n').length - 1
  try {
    const refused =
      ((kernel.name && takenForOperation(kernel.name)) ||
        kernel.params
          .map((p) => whyNotAType(p, kernel.internal))
          .find(Boolean)) ??
      (kernel.returnType === undefined ||
      ['i32', 'f32', 'f64'].includes(kernel.returnType) ||
      (kernel.internal && Object.hasOwn(VECTORS, kernel.returnType))
        ? undefined
        : Object.hasOwn(VECTORS, kernel.returnType)
        ? `it returns \`${kernel.returnType}\`, ${ONLY_INSIDE}`
        : `it returns \`${kernel.returnType}\`, and a kernel returns i32, f32, f64 (or number), or nothing`)
    if (refused) return { success: false, warnings: [], error: refused }
    const params = kernel.params.map(parseTypeAnnotation)

    const { body: plain, said, wrong } = withoutTypes(kernel.body)
    if (wrong)
      return {
        success: false,
        warnings: [],
        error: wrong.message,
        problems: [
          { message: wrong.message, line: lineAt(kernel.body, wrong.at) },
        ],
      }

    // Parse the body as JavaScript
    let ast: acorn.Program
    const head = `function __wasm__(${params.map((p) => p.name).join(', ')}) { `
    const source = `${head}${plain}\n}`
    try {
      // In a function, to allow return statements
      ast = acorn.parse(source, { ecmaVersion: 2022 }) as acorn.Program
    } catch (e: any) {
      return {
        success: false,
        warnings: [],
        error: `Parse error: ${e.message}`,
        // acorn's own place is in the text made here
        problems: [
          {
            message: `Parse error: ${e.message.replace(/ \(\d+:\d+\)$/, '')}`,
            line: lineAt(source, e.pos),
          },
        ],
      }
    }

    const thrownAway = discardedValue(plain)
    if (thrownAway)
      return {
        success: false,
        warnings: [],
        error:
          `\`${thrownAway}\` computes a value and throws it away. A kernel returns only with ` +
          `\`return\`, as JavaScript does: write \`return ${thrownAway}\`.`,
      }

    // Get the function body
    if (ast.body.length > 1)
      return {
        success: false,
        warnings: [],
        error: 'its body closes its function: it has a `}` too many',
      }
    const funcDecl = ast.body[0] as acorn.FunctionDeclaration
    const body = funcDecl.body.body

    // Whether a variable gets a fraction may only show further down, and it changes what the variable is
    // and so what others are. So compile until nothing new shows: only the last time counts, and there
    // are at most as many as there are variables.
    const returns = kernel.returnType as ReturnType | undefined
    const fractional: CompileContext['fractional'] = new Map()
    const wide = new Set<acorn.VariableDeclarator>()
    const all = {
      fractional,
      wide,
      said: new Map([...said].map(([at, type]) => [at + head.length, type])),
      source,
      constants: new Map(Object.entries(kernel.constants ?? {})),
      madeOf: whatMakes(body),
    }
    let ctx: CompileContext
    let code: number[]
    let known: number
    do {
      known = fractional.size + wide.size
      ctx = createContext(params, returns, moduleFunctions, all)
      ctx.coming = new Set(declaredIn(body as acorn.Statement[]))
      code = []
      append(code, compileStatements(body, ctx))
    } while (fractional.size + wide.size > known)

    if (returns) {
      if (
        ctx.errors.length === 0 &&
        body.every((b) => goesOn(b as acorn.Statement))
      )
        ctx.errors.push(
          `it says it returns ${returns}, and can end without returning anything`
        )
      // Every way through has returned by here, and WebAssembly has to be told.
      code.push(Op.unreachable)
    }

    if (ctx.errors.length > 0) {
      return {
        success: false,
        warnings: ctx.warnings,
        error: [...new Set(ctx.errors)].join('; '),
        problems: ctx.errors.map((message, i) => {
          const at = ctx.places[i]
          return at === undefined
            ? { message }
            : { message, line: lineAt(source, at) }
        }),
      }
    }

    return {
      success: true,
      fn: {
        params,
        bodyCode: code,
        localTypes: ctx.localTypes,
        needsMemory: ctx.needsMemory,
        returns,
        writes: ctx.writes,
        handsOn: ctx.handsOn,
      },
      wat: disassemble(code, params, ctx.localTypes, returns),
      warnings: ctx.warnings,
    }
  } catch (e: any) {
    return {
      success: false,
      warnings: [],
      error: e.message,
    }
  }
}

/**
 * A body with the types of its variables blanked out, `let n: i32 = 0`, so that it is JavaScript and
 * everything stays where it was; and those types, by where the variable's name starts.
 */
function withoutTypes(body: string): {
  body: string
  said: Map<number, WasmValueType>
  wrong?: { message: string; at: number }
} {
  const said = new Map<number, WasmValueType>()
  let tokens: acorn.Token[]
  try {
    tokens = [...acorn.tokenizer(body, { ecmaVersion: 2022 })]
  } catch {
    return { body, said } // the parser says what is wrong with it
  }
  const text = (i: number) =>
    tokens[i] && body.slice(tokens[i].start, tokens[i].end)
  let plain = body
  for (let i = 1; i + 2 < tokens.length; i++) {
    const first = ['let', 'const', 'var'].includes(text(i - 1))
    // `a, b: i32 = 1` can only be a second variable
    if (!first && !(text(i - 1) === ',' && text(i + 3) === '=')) continue
    if (tokens[i].type.label !== 'name' || text(i + 1) !== ':') continue
    const type = typeOfName(text(i + 2))
    if (!type)
      return {
        body,
        said,
        wrong: {
          message: `\`${text(i)}\` is a \`${text(
            i + 2
          )}\`, and a variable is an i32, f32 or f64 (or number)`,
          at: tokens[i].start,
        },
      }
    said.set(tokens[i].start, type)
    const [from, to] = [tokens[i + 1].start, tokens[i + 2].end]
    plain = plain.slice(0, from) + ' '.repeat(to - from) + plain.slice(to)
  }
  return { body: plain, said }
}

/** `number` is an f64. */
const returnTypeOf = ({ returnType }: Kernel) =>
  returnType === 'number' ? 'f64' : returnType

/**
 * Compile a single kernel to a complete WebAssembly module.
 * The module exports a single function named `compute`. It returns an f64 if its body returns anything
 * and it doesn't say what.
 */
export function compileKernel(kernel: Kernel): WasmCompileResult {
  const r = compileToFunction({
    returnType: /\breturn\b/.test(kernel.body) ? 'f64' : undefined,
    ...kernel,
  })
  if (!r.success || !r.fn) {
    return {
      bytes: new Uint8Array(),
      warnings: r.warnings,
      success: false,
      error: r.error,
    }
  }
  const moduleBytes = buildModule(
    r.fn.params,
    r.fn.bodyCode,
    r.fn.localTypes,
    r.fn.needsMemory,
    r.fn.returns
  )
  return {
    bytes: new Uint8Array(moduleBytes),
    warnings: r.warnings,
    success: true,
    needsMemory: r.fn.needsMemory,
    wat: r.wat,
  }
}

// ============================================================================
// Multi-kernel module composition (one module, N exports)
// ============================================================================

/** Per-export metadata produced by compileKernels */
export interface KernelExport {
  /** The kernel's id */
  id: string
  /** Export name in the composed module (e.g. 'compute_0') */
  exportName: string
  /** The kernel's name */
  name?: string
  /** Capture annotations (preserved for runtime wrapper) */
  params: string[]
  /** Whether this function reads/writes memory */
  needsMemory: boolean
  /**
   * The array parameters it may write, by itself or through a kernel it calls. Any other is only
   * read, for certain: the compiler lets an array be used in no way it doesn't follow.
   */
  writes: string[]
  /** WAT disassembly */
  wat: string
  /**
   * This kernel FAILED to compile and is only present as a stub, to keep the
   * module's function indices stable for other kernels' `call <i>` instructions.
   * Nothing may call it from JavaScript: it returns 0 for a body that was never
   * compiled. Whoever writes the exports leaves these out.
   */
  failed?: boolean
}

/** Result of composing multiple kernels into one module */
export interface ModuleResult {
  /** The composed module bytes, or empty if all kernels failed */
  bytes: Uint8Array
  /** Per-kernel compile status (preserves input order) */
  results: {
    id: string
    success: boolean
    error?: string
    /** What `error` says, one by one, with the lines. */
    problems?: Problem[]
    /** Index into `exports` (only when success === true) */
    exportIndex?: number
  }[]
  /** Successfully-compiled exports (in module-index order) */
  exports: KernelExport[]
  /** True if any included function needs memory */
  needsMemory: boolean
  /** Aggregated warnings from all kernels */
  warnings: string[]
}

/**
 * Compile N kernels into a single WebAssembly module with N exports.
 * Failed kernels are skipped (their slot in `results` records the error)
 * but do not abort compilation of the rest.
 *
 * Exports are named `compute_0`, `compute_1`, ... in input order, skipping
 * indices that correspond to failed kernels.
 */
export function compileKernels(kernels: Kernel[]): ModuleResult {
  // Pre-pass: assign a function index to every kernel and build the
  // moduleFunctions map for NAMED wasm functions. Done before compiling
  // any body, so wasm-to-wasm `call <index>` instructions resolve
  // regardless of declaration order (forward references and mutual
  // recursion both work).
  //
  // To keep call-instruction indices valid even when individual kernels
  // fail compilation, indices are assigned densely from the input list
  // and any failed kernel is replaced by a stub function with the same
  // signature (returns 0 for value-returning, no-op for void). Callers
  // never observe failed indices being skipped or renumbered.
  const moduleFunctions = new Map<string, ModuleFunctionSig>()
  const byId = new Map<string, ModuleFunctionSig>()
  const preSignatures: Omit<ModuleFunctionSig, 'index'>[] = []
  for (let i = 0; i < kernels.length; i++) {
    const b = kernels[i]
    const params = b.params.map(parseTypeAnnotation)
    const type = returnTypeOf(b)
    // one that isn't a type is refused below, and its callers need some type until then
    const returns =
      type === undefined || typeOfName(type)
        ? (type as ReturnType | undefined)
        : 'f64'
    preSignatures.push({ params, returns })
    const signature = { index: i, params, returns }
    byId.set(b.id, signature)
    if (b.name && b.file === undefined) moduleFunctions.set(b.name, signature)
  }

  // Pass 2: compile each kernel with the full map in scope. Failed
  // kernels are replaced by stubs (same signature, trivial body).
  const results: ModuleResult['results'] = []
  const compiledFns: CompiledFunction[] = []
  const exports: KernelExport[] = []
  const warnings: string[] = []

  for (let i = 0; i < kernels.length; i++) {
    const kernel = kernels[i]
    const callable = kernel.calls
      ? new Map(
          Object.entries(kernel.calls).flatMap(([name, id]) => {
            const to = byId.get(id)
            return to ? [[name, to]] : []
          })
        )
      : moduleFunctions
    const r = compileToFunction(kernel, callable)
    warnings.push(...r.warnings)
    if (!r.success || !r.fn) {
      // Emit a stub so the function index stays valid (callers' encoded
      // `call <i>` instructions still target a real wasm function — it
      // just returns a default value or does nothing).
      results.push({
        id: kernel.id,
        success: false,
        error: r.error,
        problems: r.problems ?? [{ message: r.error ?? 'unknown error' }],
      })
      compiledFns.push(stubFunction(preSignatures[i]))
      exports.push({
        id: kernel.id,
        name: kernel.name,
        exportName: `compute_${i}`,
        params: kernel.params,
        needsMemory: false,
        writes: [],
        wat: `(failed: ${r.error ?? 'unknown error'})`,
        failed: true,
      })
      continue
    }
    compiledFns.push(r.fn)
    exports.push({
      id: kernel.id,
      name: kernel.name,
      exportName: `compute_${i}`,
      params: kernel.params,
      needsMemory: r.fn.needsMemory,
      writes: [], // once they are all compiled, below
      wat: r.wat ?? '',
    })
    results.push({ id: kernel.id, success: true, exportIndex: i })
  }

  // Who writes what, through the calls too: again until nothing new turns up, since kernels may call
  // each other in a circle.
  for (let found = true; found; ) {
    found = false
    for (const { writes, handsOn } of compiledFns)
      for (const { name, to, param } of handsOn)
        if (
          !writes.has(name) &&
          compiledFns[to].writes.has(compiledFns[to].params[param].name)
        ) {
          writes.add(name)
          found = true
        }
  }
  compiledFns.forEach(({ params, writes }, i) => {
    exports[i].writes = params.map((p) => p.name).filter((n) => writes.has(n))
  })

  if (compiledFns.length === 0) {
    return {
      bytes: new Uint8Array(),
      results,
      exports: [],
      needsMemory: false,
      warnings,
    }
  }

  let moduleBytes = buildMultiFunctionModule(
    compiledFns,
    exports.map((e) => e.exportName)
  )

  // "Compiled" must mean "valid WebAssembly". One kernel emitting an invalid instruction made
  // the WHOLE module fail to instantiate, so no kernel in it could be called,
  // while each reported success (`%` on f64 did this). Validate, and if the module is invalid,
  // find the kernels that make it so — each checked with every other slot stubbed, so function
  // indices hold — fail just those, and rebuild. Skipped where WebAssembly is unavailable.
  const validate = (globalThis as any).WebAssembly?.validate as
    | ((b: Uint8Array) => boolean)
    | undefined
  if (validate && !validate(new Uint8Array(moduleBytes))) {
    const names = exports.map((e) => e.exportName)
    for (let i = 0; i < compiledFns.length; i++) {
      if (exports[i].failed) continue
      const alone = compiledFns.map((fn, j) =>
        j === i ? fn : stubFunction(preSignatures[j])
      )
      if (validate(new Uint8Array(buildMultiFunctionModule(alone, names))))
        continue
      const error =
        'emitted invalid WebAssembly (a compiler bug — please report it)'
      compiledFns[i] = stubFunction(preSignatures[i])
      exports[i] = { ...exports[i], wat: `(failed: ${error})`, failed: true }
      const at = results.findIndex((r) => r.id === exports[i].id)
      results[at] = {
        id: exports[i].id,
        success: false,
        error,
        problems: [{ message: error }],
      }
    }
    moduleBytes = buildMultiFunctionModule(compiledFns, names)
    // Invalid only as a WHOLE (no kernel is invalid on its own): fail them all, so the
    // transpile stops. Returning the rebuilt module would hand back invalid bytes as success.
    if (!validate(new Uint8Array(moduleBytes))) {
      const error =
        'emitted invalid WebAssembly with no single kernel responsible (a compiler bug — please report it)'
      for (let i = 0; i < compiledFns.length; i++) {
        if (exports[i].failed) continue
        compiledFns[i] = stubFunction(preSignatures[i])
        exports[i] = { ...exports[i], wat: `(failed: ${error})`, failed: true }
        const at = results.findIndex((r) => r.id === exports[i].id)
        results[at] = {
          id: exports[i].id,
          success: false,
          error,
          problems: [{ message: error }],
        }
      }
      moduleBytes = buildMultiFunctionModule(compiledFns, names)
    }
  }

  return {
    bytes: new Uint8Array(moduleBytes),
    results,
    exports,
    needsMemory: exports.some((e) => e.needsMemory),
    warnings,
  }
}

/**
 * Build a stub `CompiledFunction` matching the given signature. Used in
 * place of failed-compilation results so function indices remain valid
 * for any wasm-to-wasm calls that target this slot. The stub's behavior
 * is intentionally bland: stop if it returns something, do nothing if not. (Callers shouldn't end up here if their own compilation
 * succeeded — failed targets should be reported via the results array.)
 */
function stubFunction(sig: Omit<ModuleFunctionSig, 'index'>): CompiledFunction {
  const bodyCode: number[] = sig.returns ? [Op.unreachable] : []
  return {
    params: sig.params,
    bodyCode,
    localTypes: [],
    needsMemory: false,
    returns: sig.returns,
    writes: new Set(),
    handsOn: [],
  }
}

/**
 * Instantiate a compiled WASM module
 */
export async function instantiateWasm(
  bytes: Uint8Array,
  memory?: WebAssembly.Memory
): Promise<WebAssembly.Instance> {
  const imports: WebAssembly.Imports = {}

  if (memory) {
    imports.env = { memory }
  }

  const module = await WebAssembly.compile(bytes)
  return WebAssembly.instantiate(module, imports)
}
