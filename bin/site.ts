/*
  bun bin/site.ts            # build the site, then serve it and rebuild on a change
  bun bin/site.ts --build    # build it and exit
*/
import { buildSite, devServer } from 'tosijs-ui/site'
import config from '../site.config'

if (process.argv.includes('--build'))
  process.exit((await buildSite(config)) ? 0 : 1)
await devServer(config)
