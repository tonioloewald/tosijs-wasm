/**
 * What `tosijs-wasm` exports. A written list: a name is public because it is here.
 *
 * Reading kernels out of a TypeScript file, and the command that writes the module beside it, are not
 * built yet (board #5964).
 */
export { compileKernels, ARRAY_TYPES } from './compiler'
export type { Kernel, KernelExport, ModuleResult } from './compiler'
export { writeModule, KernelError } from './module'
export type { ModuleOptions } from './module'
