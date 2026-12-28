#!/usr/bin/env node
import { run } from './command'

process.exitCode = run(process.argv.slice(2), process.cwd(), (line) =>
  console.log(line)
)
