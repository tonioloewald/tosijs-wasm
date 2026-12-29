/*
The site at https://wasm.tosijs.net, for `bin/site.ts`. The README is its home page and `docs/` the rest.
It is written to `site/`, not to the usual `docs/`: here that is a source, and npm ships it.
*/
import { readFileSync } from 'node:fs'
import { defineSiteConfig } from 'tosijs-ui/site'

const GITHUB = 'https://github.com/tonioloewald/tosijs-wasm'

export default defineSiteConfig({
  name: 'tosijs-wasm',
  description:
    'WebAssembly kernels beside your TypeScript, with SIMD and no toolchain.',
  baseUrl: 'https://wasm.tosijs.net',
  host: 'github-pages',
  // The running dev server from a phone, to answer test checklists: `bunx tosijs-tunnel`. Locked: an edit
  // link opens it. The box's address comes from PREVIEW_HOST, never from this public repository.
  preview: { tunnel: { url: 'https://wasm.edit.dev.tosijs.net' } },
  port: 8796,
  outputDir: 'site',
  docsJson: '.site/docs.json',
  docPaths: ['README.md', 'docs', 'CHANGELOG.md'],
  sectionsDir: 'docs',
  staticDirs: ['demo/static'],
  bundleEntry: './demo/site.ts',
  checkExamples: { contextKeys: ['tosijs-wasm', 'tosijs-wasm/demo'] },
  logo: readFileSync(
    new URL('./demo/static/favicon.svg', import.meta.url),
    'utf8'
  ),
  theme: { accent: '#5b2785' }, // a little darker than the icon's purple
  projectLinks: { tosijs: 'https://tosijs.net', github: GITHUB },
  navbarLinks: [
    { href: 'https://tosijs.net', label: 'tosijs', icon: 'tosi' },
    { href: GITHUB, label: 'github', icon: 'github' },
  ],
  emitLibrary: false,
})
