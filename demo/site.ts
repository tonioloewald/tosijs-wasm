/** What every page of the site loads: the doc system, and what the live examples import. */
import 'tosijs-ui'
import 'tosijs-ui/doc-browser'
import 'tosijs-ui/live-example'
import * as wasm from '../src/index'
import { load } from './load'

for (const el of Array.from(document.querySelectorAll('tosi-doc-system')))
  (el as any).context = {
    'tosijs-wasm': wasm,
    'tosijs-wasm/demo': { load },
  }
