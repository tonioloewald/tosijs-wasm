#!/usr/bin/env node
import { run } from './command.js'
import { runBeside, watch } from './watch.js'

const args = process.argv.slice(2)
const cwd = process.cwd()
const say = (line: string) => console.log(line)

const split = args.indexOf('--')
const mine = split < 0 ? args : args.slice(0, split)
const command = split < 0 ? [] : args.slice(split + 1)
const places = mine.filter((a) => a !== '--watch')

if (mine.includes('--help') || mine.includes('-h')) run(['--help'], cwd, say)
else if (!mine.includes('--watch')) {
  if (split < 0) process.exitCode = run(mine, cwd, say)
  else refuse('a command after -- needs --watch')
} else if (split >= 0 && !command.length) refuse('there is no command after --')
else if (places.some((a) => a.startsWith('-')))
  refuse(`--watch doesn't go with ${places.find((a) => a.startsWith('-'))}`)
else {
  try {
    const stop = watch(places, cwd, say)
    if (command.length) {
      process.exitCode = await runBeside(command, cwd)
      stop()
    } else say('watching the files of kernels: control-C stops it')
  } catch (e) {
    say((e as Error).message)
    process.exit(2)
  }
}

function refuse(why: string) {
  say(`${why}: see tosijs-wasm --help`)
  process.exitCode = 2
}
