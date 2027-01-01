<!--{"title": "Testing it on agents", "order": 35, "description": "How we find out whether tosijs-wasm can be understood: fresh agents, only the guide, tasks with a right answer, and every failure taken as ours."}-->

# Testing it on agents

Most code is now written by agents, and that will only become more true. So agents have to be able to use tosijs-wasm, and they are also a
good stand-in for people: an agent that has never seen a library reads what is there and does what it says. We give them ours, see where
they go wrong, and treat that as our fault. The word for what we are after is *grokkability*: can you get it from what is in
front of you?

## What we want to know

- **Is it right the first time**, from the guide alone?
- **If not, does it say so?** A refusal that names the problem costs a minute. A wrong number that nobody notices may cost a week.
- **Does the message lead to the repair?**
- **Was it worth having?** Would the work have gone just as well without it?

## How a round goes

1. **Choose tasks with a right answer**, given as plain JavaScript. The computer judges, on data the agent didn't see.
2. **Try the judge first.** A known good answer must pass, and answers broken on purpose must fail. One of our eight broken answers got
   through, so we know what that judge can miss.
3. **Give a fresh agent the task and the guide.** Nothing of our conversation, no hints, and none of our own words for things.
4. **Use more than one model**, a large and a small one, and several agents of each. One is an anecdote.
5. **Do the same with something established**, with its own documentation. We use AssemblyScript. It keeps us honest, and shows
   whether a task was simply hard.
6. **When it fails, give it the real message and nothing else**, up to twice.
7. **Count** how many were right the first time, how many after a repair, and how many were wrong without anybody being told. Also how
   many tokens each took, and how fast the result runs.

**We write our guess down before the round.** We guessed that AssemblyScript would give more wrong numbers that nobody noticed. There were none
on either side, so the round didn't show it, and we say so.

## Every failure is ours

Each one has to be fixed in one of three ways, in this order of preference: the language does what they expected, the message says
what to write instead, or the guide explains it.

| What an agent wrote | What was wrong | What we did |
| --- | --- | --- |
| `Math.min(4, n - 1) % 3` | refused, though the guide said it counted as whole | the language takes it |
| `h ^= h >>> 16` | refused, as the guide said. Two of ten wrote it anyway | the language takes it |
| `data.length` | the message named neither the array nor a way out | the message says to take it as a parameter |
| `1 / 0`, or a very large number, in place of `Infinity` | `Infinity` was refused, and the guide didn't say so | the language takes `Infinity` |
| a kernel called `start` | our module used that name itself | our own names start with a `$` |

**When several agents write the same thing that doesn't exist, it probably should.** Two agents wrote `^=` wherever the
JavaScript they were given had it.

**Then try new agents.** Three groups got the same exercises again, with the fixes and a guide that shows them: 29 of 30 answers
were right, where it had been 12 of 15. That could be chance. So we also gave those thirty answers to the version before the fixes,
and it refused 22 of them: they used what it didn't have, and the new guide teaches.

## A harder round

Small exercises have been published many times over, for AssemblyScript too. So the next round was a real function from
[tosijs-3d](https://3d.tosijs.net), and one line of instruction: make this faster, and keep the answers the same. Nine agents: three had
tosijs-wasm to hand, three AssemblyScript, and three nothing. Nobody was told to use a tool.

- **All nine got it right**, on bodies and garments they never saw.
- **All six who had a tool used it**, for the part that was worth it, and left the rest in TypeScript.
- **One of the three without a tool assembled WebAssembly by hand.** The other two wrote JavaScript that was some sixty times faster than what
  was there.
- **Each left notes** on what it tried and dropped. Those are worth as much as the times.

The first of those became [a worked example](https://wasm.tosijs.net/worked-examples/#garment-binding-430-ms-to-10).

## What it has shown, and what not

- **We are not easier than AssemblyScript, as far as we can show.** On the small tasks it was right 40 times of 40, and we were 37. On the
  hard one both were right each time, in about the same time and with about the same number of tokens.
- **Models have read years of AssemblyScript, and nothing of ours.** A 15 kB guide (it is longer now) made up for that, which we think is the
  most useful result.
- **Nobody has had a wrong number from it.** All failures so far were refusals, by name.
- **Three runs of a hard task are few.** They say what can happen, not how often.

The rounds in full, where we lose included: [small tasks](https://github.com/tonioloewald/tosijs-wasm/blob/main/reviews/grok-2026-12.md) and
[the garment](https://github.com/tonioloewald/tosijs-wasm/blob/main/reviews/garment-2026-12.md).

## What it has taught us

- **What behaves differently should look different.** That is Bruce Tognazzini's rule. A whole number that wraps round has
  its own type, `i32`, and a fraction is never dropped silently.
- **Refuse by name, and say what to write instead.** An agent does what the message says. So does a person in a hurry.
- **Let JavaScript be JavaScript.** Every place where a kernel differs is one more thing to learn, and to forget.
- **A short guide that is true beats a long one.** We run ours: the kernels in it are compiled, and what it says is missing is
  tested to be refused.

## Doing it for your own library

Start with one task, three fresh agents and your README. Give them no help. Read what they wrote before you check whether it
worked: if they all guessed the same thing, your library may be the one that is wrong.
