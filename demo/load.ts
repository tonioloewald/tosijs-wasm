/** Compiles kernels in the page and loads them, so that an example's kernel can be edited and run. */
import { transform } from 'sucrase'
import { writeModule, type Kernel, type ModuleOptions } from '../src/index'

/**
 * What a command will do for a project: write the module for these kernels, and import it. Here it is
 * all in the browser, and what `writeModule` wrote only has its types taken out.
 */
export async function load(
  kernels: Omit<Kernel, 'id'>[],
  options?: ModuleOptions
): Promise<any> {
  const text = writeModule(
    kernels.map((k) => ({ ...k, id: k.name! })),
    options
  )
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
