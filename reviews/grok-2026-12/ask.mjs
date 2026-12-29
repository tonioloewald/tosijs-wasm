// bun ask.mjs <round>: round 1 asks all; later rounds ask again about what failed in the round before
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
const G = import.meta.dir,
  round = Number(process.argv[2]),
  only = process.argv[3]
const SCHEMA = JSON.stringify({
  type: 'object',
  properties: {
    kernel: {
      type: 'string',
      description: 'the whole text of the kernel file',
    },
    solution: { type: 'string', description: 'the whole text of solution.js' },
  },
  required: ['kernel', 'solution'],
  additionalProperties: false,
})
const read = (f) => readFileSync(G + '/' + f, 'utf8')
const docs = {
  a: read('show/a/docs-1.md'),
  b: read('show/b/docs-1.md') + read('show/b/docs-2.md'),
}
const jobs = []
if (round === 1)
  for (const t of ['a', 'b'])
    for (const id of ['search', 'blur', 'hash', 'squares'])
      for (const m of ['opus', 'haiku'])
        for (let n = 1; n <= 5; n++) jobs.push({ name: `${t}-${id}-${m}-${n}` })
else
  for (const r of JSON.parse(read(`answers/r${round - 1}/results.json`)))
    if (r.outcome !== 'right') jobs.push(r)
const hash = (s) => Bun.hash(s)
jobs.sort((x, y) => (hash(x.name) < hash(y.name) ? -1 : 1))
const HOW = {
  refused: 'It did not build. This is what the command printed:',
  wrong: 'It built and ran, and an answer was wrong:',
  throws: 'It built, and threw when it ran:',
  hangs: 'It built, and did not finish in a minute.',
}
async function ask(j) {
  const dir = `${G}/answers/r${round}/${j.name}`
  if (existsSync(dir + '/solution.js')) return
  const [t, id, m] = j.name.split('-')
  let p = `Answer from this message alone.\n\n${read(
    `show/${t}/task-${id}.md`
  )}\n# The documentation\n\n${docs[t]}`
  if (round > 1) {
    const was = `answers/r${round - 1}/${j.name}/`
    p += `\n\n# Your last attempt\n\nThe kernel file:\n\n\`\`\`\n${read(
      was + 'kernel.txt'
    )}\n\`\`\`\n\n\`solution.js\`:\n\n\`\`\`\n${read(
      was + 'solution.js'
    )}\n\`\`\`\n\n${HOW[j.outcome]}\n\n\`\`\`\n${
      j.what ?? ''
    }\n\`\`\`\n\nPut it right. Give the whole text of both files again.`
  }
  for (let k = 0; k < 3; k++) {
    const q = Bun.spawn(
      [
        'claude',
        '-p',
        '--model',
        m,
        '--setting-sources',
        '',
        '--strict-mcp-config',
        '--tools',
        '',
        '--disable-slash-commands',
        '--no-session-persistence',
        '--system-prompt',
        'You are an expert programmer.',
        '--output-format',
        'json',
        '--json-schema',
        SCHEMA,
      ],
      {
        cwd: G + '/empty',
        stdin: new Blob([p]),
        stdout: 'pipe',
        stderr: 'pipe',
      }
    )
    const o = await new Response(q.stdout).text()
    await q.exited
    try {
      const r = JSON.parse(o),
        a = r.structured_output
      if (!a?.kernel)
        throw new Error((r.result ?? r.subtype ?? '').slice(0, 200))
      mkdirSync(dir, { recursive: true })
      writeFileSync(dir + '/kernel.txt', a.kernel)
      writeFileSync(dir + '/solution.js', a.solution)
      writeFileSync(
        dir + '/usage.json',
        JSON.stringify({
          models: Object.keys(r.modelUsage),
          ms: r.duration_ms,
          out: r.usage.output_tokens,
          usd: r.total_cost_usd,
          tries: k + 1,
        })
      )
      console.log(j.name, 'ok', Math.round(r.duration_ms / 1000) + 's')
      return
    } catch (e) {
      console.log(j.name, 'try', k + 1, 'failed:', String(e).slice(0, 200))
      await Bun.sleep(5000)
    }
  }
}
let list = only ? jobs.filter((j) => j.name.includes(only)) : jobs,
  i = 0
await Promise.all(
  Array.from({ length: 10 }, async () => {
    while (i < list.length) await ask(list[i++])
  })
)
console.log('done', list.length)
