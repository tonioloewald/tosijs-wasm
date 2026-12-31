/** What every page of the site loads: the doc system, and what the live examples import. */
import 'tosijs-ui'
import 'tosijs-ui/doc-browser'
import 'tosijs-ui/live-example'
import * as wasm from '../src/index'
import { load } from './load'
import { liveLogo } from './logo'

const style = document.createElement('style')
style.textContent = `.site-brand .logo-mark svg {
  filter: drop-shadow(0 0 3px #f3dcff) drop-shadow(0 0 9px #c77dff);
}
/* tosijs-ui lightens the accent for the dark too little for a colour as deep as ours (its #3525). */
.darkmode {
  --brand-color: #c493ea;
  --placeholder-color: #c493ea;
  --code-color: #c493ea;
  --header-bg: #5b2785;
  --header-color: #fff;
}
.darkmode .doc-navbar a {
  border-bottom-color: transparent;
}
.darkmode .doc-link:not(.current) {
  opacity: 1;
}`
document.head.append(style)

liveLogo()

for (const el of Array.from(document.querySelectorAll('tosi-doc-system')))
  (el as any).context = {
    'tosijs-wasm': wasm,
    'tosijs-wasm/demo': { load },
  }
