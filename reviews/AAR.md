# After-action reports

Facts only, newest first. The why is asked when the reports of several releases are read together.

## 0.4.0 — 2027-01-01

- Went well: every quick function was tried on every single there is before it was written down. An outside list of suggestions was measured one by one: two of four were worth taking.
- Didn't: the review found four majors, and two were sentences of ours that weren't true. "However long the vectors" had been measured only on short ones. A "fix" in this release made a constant wrap without a word.
- Surprised: with tables, plain JavaScript beats our own exact `pow4`, so the "best JavaScript" on our page wasn't. And `toThrow('text')` passes on any WebAssembly trap, because the engine puts the source line in its message: a new test stayed green with the code broken, twice.
- Friction: an Android emulator of another project took 13 cores during the measurements, so they were all taken again. GitHub refuses a site published from a tag, so that is a step by hand.
- Cycle: one review, no second

## 0.3.0 — 2027-01-01

- Went well: 59 kernels compiled by the old and the new version came out the same, so nobody has to write anything again. The packed version was tried with a second package before the tag.
- Didn't: a module could be written without the memory it needed. Fifteen deliberate breaks and 351 tests missed it; the review's correctness lens found it. The logo went live without a checklist.
- Surprised: a kernel named like an operation had given wrong numbers since 0.1.0, and nobody had noticed.
- Friction: this machine isn't signed in to npm, so nothing here knows when a staged version can be approved. Node 20 isn't here either, so the lowest version in `engines` wasn't run.
- Cycle: none
