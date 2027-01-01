/** Compiles kernels in the page and loads them, so that an example's kernel can be edited and run. */
import { transform } from 'sucrase'
import {
  KernelError,
  readKernels,
  writeModule,
  type ModuleOptions,
  type Open,
} from '../src/index'
// @ts-expect-error: its text, which TypeScript doesn't know of
import LINALG from '../src/linalg.kernels.ts' assert { type: 'text' }
// @ts-expect-error: the same
import MATH from '../src/math.kernels.ts' assert { type: 'text' }

const LIBRARY: Record<string, string> = {
  'tosijs-wasm/linalg.kernels': LINALG,
  'tosijs-wasm/math.kernels': MATH,
}

/** An example can import the library. There are no other files here. */
export const library: Open = (path) => {
  if (!Object.hasOwn(LIBRARY, path))
    throw new KernelError(`there is no ${path} in this page`)
  return { text: LIBRARY[path], from: path }
}

/**
 * What the command does for a project: write the module for a file of kernels. Here it is all in the
 * browser, and what `writeModule` wrote only has its types taken out before it is imported.
 */
export async function load(file: string, more?: ModuleOptions): Promise<any> {
  const { kernels, options } = readKernels(file, undefined, library)
  const text = writeModule(kernels, { ...options, ...more })
  const { code } = transform(text, { transforms: ['typescript'] })
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
  try {
    const made = await import(url)
    await made.ready
    return made
  } finally {
    URL.revokeObjectURL(url)
  }
}
