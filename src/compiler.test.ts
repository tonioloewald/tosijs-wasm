/** The compiler, one feature at a time: each kernel here is compiled, loaded and called. */

import { describe, it, expect } from 'bun:test'
import {
  compileKernel,
  compileKernels,
  instantiateWasm,
  type Kernel,
} from './compiler'
import { alone } from './kernels.probe'

describe('WASM Compiler', () => {
  describe('compileKernel - basic expressions', () => {
    it('should compile a simple return expression', () => {
      const block: Kernel = {
        id: 'test_1',
        body: 'return x',
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)
      expect(result.bytes.length).toBeGreaterThan(0)
      // Check WASM magic number
      expect(result.bytes[0]).toBe(0x00)
      expect(result.bytes[1]).toBe(0x61) // 'a'
      expect(result.bytes[2]).toBe(0x73) // 's'
      expect(result.bytes[3]).toBe(0x6d) // 'm'
    })

    it('should compile addition', () => {
      const block: Kernel = {
        id: 'test_2',
        body: 'return a + b',
        params: ['a', 'b'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)
    })

    it('should include WAT disassembly in result', () => {
      const block: Kernel = {
        id: 'test_wat',
        body: 'return a + b',
        params: ['a', 'b'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)
      expect(result.wat).toBeDefined()
      expect(result.wat).toContain('(func (export "compute")')
      expect(result.wat).toContain('(param $a f64)')
      expect(result.wat).toContain('(param $b f64)')
      expect(result.wat).toContain('f64.add')
      expect(result.wat).toContain('local.get $a')
      expect(result.wat).toContain('local.get $b')
    })

    it('should compile multiplication', () => {
      const block: Kernel = {
        id: 'test_3',
        body: 'return x * 2',
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)
    })

    it('should compile complex expressions', () => {
      const block: Kernel = {
        id: 'test_4',
        body: 'return a * b + c',
        params: ['a', 'b', 'c'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)
    })
  })

  describe('instantiateWasm - basic functions', () => {
    it('should instantiate compiled WASM', async () => {
      const block: Kernel = {
        id: 'test_inst',
        body: 'return x',
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      expect(instance.exports.compute).toBeDefined()
    })

    it('should compute identity function', async () => {
      const block: Kernel = {
        id: 'test_identity',
        body: 'return x',
        params: ['x'],
      }

      const result = compileKernel(block)
      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(42)).toBe(42)
      expect(compute(3.14)).toBeCloseTo(3.14)
      expect(compute(-100)).toBe(-100)
    })

    it('should compute addition', async () => {
      const block: Kernel = {
        id: 'test_add',
        body: 'return a + b',
        params: ['a', 'b'],
      }

      const result = compileKernel(block)
      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        a: number,
        b: number
      ) => number

      expect(compute(2, 3)).toBe(5)
      expect(compute(10, -5)).toBe(5)
      expect(compute(1.5, 2.5)).toBe(4)
    })

    it('should compute subtraction', async () => {
      const block: Kernel = {
        id: 'test_sub',
        body: 'return a - b',
        params: ['a', 'b'],
      }

      const result = compileKernel(block)
      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        a: number,
        b: number
      ) => number

      expect(compute(10, 3)).toBe(7)
      expect(compute(5, 10)).toBe(-5)
    })

    it('should compute multiplication', async () => {
      const block: Kernel = {
        id: 'test_mul',
        body: 'return x * 2',
        params: ['x'],
      }

      const result = compileKernel(block)
      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(5)).toBe(10)
      expect(compute(3.5)).toBe(7)
    })

    it('should compute division', async () => {
      const block: Kernel = {
        id: 'test_div',
        body: 'return a / b',
        params: ['a', 'b'],
      }

      const result = compileKernel(block)
      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        a: number,
        b: number
      ) => number

      expect(compute(10, 2)).toBe(5)
      expect(compute(7, 2)).toBe(3.5)
    })

    it('should compute complex expression', async () => {
      const block: Kernel = {
        id: 'test_complex',
        body: 'return a * b + c',
        params: ['a', 'b', 'c'],
      }

      const result = compileKernel(block)
      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        a: number,
        b: number,
        c: number
      ) => number

      // a * b + c = 2 * 3 + 4 = 10
      expect(compute(2, 3, 4)).toBe(10)
    })

    it('should compute parenthesized expression', async () => {
      const block: Kernel = {
        id: 'test_parens',
        body: 'return a * (b + c)',
        params: ['a', 'b', 'c'],
      }

      const result = compileKernel(block)
      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        a: number,
        b: number,
        c: number
      ) => number

      // a * (b + c) = 2 * (3 + 4) = 14
      expect(compute(2, 3, 4)).toBe(14)
    })
  })

  describe('for loops', () => {
    it('should compile a simple for loop', async () => {
      const block: Kernel = {
        id: 'for_simple',
        body: `
          let sum = 0
          for (let i = 0; i < n; i++) {
            sum = sum + i
          }
          return sum
        `,
        params: ['n: i32'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (n: number) => number

      // Sum of 0..4 = 0+1+2+3+4 = 10
      expect(compute(5)).toBe(10)
      // Sum of 0..9 = 45
      expect(compute(10)).toBe(45)
    })

    it('should compile nested for loops', async () => {
      const block: Kernel = {
        id: 'for_nested',
        body: `
          let sum = 0
          for (let i = 0; i < n; i++) {
            for (let j = 0; j < m; j++) {
              sum = sum + 1
            }
          }
          return sum
        `,
        params: ['n: i32', 'm: i32'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        n: number,
        m: number
      ) => number

      expect(compute(3, 4)).toBe(12)
      expect(compute(5, 5)).toBe(25)
    })
  })

  describe('Math functions', () => {
    it('should compile Math.sqrt', async () => {
      const block: Kernel = {
        id: 'sqrt',
        body: 'return Math.sqrt(x)',
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(4)).toBe(2)
      expect(compute(9)).toBe(3)
      expect(compute(2)).toBeCloseTo(1.41421356, 5)
    })

    it('should compile Math.abs', async () => {
      const block: Kernel = {
        id: 'abs',
        body: 'return Math.abs(x)',
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(-5)).toBe(5)
      expect(compute(5)).toBe(5)
      expect(compute(-3.14)).toBeCloseTo(3.14)
    })

    it('should compile Math.floor', async () => {
      const block: Kernel = {
        id: 'floor',
        body: 'return Math.floor(x)',
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(3.7)).toBe(3)
      expect(compute(-3.7)).toBe(-4)
    })

    it('should compile Math.ceil', async () => {
      const block: Kernel = {
        id: 'ceil',
        body: 'return Math.ceil(x)',
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(3.2)).toBe(4)
      expect(compute(-3.2)).toBe(-3)
    })

    it('should compile Math.min', async () => {
      const block: Kernel = {
        id: 'min',
        body: 'return Math.min(a, b)',
        params: ['a', 'b'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        a: number,
        b: number
      ) => number

      expect(compute(3, 7)).toBe(3)
      expect(compute(7, 3)).toBe(3)
    })

    it('should compile Math.max', async () => {
      const block: Kernel = {
        id: 'max',
        body: 'return Math.max(a, b)',
        params: ['a', 'b'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (
        a: number,
        b: number
      ) => number

      expect(compute(3, 7)).toBe(7)
      expect(compute(7, 3)).toBe(7)
    })
  })

  describe('typed arrays', () => {
    it('should compile Float32Array access', async () => {
      const block: Kernel = {
        id: 'f32_access',
        body: 'return arr[0]',
        params: ['arr: Float32Array'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)
      expect(result.needsMemory).toBe(true)
    })

    it('should read from Float32Array', async () => {
      const block: Kernel = {
        id: 'f32_read',
        body: 'return arr[i]',
        params: ['arr: Float32Array', 'i: i32'],
      }

      const { fn, success, error } = await alone(block)
      expect(success).toBe(true)
      if (error) console.error(error)

      const arr = new Float32Array([1.5, 2.5, 3.5, 4.5])
      expect(fn(arr, 0)).toBeCloseTo(1.5, 5)
      expect(fn(arr, 2)).toBeCloseTo(3.5, 5)
    })

    it('should write to Float32Array', async () => {
      const block: Kernel = {
        id: 'f32_write',
        body: `
          arr[i] = value
          return arr[i]
        `,
        params: ['arr: Float32Array', 'i: i32', 'value'],
      }

      const { fn, success, error } = await alone(block)
      expect(success).toBe(true)
      if (error) console.error(error)

      const arr = new Float32Array([0, 0, 0, 0])
      fn(arr, 1, 42.5)
      expect(arr[1]).toBeCloseTo(42.5, 5)
    })

    it('should process array with loop', async () => {
      const block: Kernel = {
        id: 'array_loop',
        body: `
          let sum = 0
          for (let i = 0; i < len; i++) {
            sum = sum + arr[i]
          }
          return sum
        `,
        params: ['arr: Float32Array', 'len: i32'],
      }

      const { fn, success, error } = await alone(block)
      expect(success).toBe(true)
      if (error) console.error(error)

      const arr = new Float32Array([1, 2, 3, 4, 5])
      expect(fn(arr, 5)).toBeCloseTo(15, 5)
    })

    it('should double array values in place', async () => {
      const block: Kernel = {
        id: 'double_array',
        body: `
          for (let i = 0; i < len; i++) {
            arr[i] = arr[i] * 2
          }
          return 0
        `,
        params: ['arr: Float32Array', 'len: i32'],
      }

      const { fn, success, error } = await alone(block)
      expect(success).toBe(true)
      if (error) console.error(error)

      const arr = new Float32Array([1, 2, 3, 4, 5])
      fn(arr, 5)
      expect(arr[0]).toBeCloseTo(2, 5)
      expect(arr[1]).toBeCloseTo(4, 5)
      expect(arr[4]).toBeCloseTo(10, 5)
    })
  })

  describe('conditionals', () => {
    it('should compile if statement', async () => {
      const block: Kernel = {
        id: 'if',
        body: `
          let result = 0
          if (x > 0) {
            result = 1
          }
          return result
        `,
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(5)).toBe(1)
      expect(compute(-5)).toBe(0)
    })

    it('should compile if-else statement', async () => {
      const block: Kernel = {
        id: 'if_else',
        body: `
          let result = 0
          if (x > 0) {
            result = 1
          } else {
            result = -1
          }
          return result
        `,
        params: ['x'],
      }

      const result = compileKernel(block)
      expect(result.success).toBe(true)

      const instance = await instantiateWasm(result.bytes)
      const compute = instance.exports.compute as (x: number) => number

      expect(compute(5)).toBe(1)
      expect(compute(-5)).toBe(-1)
    })
  })

  // ============================================================================
  // MICRO-TESTS: Each WASM feature tested in isolation
  // ============================================================================

  describe('micro-tests: locals', () => {
    it('should read a local variable', async () => {
      const { fn, success } = await alone({
        id: '__micro_local_read',
        body: 'return x',
        params: ['x'],
      })
      expect(success).toBe(true)
      expect(fn(42)).toBe(42)
    })

    it('should write and read a local variable', async () => {
      const { fn, success } = await alone({
        id: '__micro_local_write',
        body: `
          let y = x * 2
          return y
        `,
        params: ['x'],
      })
      expect(success).toBe(true)
      expect(fn(21)).toBe(42)
    })

    it('should reassign a local variable', async () => {
      const { fn, success } = await alone({
        id: '__micro_local_reassign',
        body: `
          let y = 10
          y = 20
          return y
        `,
        params: [],
      })
      expect(success).toBe(true)
      expect(fn()).toBe(20)
    })
  })

  describe('micro-tests: if statements', () => {
    it('should handle if with local assignment', async () => {
      const { fn, success } = await alone({
        id: '__micro_if_local',
        body: `
          let result = 0
          if (x < 10) {
            result = 1
          }
          return result
        `,
        params: ['x'],
      })
      expect(success).toBe(true)
      expect(fn(5)).toBe(1)
      expect(fn(15)).toBe(0)
    })

    it('should handle if-else with local assignment', async () => {
      const { fn, success } = await alone({
        id: '__micro_if_else_local',
        body: `
          let result = 0
          if (x < 10) {
            result = 1
          } else {
            result = 2
          }
          return result
        `,
        params: ['x'],
      })
      expect(success).toBe(true)
      expect(fn(5)).toBe(1)
      expect(fn(15)).toBe(2)
    })

    it('should handle empty if body', async () => {
      const { fn, success } = await alone({
        id: '__micro_if_empty',
        body: `
          if (x < 10) {
          }
          return x
        `,
        params: ['x'],
      })
      expect(success).toBe(true)
      expect(fn(5)).toBe(5)
    })
  })

  describe('micro-tests: for loops', () => {
    it('should handle simple for loop', async () => {
      const { fn, success } = await alone({
        id: '__micro_for_simple',
        body: `
          let sum = 0
          for (let i = 0; i < n; i++) {
            sum = sum + 1
          }
          return sum
        `,
        params: ['n: i32'],
      })
      expect(success).toBe(true)
      expect(fn(5)).toBe(5)
      expect(fn(10)).toBe(10)
    })

    it('should handle for loop with multiplication', async () => {
      const { fn, success } = await alone({
        id: '__micro_for_mult',
        body: `
          let product = 1
          for (let i = 0; i < n; i++) {
            product = product * 2
          }
          return product
        `,
        params: ['n: i32'],
      })
      expect(success).toBe(true)
      expect(fn(3)).toBe(8) // 2^3
      expect(fn(4)).toBe(16) // 2^4
    })
  })

  describe('micro-tests: array read', () => {
    it('should read from Float32Array at index 0', async () => {
      const { fn, success } = await alone({
        id: '__micro_arr_read_0',
        body: 'return arr[0]',
        params: ['arr: Float32Array'],
      })
      expect(success).toBe(true)
      const arr = new Float32Array([42.5, 0, 0])
      expect(fn(arr)).toBeCloseTo(42.5, 4)
    })

    it('should read from Float32Array at variable index', async () => {
      const { fn, success } = await alone({
        id: '__micro_arr_read_i',
        body: 'return arr[i]',
        params: ['arr: Float32Array', 'i: i32'],
      })
      expect(success).toBe(true)
      const arr = new Float32Array([10, 20, 30, 40])
      expect(fn(arr, 0)).toBeCloseTo(10, 4)
      expect(fn(arr, 2)).toBeCloseTo(30, 4)
    })
  })

  describe('micro-tests: array write (simple assignment)', () => {
    it('should write to Float32Array at index 0', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_arr_write_0',
        body: `
          arr[0] = 99.5
          return arr[0]
        `,
        params: ['arr: Float32Array'],
      })
      expect(success).toBe(true)
      if (error) console.error(error)
      const arr = new Float32Array([0, 0, 0])
      const result = fn(arr)
      expect(arr[0]).toBeCloseTo(99.5, 4)
      expect(result).toBeCloseTo(99.5, 4)
    })

    it('should write to Float32Array at variable index', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_arr_write_i',
        body: `
          arr[i] = value
          return arr[i]
        `,
        params: ['arr: Float32Array', 'i: i32', 'value'],
      })
      expect(success).toBe(true)
      if (error) console.error(error)
      const arr = new Float32Array([0, 0, 0, 0])
      fn(arr, 2, 77.5)
      expect(arr[2]).toBeCloseTo(77.5, 4)
    })
  })

  describe('micro-tests: array write in if block', () => {
    it('should write to Float32Array inside if block', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_arr_write_if',
        body: `
          if (arr[0] < 1.0) {
            arr[0] = 10.0
          }
          return arr[0]
        `,
        params: ['arr: Float32Array'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr1 = new Float32Array([0.5])
      expect(fn(arr1)).toBeCloseTo(10, 4)
      expect(arr1[0]).toBeCloseTo(10, 4)

      const arr2 = new Float32Array([5.0])
      expect(fn(arr2)).toBeCloseTo(5, 4)
    })

    it('should write to Float32Array inside if-else block', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_arr_write_if_else',
        body: `
          if (arr[0] < 1.0) {
            arr[0] = 10.0
          } else {
            arr[0] = 20.0
          }
          return arr[0]
        `,
        params: ['arr: Float32Array'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr1 = new Float32Array([0.5])
      expect(fn(arr1)).toBeCloseTo(10, 4)

      const arr2 = new Float32Array([5.0])
      expect(fn(arr2)).toBeCloseTo(20, 4)
    })
  })

  describe('micro-tests: array write in for loop', () => {
    it('should write to Float32Array in for loop', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_arr_write_for',
        body: `
          for (let i = 0; i < len; i++) {
            arr[i] = 1.0
          }
          return 0
        `,
        params: ['arr: Float32Array', 'len: i32'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr = new Float32Array([0, 0, 0, 0, 0])
      fn(arr, 5)
      expect(arr[0]).toBeCloseTo(1, 4)
      expect(arr[4]).toBeCloseTo(1, 4)
    })

    it('should double array values in for loop', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_arr_double_for',
        body: `
          for (let i = 0; i < len; i++) {
            arr[i] = arr[i] * 2.0
          }
          return 0
        `,
        params: ['arr: Float32Array', 'len: i32'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr = new Float32Array([1, 2, 3, 4, 5])
      fn(arr, 5)
      expect(arr[0]).toBeCloseTo(2, 4)
      expect(arr[4]).toBeCloseTo(10, 4)
    })
  })

  describe('micro-tests: compound assignment', () => {
    it('should handle += on local', async () => {
      const { fn, success } = await alone({
        id: '__micro_compound_local',
        body: `
          let x = 10
          x += 5
          return x
        `,
        params: [],
      })
      expect(success).toBe(true)
      expect(fn()).toBe(15)
    })

    it('should handle += on array element', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_compound_arr',
        body: `
          arr[0] += 5.0
          return arr[0]
        `,
        params: ['arr: Float32Array'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr = new Float32Array([10])
      expect(fn(arr)).toBeCloseTo(15, 4)
      expect(arr[0]).toBeCloseTo(15, 4)
    })

    it('should handle -= on array element', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_compound_arr_sub',
        body: `
          arr[0] -= 3.0
          return arr[0]
        `,
        params: ['arr: Float32Array'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr = new Float32Array([10])
      expect(fn(arr)).toBeCloseTo(7, 4)
    })
  })

  describe('micro-tests: array write in if inside for loop', () => {
    it('should conditionally write to array in loop', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_arr_if_in_for',
        body: `
          for (let i = 0; i < len; i++) {
            if (arr[i] < 5.0) {
              arr[i] = 100.0
            }
          }
          return 0
        `,
        params: ['arr: Float32Array', 'len: i32'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr = new Float32Array([1, 10, 2, 20, 3])
      fn(arr, 5)
      expect(arr[0]).toBeCloseTo(100, 4) // was < 5
      expect(arr[1]).toBeCloseTo(10, 4) // unchanged
      expect(arr[2]).toBeCloseTo(100, 4) // was < 5
      expect(arr[3]).toBeCloseTo(20, 4) // unchanged
      expect(arr[4]).toBeCloseTo(100, 4) // was < 5
    })
  })

  describe('micro-tests: void function (no return)', () => {
    it('should compile void function that modifies array in place', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_void_fn',
        body: `
          for (let i = 0; i < len; i++) {
            arr[i] = arr[i] + 1.0
          }
        `,
        params: ['arr: Float32Array', 'len: i32'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr = new Float32Array([1, 2, 3, 4, 5])
      fn(arr, 5)
      expect(arr[0]).toBeCloseTo(2, 4)
      expect(arr[1]).toBeCloseTo(3, 4)
      expect(arr[2]).toBeCloseTo(4, 4)
      expect(arr[3]).toBeCloseTo(5, 4)
      expect(arr[4]).toBeCloseTo(6, 4)
    })

    it('should compile void function with if statement', async () => {
      const { fn, success, error } = await alone({
        id: '__micro_void_if',
        body: `
          if (arr[0] < 10.0) {
            arr[0] = 99.0
          }
        `,
        params: ['arr: Float32Array'],
      })
      if (error) console.error('Error:', error)
      expect(success).toBe(true)

      const arr = new Float32Array([5])
      fn(arr)
      expect(arr[0]).toBeCloseTo(99, 4)
    })
  })

  // ============================================================================
  // SIMD (v128/f32x4) Tests
  // ============================================================================

  describe('SIMD (v128/f32x4)', () => {
    describe('compilation', () => {
      it('should compile f32x4_splat intrinsic', () => {
        const result = compileKernel({
          id: '__simd_compile_splat',
          body: `
            let v = f32x4_splat(1.0)
            return 0
          `,
          params: [],
        })
        expect(result.success).toBe(true)
        expect(result.needsMemory).toBe(false)
      })

      it('should compile f32x4 load/store/add', () => {
        const result = compileKernel({
          id: '__simd_compile_arith',
          body: `
            let a = f32x4_load(arr, 0)
            let b = f32x4_splat(1.0)
            let c = f32x4_add(a, b)
            f32x4_store(arr, 0, c)
            return 0
          `,
          params: ['arr: Float32Array'],
        })
        expect(result.success).toBe(true)
      })

      it('should include SIMD ops in WAT disassembly', () => {
        const result = compileKernel({
          id: '__simd_wat',
          body: `
            let v = f32x4_splat(a)
            return 0
          `,
          params: ['a'],
        })
        expect(result.success).toBe(true)
        expect(result.wat).toContain('f32x4.splat')
      })
    })

    describe('f32x4_splat + extract_lane', () => {
      it('should broadcast and extract lane 0', async () => {
        const { fn, success } = await alone({
          id: '__simd_splat_extract',
          body: `
            let v = f32x4_splat(value)
            return f32x4_extract_lane(v, 0)
          `,
          params: ['value'],
        })
        expect(success).toBe(true)
        expect(fn(42.0)).toBeCloseTo(42.0, 4)
      })

      it('should extract all 4 lanes', async () => {
        const { fn, success } = await alone({
          id: '__simd_all_lanes',
          body: `
            let v = f32x4_splat(value)
            let s0 = f32x4_extract_lane(v, 0)
            let s1 = f32x4_extract_lane(v, 1)
            let s2 = f32x4_extract_lane(v, 2)
            let s3 = f32x4_extract_lane(v, 3)
            return s0 + s1 + s2 + s3
          `,
          params: ['value'],
        })
        expect(success).toBe(true)
        expect(fn(10.0)).toBeCloseTo(40.0, 3)
      })
    })

    describe('f32x4 load/store with Float32Array', () => {
      it('should load, add constant, and store back', async () => {
        const { fn, success } = await alone({
          id: '__simd_load_store',
          body: `
            let a = f32x4_load(arr, 0)
            let b = f32x4_splat(1.0)
            let c = f32x4_add(a, b)
            f32x4_store(arr, 0, c)
            return 0
          `,
          params: ['arr: Float32Array'],
        })
        expect(success).toBe(true)
        const arr = new Float32Array([10, 20, 30, 40])
        fn(arr)
        expect(arr[0]).toBeCloseTo(11, 4)
        expect(arr[1]).toBeCloseTo(21, 4)
        expect(arr[2]).toBeCloseTo(31, 4)
        expect(arr[3]).toBeCloseTo(41, 4)
      })
    })

    describe('f32x4 arithmetic', () => {
      it('should multiply two v128 vectors', async () => {
        const { fn, success } = await alone({
          id: '__simd_mul',
          body: `
            let a = f32x4_load(arr, 0)
            let b = f32x4_splat(3.0)
            let c = f32x4_mul(a, b)
            f32x4_store(arr, 0, c)
            return 0
          `,
          params: ['arr: Float32Array'],
        })
        expect(success).toBe(true)
        const arr = new Float32Array([1, 2, 3, 4])
        fn(arr)
        expect(arr[0]).toBeCloseTo(3, 4)
        expect(arr[1]).toBeCloseTo(6, 4)
        expect(arr[2]).toBeCloseTo(9, 4)
        expect(arr[3]).toBeCloseTo(12, 4)
      })

      it('should subtract two v128 vectors', async () => {
        const { fn, success } = await alone({
          id: '__simd_sub',
          body: `
            let a = f32x4_load(arr, 0)
            let b = f32x4_splat(1.0)
            let c = f32x4_sub(a, b)
            f32x4_store(arr, 0, c)
            return 0
          `,
          params: ['arr: Float32Array'],
        })
        expect(success).toBe(true)
        const arr = new Float32Array([10, 20, 30, 40])
        fn(arr)
        expect(arr[0]).toBeCloseTo(9, 4)
        expect(arr[1]).toBeCloseTo(19, 4)
        expect(arr[2]).toBeCloseTo(29, 4)
        expect(arr[3]).toBeCloseTo(39, 4)
      })
    })

    describe('SIMD loop (4-wide processing)', () => {
      it('should scale array elements by 2.0 in SIMD chunks', async () => {
        const { fn, success } = await alone({
          id: '__simd_loop_scale',
          body: `
            let scale = f32x4_splat(2.0)
            for (let i = 0; i < len; i += 4) {
              let off = i * 4
              let v = f32x4_load(arr, off)
              let r = f32x4_mul(v, scale)
              f32x4_store(arr, off, r)
            }
            return 0
          `,
          params: ['arr: Float32Array', 'len: i32'],
        })
        expect(success).toBe(true)
        const arr = new Float32Array([1, 2, 3, 4, 5, 6, 7, 8])
        fn(arr, 8)
        expect(arr[0]).toBeCloseTo(2, 4)
        expect(arr[1]).toBeCloseTo(4, 4)
        expect(arr[2]).toBeCloseTo(6, 4)
        expect(arr[3]).toBeCloseTo(8, 4)
        expect(arr[4]).toBeCloseTo(10, 4)
        expect(arr[5]).toBeCloseTo(12, 4)
        expect(arr[6]).toBeCloseTo(14, 4)
        expect(arr[7]).toBeCloseTo(16, 4)
      })
    })

    describe('SIMD dot product', () => {
      it('should compute dot product of two Float32Arrays', async () => {
        const { fn, success } = await alone({
          id: '__simd_dot_product',
          body: `
            let acc = f32x4_splat(0.0)
            for (let i = 0; i < len; i += 4) {
              let off = i * 4
              let a = f32x4_load(vecA, off)
              let b = f32x4_load(vecB, off)
              acc = f32x4_add(acc, f32x4_mul(a, b))
            }
            let s0 = f32x4_extract_lane(acc, 0)
            let s1 = f32x4_extract_lane(acc, 1)
            let s2 = f32x4_extract_lane(acc, 2)
            let s3 = f32x4_extract_lane(acc, 3)
            return s0 + s1 + s2 + s3
          `,
          params: ['vecA: Float32Array', 'vecB: Float32Array', 'len: i32'],
        })
        expect(success).toBe(true)
        const a = new Float32Array([1, 2, 3, 4])
        const b = new Float32Array([5, 6, 7, 8])
        // dot = 1*5 + 2*6 + 3*7 + 4*8 = 5+12+21+32 = 70
        const result = fn(a, b, 4)
        expect(result).toBeCloseTo(70, 2)
      })

      it('should handle larger arrays (16 elements)', async () => {
        const { fn, success } = await alone({
          id: '__simd_dot_16',
          body: `
            let acc = f32x4_splat(0.0)
            for (let i = 0; i < len; i += 4) {
              let off = i * 4
              let a = f32x4_load(vecA, off)
              let b = f32x4_load(vecB, off)
              acc = f32x4_add(acc, f32x4_mul(a, b))
            }
            let s0 = f32x4_extract_lane(acc, 0)
            let s1 = f32x4_extract_lane(acc, 1)
            let s2 = f32x4_extract_lane(acc, 2)
            let s3 = f32x4_extract_lane(acc, 3)
            return s0 + s1 + s2 + s3
          `,
          params: ['vecA: Float32Array', 'vecB: Float32Array', 'len: i32'],
        })
        expect(success).toBe(true)
        // All ones dot all ones = 16
        const a = new Float32Array(16).fill(1)
        const b = new Float32Array(16).fill(1)
        expect(fn(a, b, 16)).toBeCloseTo(16, 2)

        // [1..16] dot [1..16] = sum of squares = 1496
        const c = Float32Array.from({ length: 16 }, (_, i) => i + 1)
        const d = Float32Array.from({ length: 16 }, (_, i) => i + 1)
        // 1+4+9+16+25+36+49+64+81+100+121+144+169+196+225+256 = 1496
        expect(fn(c, d, 16)).toBeCloseTo(1496, 0)
      })
    })
  })
})

