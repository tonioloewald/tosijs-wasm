<!--{"title": "Making it faster", "order": 25, "description": "How we make a slow function fast: a check first, then a better method in JavaScript, then a kernel if enough is left, and times that can be trusted."}-->

# Making it faster

This is how we deal with a function that is too slow. A kernel is the fourth step. Often the function is fast enough before we
get there, and that is just as good a result. [Worked examples](https://wasm.tosijs.net/worked-examples/) shows it done four times.

## 1. Say what may not change

Write the check before you touch anything. Keep the old function and compare the new one with it:

- **On real data**, and on data it will meet one day: larger, rotated, scaled, empty, with a `NaN` in it, or with two answers that are
  equally good.
- **To the last bit if you can.** If not, say how far off it may be, in the units of the problem: "0.02 mm", not
  "about the same".
- **See it fail.** Break the new function on purpose. A check that has never failed may not be checking.

In the garment we worked on, ties turned out to matter. Two triangles were exactly the same distance away, and the choice between
them decided how the cloth moved. Only a check to the last bit showed it.

## 2. Find where the time goes

Profile it, in the browser that will run it. Then ask of the slowest part, in this order:

- **Is it done more than once?** In heat binding, the same matrix was solved from scratch for every bone.
- **Is its result used?** Half the lines of sight were never looked at again.
- **Can the last answer help with the next?** Points that follow each other are usually neighbours. Measure this one: it
  sounds better than [it was for us](https://wasm.tosijs.net/worked-examples/#garment-binding-430-ms-to-10).
- **Can a cheap question rule it out first?**

One good answer here can be worth more than all that follows. In heat binding a kernel made the old method 22 times faster, and
one answer to the first question beat it, in JavaScript.

## 3. Write the best JavaScript you can

Now make what is left easy for the machine:

- **Allocate nothing in the loop.** No strings for keys, no `Map` of small things, no `[x, y, z]` for each point.
- **Put numbers in typed arrays**, in the order in which they are read.
- **Get rid of unpredictable branches.** `list[k] = i; k += +(x < limit)` has no `if` for the processor to guess wrong. [An `atan2` without one](https://wasm.tosijs.net/math/#in-javascript-faster-sines-and-angles-and-tables) takes 2.3 ns instead of 10. If a test nearly
  always goes the same way, leave it alone. Measure it the way it will be called: the browser
  [can put the branch back](https://wasm.tosijs.net/worked-examples/#which-are-under-the-limit).
- **Mind the first call.** This kind of function is often called only once, and code that hasn't run yet is slow. Building
  everything in advance can cost more than it saves.

**If it is fast enough, stop.** You have less code than with a kernel, there is nothing to build, and it runs everywhere.

## 4. A kernel, if enough is left

**A kernel is likely to pay when:**

- it does a lot of arithmetic for each number it reads
- it does the same thing all along an array
- its data can stay in the kernel's memory from one call to the next
- single precision is enough, so that it can take four at a time

**It probably isn't worth it when:**

- the work is mostly strings, objects, or a callback for each element
- lots of data has to be copied in for very little arithmetic
- it already takes well under a millisecond, and isn't called in a loop
- nobody has looked for a better method in JavaScript yet

**Memory first.** On one search, leaving the table in the kernel's memory made it five times faster, with the same
kernel. Use [`space`](https://wasm.tosijs.net/kernels/#memory) before you tune anything.

**Bring the whole loop in.** One call for ten thousand rows, not ten thousand calls.

**Search in singles, decide in doubles.** Four singles take as long as one double. Use them to rule out all but a few candidates,
with a margin for rounding, and let the old arithmetic choose between those. That is how a kernel can give the same
answer to the last bit.

**Keep the JavaScript.** It is what the kernel is [checked against](https://wasm.tosijs.net/kernels/#checked-against-javascript), and it runs where a page's security policy
forbids WebAssembly.

## 5. Measure it so you can trust the result

- **Against the best JavaScript, not against what was there.** A kernel that is 70 times faster than the old function and twice
  as fast as a good one is worth 2. Look for a better one again when you think you have it: for that kernel we said 6 for a while.
- **In a real browser**, with copies in and out counted, and loading too.
- **The first call and a later one, separately.** The first can take twice as long, and only you know which one your users wait
  for.
- **A new browser for each sample**, with the versions taking turns, and the median of ten or more. Then whatever else the machine is
  doing affects them all equally.
- **Say what you measured it on:** the machine, the browser, the sizes, how many samples, and what you didn't try.
- **Write down what didn't help**, so that the next person doesn't have to find out again.

A page's clock is coarse, so repeat a short call until it takes some milliseconds.
**Use at least 65,000 different numbers** when the code has an `if`. A processor learns the way through a short list that it meets again and again: an
`atan2` with three of them took 2.5 ns a number on the same 4,096, and 10 on 65,536.

## How we do it to our own compiler

When a kernel is slower than its counterpart in AssemblyScript, we want to know whether to blame the kernel or our compiler:

1. Run our module through [Binaryen](https://github.com/WebAssembly/binaryen), the optimizer AssemblyScript uses, and time it again. If nothing changes, it is the kernel's
   method.
2. If it does get faster, leave out one of Binaryen's passes at a time. When the kernel is slow again, that pass is
   the one doing what we should have done.
3. If it is a small thing, do it in our compiler, and time the kernel again.

That is how we found that we turned every `? :` into a branch, even in `n += near ? 1 : 0`, which had been written that way to avoid one.
The fix was a few lines, and took 18% off a search. We don't ship Binaryen: it is 93 MB, and made our most important kernel slower.

We were also wrong along the way. We blamed a slow first call on loading, when most of it was code that Chrome hadn't optimized
yet. And we expected two new operations to make a kernel faster, and they made no difference. We found out both times by
measuring one thing at a time.
