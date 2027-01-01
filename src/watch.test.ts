/** `--watch`, run as a person runs it: a process, with files that change under it. */
import { afterEach, beforeEach, expect, it } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CLI = join(import.meta.dir, 'cli.ts')
let dir: string
let running: { process: Bun.Subprocess; said: string }[] = []
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'tosijs-wasm-watch-'))))
afterEach(async () => {
  for (const one of running) one.process.kill('SIGKILL')
  running = []
  rmSync(dir, { recursive: true, force: true })
})

function start(...args: string[]) {
  const process = Bun.spawn(['bun', CLI, ...args], {
    cwd: dir,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const one = { process, said: '' }
  void (async () => {
    for await (const chunk of process.stdout)
      one.said += new TextDecoder().decode(chunk)
  })()
  running.push(one)
  return one
}
const put = (path: string, text: string) => writeFileSync(join(dir, path), text)
const times = (by: number) =>
  `export function times(x: f64): f64 { return x * ${by} }`
const module = (path = 'a.wasm.ts') =>
  existsSync(join(dir, path)) ? readFileSync(join(dir, path), 'utf8') : ''
async function until(what: () => boolean, why: string) {
  for (let i = 0; i < 160; i++) {
    if (what()) return
    await Bun.sleep(50)
  }
  throw new Error(`never happened: ${why}`)
}

it('writes a module again when a file it imports changes, appears or moves on', async () => {
  // not among the files it looks for, as in a package
  mkdirSync(join(dir, '.lib'))
  const user = (from: string) => `import { times } from './.lib/${from}.kernels'
export function f(x: f64): f64 { return times(x) }`
  put('a.kernels.ts', user('b'))
  const one = start('--watch')
  await until(() => one.said.includes('there is no'), 'it is missing')
  put('.lib/b.kernels.ts', times(2))
  await until(() => module() !== '', 'it is there')
  const first = module()
  put('.lib/b.kernels.ts', times(3.5))
  await until(() => module() !== first, 'it changed')
  const second = module()
  put('.lib/c.kernels.ts', times(4.25))
  put('a.kernels.ts', user('c'))
  await until(() => module() !== second, 'another is imported')
  const third = module()
  put('.lib/c.kernels.ts', times(5.125))
  await until(() => module() !== third, 'that one changed')
  // each once: what is wrong isn't told at every look
  expect(one.said.split('there is no').length).toBe(2)
  expect(one.said.split('wrote a.wasm.ts').length).toBe(5)
}, 30_000)

it('writes a module again when its kernels change, and one for a new file', async () => {
  put('a.kernels.ts', times(2))
  const one = start('--watch')
  await until(() => one.said.includes('watching'), 'it is watching')
  const first = module()
  expect(first).not.toBe('')

  put('a.kernels.ts', times(3.5))
  await until(() => module() !== first, 'the module is written again')
  const second = module()

  put('a.kernels.ts', 'export function times(x: f64): f64 { return y }')
  await until(() => one.said.includes('a.kernels.ts:1'), 'the mistake is told')
  expect(module()).toBe(second)

  put('a.kernels.ts', times(2))
  await until(() => module() === first, 'it goes on after a mistake')

  mkdirSync(join(dir, 'deep'))
  put('deep/b.kernels.ts', times(4))
  await until(() => module('deep/b.wasm.ts') !== '', 'the new file is found')
}, 20_000)

it('runs a command beside it, with the modules written first, and ends as it ends', async () => {
  put('a.kernels.ts', times(2))
  put(
    'use.ts',
    `import { times } from './a.wasm.ts'; console.log('is', times(21), process.argv[2]); process.exit(7)`
  )
  const one = start('--watch', '--', 'bun', 'use.ts', '--check')
  expect(await one.process.exited).toBe(7)
  await until(() => one.said.includes('is 42 --check'), 'the command spoke')
}, 20_000)

it('stops the command when it is stopped', async () => {
  put('a.kernels.ts', times(2))
  put(
    'serve.ts',
    `process.on('SIGTERM', () => { console.log('told to stop'); process.exit(0) }); process.on('SIGINT', () => { console.log('interrupted'); process.exit(3) }); setTimeout(() => {}, 20_000); console.log('up')`
  )
  const ended = async (signal: NodeJS.Signals) => {
    const one = start('--watch', '--', 'bun', 'serve.ts')
    await until(() => one.said.includes('up\n'), 'the command is up')
    one.process.kill(signal)
    return `${await one.process.exited} ${one.said}`
  }
  // sent to it alone, as a supervisor does; Control-C goes to both
  const [term, int] = await Promise.all([ended('SIGTERM'), ended('SIGINT')])
  expect(term).toStartWith('0 ')
  expect(term).toContain('told to stop')
  expect(int).toStartWith('3 ')
  expect(int).toContain('interrupted')
}, 20_000)

it('says once that its folder is gone, and goes on when it is back', async () => {
  mkdirSync(join(dir, 'deep'))
  put('deep/a.kernels.ts', times(2))
  const one = start('--watch', 'deep')
  await until(() => one.said.includes('watching'), 'it is watching')
  rmSync(join(dir, 'deep'), { recursive: true })
  await until(() => one.said.includes('there is no deep'), 'it says so')
  await Bun.sleep(900)
  expect(one.said.split('there is no deep').length).toBe(2)
  mkdirSync(join(dir, 'deep'))
  put('deep/a.kernels.ts', times(4))
  await until(() => module('deep/a.wasm.ts') !== '', 'it goes on')
}, 20_000)

it('refuses what makes no sense', async () => {
  put('a.kernels.ts', times(2))
  const ended = async (...args: string[]) => {
    const one = start(...args)
    const code = await one.process.exited
    await until(() => one.said !== '', 'it says why')
    return `${code} ${one.said}`
  }
  const all = await Promise.all([
    ended('a.kernels.ts', '--', 'true'),
    ended('--watch', '--'),
    ended('--watch', '--check'),
    ended('--watch', 'nowhere'),
    ended('--watch', '--', 'no-such-command-here'),
  ])
  expect(all[0]).toStartWith('2 a command after -- needs --watch')
  expect(all[1]).toStartWith('2 there is no command after --')
  expect(all[2]).toStartWith("2 --watch doesn't go with --check")
  expect(all[3]).toStartWith('2 there is no nowhere')
  expect(all[4]).toContain('no-such-command-here')
  expect(all[4]).toStartWith('2')
}, 20_000)
