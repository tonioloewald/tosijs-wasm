# Nine agents make one function faster

2026-12-30, board #6164. tosijs-wasm 0.2.0 and AssemblyScript 0.28.21.

## In brief

- **All nine were right**, on six sets of data that they never saw.
- **AssemblyScript's three were the fastest**, about 1.4 times faster than ours. For our best one, most of that was a flaw in our
  compiler. With it fixed, later calls are level, and the first call is still 2 to 3 ms behind.
- **Plain JavaScript took off nearly everything**: from 1,682 ms to 25, where a kernel gets to 10 to 19.
- **Neither tool was easier**, by time or by how much was written.
- **It doesn't show that hard work favours the smaller tool**, which was the guess. Three runs each are few.

## How it was run

- **The task:** `bindGarment` from tosijs-3d (public), which finds the nearest triangle of a body for each point of a garment. "Make it as
  fast as you can. The answers must stay the same." Nothing said that a tool had to be used.
- **Agents:** nine of `claude-opus-5-6`, fresh, each in a folder of its own that it couldn't leave, without the web. Three had tosijs-wasm
  installed with its guide, three AssemblyScript with pages of its documentation, three nothing.
- **Judged** on six sets of data they didn't have: another body, a larger one, a finer one, a coarse one, loose clothes, and broken input. A
  version made wrong on purpose was caught.
- **Timed** in headless Chrome on an M5 Max that was **busy** (load 11 to 28). Every sample is a new browser, the versions taking turns.
  Medians of 10 or 11 for 15,292 points on 11,671 vertices, and of 5 or 6 for 43,272 on 46,635. Loading counts in the first call.

## Results

First call with loading / sixth call, in ms.

| | 15,292 points | 43,272 points | minified | gzipped | minutes | tokens written |
| --- | --- | --- | --- | --- | --- | --- |
| before | 1,682 / 1,668, one sample | | 2.6 kB | 1.3 | | |
| no tool 1, JavaScript | 24.9 / 18.1 | 78.8 / 70.7 | 6.0 | 3.0 | 15 | 62k |
| no tool 2, **WebAssembly assembled by hand** | 13.0 / 9.1 | 47.0 / 34.8 | 18.2 | 8.1 | 21 | 113k |
| no tool 3, JavaScript | 28.6 / 20.9 | 99.4 / 85.7 | 6.6 | 3.3 | 11 | 54k |
| tosijs-wasm 1 | 16.9 / 10.2 | 53.1 / 37.6 | 37.1 | 15.5 | 23 | 113k |
| tosijs-wasm 2 | 15.6 / 8.8 | 44.2 / 32.0 | 39.4 | 16.5 | 18 | 89k |
| tosijs-wasm 3 | 19.3 / 13.4 | 59.4 / 49.4 | 28.4 | 12.7 | 24 | 131k |
| AssemblyScript 1 | 11.4 / 7.3 | 33.3 / 26.2 | 20.6 | 9.8 | 24 | 119k |
| AssemblyScript 2 | 12.5 / 7.9 | 35.5 / 28.9 | 20.6 | 8.8 | 26 | 111k |
| AssemblyScript 3 | 10.5 / 7.6 | 33.6 / 28.1 | 19.9 | 9.1 | 21 | 88k |

Seven are the same as the original to the last bit, all of ours among them. AssemblyScript 2 and no tool 2 are not quite.

## Method or compiler?

We ran our modules through Binaryen, which AssemblyScript uses, and then left out one of its passes at a time.

- **It was the compiler, for our best one.** We made a branch of every `? :`, also where the agent had written `n += near ? 1 : 0` to avoid
  one. Fixed after 0.2.0.
- **It was the method, for our slowest one.** Binaryen does nothing for it.

The same kernels, built again with the fix and timed together with AssemblyScript's (15,292 points, medians of 14 or 15):

| | before the fix | after it |
| --- | --- | --- |
| tosijs-wasm 1 | 14.3 / 9.3 | 12.8 / 8.3 |
| tosijs-wasm 2 | 13.6 / 7.9 | 12.2 / 6.5 |
| tosijs-wasm 3 | 17.1 / 12.2 | 16.6 / 12.2 |
| AssemblyScript 1 | 9.8 / 6.6 | |
| AssemblyScript 3 | 9.5 / 7.0 | |

**The first call.** Loading takes 1.1 ms, of which compiling the WebAssembly is 0.2. More goes to code that Chrome hasn't optimised yet: told to
optimise everything beforehand, it brings the difference from 2.3 ms to 1.1.

**Two operations that only AssemblyScript had** (a mask as a number, and finding a bit in it) looked like a reason too. We added them, used them in
our best kernel, and it was no faster.

## What each did

All nine replaced the grid with a tree of boxes. All six with a tool look in singles, four at a time, and settle what is left in doubles with
the old arithmetic. AssemblyScript's three take 8 to 16 neighbouring points down the tree together. Of ours only the third does.

## What to know before you quote it

- One task, three runs each, one model, one machine, one browser.
- **Ours had 0.2.0 from npm, not the version in the repository**, which by then took two things they were refused: vectors in a function
  that isn't exported, and `xs[i]++`.
- In the first round two agents used the same folder in `/tmp` by accident, and one deleted it while the other worked. Their logs show that
  neither saw the other's code.
- The times are from a busy machine. The order held in each session; the milliseconds moved by 10 to 20%.

The best kernel of each kind is attached to board card #6164.
