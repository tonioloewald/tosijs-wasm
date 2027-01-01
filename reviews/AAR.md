# After-action reports

Facts only, newest first. The why is asked when the reports of several releases are read together.

## 0.3.0 — 2027-01-01

- Went well: 59 kernels compiled by the old and the new version came out the same, so nobody has to write anything again. The packed version was tried with a second package before the tag.
- Didn't: a module could be written without the memory it needed. Fifteen deliberate breaks and 351 tests missed it; the review's correctness lens found it. The logo went live without a checklist.
- Surprised: a kernel named like an operation had given wrong numbers since 0.1.0, and nobody had noticed.
- Friction: this machine isn't signed in to npm, so nothing here knows when a staged version can be approved. Node 20 isn't here either, so the lowest version in `engines` wasn't run.
- Cycle: none