describe('several kernels in one module', () => {
  describe('compileKernels', () => {
    it('emits one module with N exports for N blocks', async () => {
      const blocks: Kernel[] = [
        {
          id: 'b0',
          params: ['a: f64', 'b: f64'],
          returnType: 'f64',
          body: 'return a + b',
        },
        {
          id: 'b1',
          params: ['x: f64', 'y: f64'],
          returnType: 'f64',
          body: 'return x * y',
        },
      ]

      const result = compileKernels(blocks)
      expect(result.exports).toHaveLength(2)
      expect(result.exports[0]).toMatchObject({
        id: 'b0',
        exportName: 'compute_0',
      })
      expect(result.exports[1]).toMatchObject({
        id: 'b1',
        exportName: 'compute_1',
      })

      // Instantiate and confirm both exports work
      const instance = await instantiateWasm(result.bytes)
      const add = instance.exports.compute_0 as (a: number, b: number) => number
      const mul = instance.exports.compute_1 as (a: number, b: number) => number
      expect(add(2, 3)).toBe(5)
      expect(mul(4, 5)).toBe(20)
    })

    it('preserves input order in results, including failures', () => {
      const blocks: Kernel[] = [
        {
          id: 'ok0',
          params: ['a: f64'],
          returnType: 'f64',
          body: 'return a + 1',
        },
        {
          id: 'bad',
          params: ['x: f64'],
          // Syntax error — fails compilation
          body: 'this is not valid js {{{',
        },
        {
          id: 'ok1',
          params: ['b: f64'],
          returnType: 'f64',
          body: 'return b * 2',
        },
      ]

      const result = compileKernels(blocks)
      expect(result.results).toHaveLength(3)
      expect(result.results[0]).toMatchObject({ id: 'ok0', success: true })
      expect(result.results[1]).toMatchObject({ id: 'bad', success: false })
      expect(result.results[2]).toMatchObject({ id: 'ok1', success: true })

      // All three blocks appear in exports — failed blocks become stub
      // functions so that wasm-to-wasm `call <index>` instructions targeting
      // their slot stay valid. The `results` array distinguishes successes
      // from failures.
      expect(result.exports).toHaveLength(3)
      expect(result.exports.map((e) => e.id)).toEqual(['ok0', 'bad', 'ok1'])
      // Export indices stay dense and aligned with input order
      expect(result.exports.map((e) => e.exportName)).toEqual([
        'compute_0',
        'compute_1',
        'compute_2',
      ])
    })

    it('produces a valid module even when all blocks fail (stubs only)', () => {
      // All blocks fail compilation — module is still well-formed with
      // stub functions in each slot. This preserves index stability for
      // any callers that might reference these by index.
      const blocks: Kernel[] = [
        {
          id: 'bad',
          params: ['x: f64'],
          body: 'this is not valid js {{{',
        },
      ]

      const result = compileKernels(blocks)
      expect(result.exports).toHaveLength(1)
      expect(result.results[0].success).toBe(false)
      // Module bytes are emitted; the stub is callable but returns 0
      expect(result.bytes.length).toBeGreaterThan(0)
    })

    it('imports memory only when at least one function needs it', () => {
      // Pure-arithmetic block: no memory needed
      const noMemBlocks: Kernel[] = [
        {
          id: 'b0',
          params: ['a: f64'],
          returnType: 'f64',
          body: 'return a + 1',
        },
      ]
      const noMemResult = compileKernels(noMemBlocks)
      expect(noMemResult.needsMemory).toBe(false)
      // Should instantiate with no imports
      expect(async () => {
        await instantiateWasm(noMemResult.bytes)
      }).not.toThrow()

      // Mixed: one block uses Float32Array (needs memory), one doesn't.
      // The whole module imports memory; the pure block coexists fine.
      const mixedBlocks: Kernel[] = [
        {
          id: 'b0',
          params: ['a: f64'],
          returnType: 'f64',
          body: 'return a + 1',
        },
        {
          id: 'b1',
          params: ['arr: Float32Array', 'len: f64'],
          body: 'for (let i = 0; i < len; i++) arr[i] = arr[i] + 1.0',
        },
      ]
      const mixedResult = compileKernels(mixedBlocks)
      expect(mixedResult.needsMemory).toBe(true)
      expect(mixedResult.exports).toHaveLength(2)
    })

    it('handles void and value-returning functions in the same module', async () => {
      const blocks: Kernel[] = [
        {
          id: 'sum',
          params: ['a: f64', 'b: f64'],
          returnType: 'f64',
          body: 'return a + b',
        },
        {
          id: 'noop',
          params: ['x: f64'],
          body: 'let y = x', // No return — void function
        },
      ]

      const result = compileKernels(blocks)
      expect(result.exports).toHaveLength(2)

      const instance = await instantiateWasm(result.bytes)
      const sum = instance.exports.compute_0 as (a: number, b: number) => number
      const noop = instance.exports.compute_1 as (x: number) => void
      expect(sum(7, 8)).toBe(15)
      expect(noop(42)).toBeUndefined()
    })
  })
})
