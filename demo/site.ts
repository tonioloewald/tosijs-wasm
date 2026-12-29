/** What every page of the site loads: the doc system, and what the live examples import. */
import 'tosijs-ui'
import 'tosijs-ui/doc-browser'
import 'tosijs-ui/live-example'
import * as wasm from '../src/index'
import { load } from './load'

const style = document.createElement('style')
style.textContent = `.site-brand .logo-mark svg {
  filter: drop-shadow(0 0 3px #f3dcff) drop-shadow(0 0 9px #c77dff);
}`
document.head.append(style)

for (const el of Array.from(document.querySelectorAll('tosi-doc-system')))
  (el as any).context = {
    'tosijs-wasm': wasm,
    'tosijs-wasm/demo': { load },
  }
