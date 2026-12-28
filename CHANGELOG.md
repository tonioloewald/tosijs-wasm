# Changelog

## [Unreleased]

The WebAssembly compiler from tjs-lang 0.14.11, as a package of its own: `compileKernels`, and
`writeModule`, which writes a TypeScript module that loads what was compiled.

### If you use kernels from tjs-lang

- **A type it doesn't know is refused.** It meant `f64`, so `n: I32` compiled and gave wrong answers.
- **`Int8Array`, `Int16Array` and `Uint16Array` work.** They compiled, but calls read zeros.
- **`Uint32Array` and `Uint8ClampedArray` are refused**, because they would give wrong numbers.
- **Nothing is put on the page.** Each module has its own `buffer` and `ready`, where tjs-lang had the
  global `wasmBuffer`.
- **There is no fallback.** A kernel that can't run throws, saying why.
- **A full memory says so**, with how much is left.
