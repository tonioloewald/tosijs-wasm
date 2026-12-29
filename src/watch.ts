/** `tosijs-wasm --watch`: keeps the modules up to date, alone or while another command runs. */
import { spawn } from 'node:child_process'
import { statSync } from 'node:fs'
import { find, run } from './command.js'

const LOOK = 250 // ms between two looks at the files
const INTERRUPT = 2000 // ms that a command has to stop by itself

/** Writes each module now, and again whenever its kernels change. The function it gives back stops it. */
export function watch(
  places: string[],
  cwd: string,
  say: (line: string) => void
): () => void {
  const seen = new Map<string, string>()
  let files: string[] = []
  let search = 0 // when to look for new files again
  let trouble = '' // said once, not at every look
  const look = () => {
    const now = Date.now()
    if (now >= search) {
      files = [...find(places, cwd)]
      // At most a fiftieth of the time, however large the folder is.
      const end = Date.now()
      search = end + Math.max(1000, (end - now) * 50)
    }
    for (const file of files) {
      const stat = statSync(file, { throwIfNoEntry: false })
      const is = stat ? `${stat.mtimeMs} ${stat.size}` : ''
      if (seen.get(file) === is) continue
      seen.set(file, is)
      if (!stat) continue
      try {
        run([file], cwd, (line) => {
          if (!line.endsWith(' is up to date')) say(line)
        })
      } catch (e) {
        // Such as a file that went between two looks: say so, and go on.
        say(String(e))
      }
    }
  }
  look()
  const timer = setInterval(() => {
    try {
      look()
      trouble = ''
    } catch (e) {
      if (String(e) !== trouble) say((trouble = String(e)))
    }
  }, LOOK)
  return () => clearInterval(timer)
}

/** Runs a command to its end, and gives its exit code. What stops this process stops the command. */
export function runBeside(command: string[], cwd: string): Promise<number> {
  return new Promise((done, fail) => {
    // On Windows a package's command is a .cmd, which only a shell runs.
    const child = spawn(command[0], command.slice(1), {
      cwd,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    const pass = (signal: NodeJS.Signals) => void child.kill(signal)
    // Control-C reaches the command by itself, and one sent only to us doesn't: pass it on if the
    // command is still there after a while. Twice may stop it before it has cleaned up.
    process.on('SIGINT', () => {
      setTimeout(() => child.kill('SIGINT'), INTERRUPT).unref()
    })
    process.on('SIGTERM', pass)
    process.on('SIGHUP', pass)
    child.on('error', fail)
    child.on('exit', (code, signal) => done(code ?? (signal ? 1 : 0)))
  })
}
