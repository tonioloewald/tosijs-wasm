/** Compiles kernels in the page and loads them, so that an example's kernel can be edited and run. */
import { transform } from 'sucrase'
import { readKernels, writeModule, type ModuleOptions } from '../src/index'

/**
 * What the command does for a project: write the module for a file of kernels. Here it is all in the
 * browser, and what `writeModule` wrote only has its types taken out before it is imported.
 */
export async function load(file: string, more?: ModuleOptions): Promise<any> {
  const { kernels, options } = readKernels(file)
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
