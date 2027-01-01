# CLAUDE.md

Guidance for agents (and people) working in this repo. Read `AGENTS.md` for the shared ecosystem
practices; this file wins where they differ.

## What this is

**tosijs-wasm** lets somebody write a kernel beside the TypeScript that uses it and get WebAssembly with
SIMD, without a toolchain. The compiler was part of
[tjs-lang](https://github.com/tonioloewald/tjs-lang), and moved here on 2026-12-28 as part of the plan
to make TypeScript better instead of replacing it (board card [#5962](https://virta.tosijs.net/?5962)).

**Card [#5964](https://virta.tosijs.net/?5964) is the work**: what it must do, from the people who will
use it, and when it is done. Read all of it, comments included, before you start. Nobody is blocked on
this package, so there is time to get the shape right.

## Where it stands

| | |
| --- | --- |
| Kernels to bytes (`src/compiler.ts`) | Works. From tjs-lang almost as it was |
| Bytes to a `.ts` module (`src/module.ts`) | Works |
| Memory: given back, its size chosen, copied only where needed | Works (`src/memory.test.ts`) |
| Reading a file of kernels, `x.kernels.ts` (`src/read.ts`), with its types (`src/kernel.ts`) | Works |
| Kernels from other files and packages (`src/open.ts`, linked in `src/read.ts`) | Works (`src/import.test.ts`) |
| The library, for kernels to import: sine, cosine, exp, log, power (`src/math.kernels.ts`, [docs/math.md](docs/math.md)) | Works. Checked against 320-bit arithmetic in `src/math.test.ts` |
| and linear algebra (`src/linalg.kernels.ts`, [docs/linear-algebra.md](docs/linear-algebra.md)) | Works |
| The command that writes `x.wasm.ts` beside it (`src/command.ts`) | Works |
| `--watch`, alone or beside a dev server (`src/watch.ts`) | Works |
| Checking a kernel against its JavaScript version (`Checked`, and `src/check.ts` for a test) | Works |
| The language: `docs/kernels.md`, run against JavaScript in `src/language.test.ts` | Works |

`src/kernels.probe.ts` reads tjs-lang's `wasm function` notation so that the tests can run real kernels.
It is for the tests: don't ship it.

## Decided by the owner

**A kernel is written in a file of its own**, `nearest.kernels.ts`, where every function is a kernel
([#6031](https://virta.tosijs.net/?6031), 2026-12-29). `tsc` and an editor accept it with only the types from
`tosijs-wasm/kernel`, and nothing of ours is left in what a library ships.

## Rules that are decided

1. **What it can't do it refuses by name, when the kernel is compiled.** Never a wrong number, never a
   quiet fallback to JavaScript. Every wrong answer found so far came from guessing.
2. **`f64` means what JavaScript means**, to the last bit. `i32` has WebAssembly's meaning, and the
   documentation says so.
3. **What it writes imports nothing** and passes `tsc` at its strictest, because a library commits it
   and emits it with `tsc`, file by file. A bundler plugin is at most an extra.
4. **Memory before the compiler.** On one search, the same kernel was five times faster once the table
   stayed in the kernels' memory.
5. **A kernel names the JavaScript it is checked against, and how close it must be.** The fast version
   is often another algorithm, so its own body is not the check.
6. **Correct beats fast, and breaking towards correct is fine.** Say BREAKING.

Measure against the best JavaScript, not against what is there. tosijs-3d's first case for this package
was a kernel 22 times faster than its solver; a better method in plain JavaScript then beat the kernel.

## Working on it

- **A bug gets a failing test first.** A kernel's answer is compared with the JavaScript it stands for
  (`src/corpus.test.ts`, `src/meaning.test.ts`), not with a number worked out by hand.
- **Break it on purpose.** When you add a test, change the code so that it should fail, and see it fail.
- `src/corpus/` holds real kernels: tosijs-3d's and the vector maths. `nearest` is the one #5964 is
  judged by, and its test already asks for the 0.02 mm.
- A kernel that writes WebAssembly the engine refuses is always our bug. `compileKernels` checks every
  module and blames the kernel.
- **No timing in the tests.** Measure in a real browser, with copies counted, and say on what.

## Commands

```sh
bun test                    # about ten seconds
bun run typecheck
bun run format              # prettier; format:check only looks
bun run build               # dist/
bun start                   # the site, served; `bun run site` only builds it
```

A pre-commit hook runs all but the build. Never bypass it with `--no-verify`.

## Releasing

`.github/workflows/publish.yml` is the ecosystem's shared one, copied unchanged. Push the tag, then
`gh workflow run publish.yml -f tag=v1.2.3`: it stages the version, and the owner approves it on npm.
npm trusts that workflow (set up 2026-12-29, with 0.1.0). Try it first with `-f tag=main -f dry_run=true`.

Work is tracked on the **Virta board**, project `tosijs-wasm`. Name a card to a person as
[#n](https://virta.tosijs.net/?n); commit subjects keep `(board #n)`.

## The site

https://wasm.tosijs.net, built by tosijs-ui from the README, `docs/` and `site.config.ts` into `site/`
(not `docs/`, which is a source). `bun start` serves it. `.github/workflows/pages.yml` publishes it on a
release tag, or by hand: `gh workflow run pages.yml`.

- A `js` fence in `docs/` **runs** in the page. Use `typescript` for code that is only shown.
- An example shows its kernel against **the best JavaScript we can write** for the job, with both times.
  `src/examples.test.ts` runs the two against each other.
- `bun start` needs a local certificate once: `bunx tosijs-dev-certs`. It writes `tls/`, a private key
  that is never committed.
- `bunx tosijs-tunnel`, in the background beside `bun start`, puts the dev server at
  https://wasm.edit.dev.tosijs.net so that the owner can answer a checklist from a phone. It is locked;
  `bunx tosijs-tunnel --link` prints a link that opens it for five minutes.
- Look at an example at a phone's width too. Its frame is 320 pixels high and cuts off the rest.
- Hand a feature or a fix a person has to judge to the owner as a test checklist
  (`bunx tosijs-checklist post`), and wait for it as for CI.
