# Architecture — tape-six-fast-check

A single-module plugin connecting two stable public APIs: tape-six's tester extension point and fast-check's property runner. No build step, no runtime dependencies of its own.

## Layout

```
index.js       # implementation: t.prop, t.scheduler, registration, swarm()
index.d.ts     # types + docs, incl. the tape-six Tester interface augmentation
skills/        # the write-properties Agent Skill, shipped through npm
tests/         # tape-six test suite (fast-check is the subject and a devDep)
wiki/          # GitHub wiki (submodule): guides and release notes
```

## Data flow

```
t.prop(arbitraries, predicate, options?, msg?)
  │  validate args (TypeError), split msg out of the options slot
  │  marker = new Error()            — captured in the method's own frame
  ▼
fc.asyncProperty(...arbitraries, predicate)
  ▼
await fc.assert(property, {...params, noDefaultPlugins: true, plugins: [...yours, collector]})
  │  collector's onAllRunsComplete keeps the structured RunDetails, no text parsing
  ▼
Tester.reportAssertion({ok: !failed, message, marker, operator,
                        expected?, actual?})
  ▼
returns RunDetails to the caller
```

`t.scheduler(body, options?, msg?)` follows the same path with the property fixed to `fc.asyncProperty(fc.scheduler(act && {act}), body)` — the `act` key is split out of the options bag for `fc.scheduler`; the rest goes to `fc.assert`.

## Key decisions

- **One aggregate assertion per call.** A property run is one logical check no matter how many cases fast-check executes. Success reports a lean counted pass; failure reports `expected: true` and a structured `actual`: `{counterexample, counterexampleText, seed, path, numRuns, numSkips, numShrinks, error}` — read from `RunDetails`, so it survives any fast-check message rewording. `counterexampleText` is `fc.stringify()` over the structured counterexample, for values a reporter can't print, such as a function from `fc.gen()`. Parsing report text is banned (the tape-six family "events stay uniform" rule).
- **Marker in the method's own frame.** tape-six resolves an assertion's location as `stackList[markerIndex]` (default `1`) of the marker's stack — frame 0 is the method that created it, frame 1 its caller. Each public method creates its own marker so frame 1 is always the user's call site; a shared helper creating the marker would shift the location into this plugin.
- **`fc.assert` with a collector plugin.** fast-check 5 removed `fc.check()`. A plugin whose `onAllRunsComplete` keeps the run details replaces it on 4.11 and 5 alike, with `noDefaultPlugins` turning off fast-check's own throwing reporter. A user's plugin can fail a run by throwing, so a rejection after the details arrive is a failed assertion, and one before them is rethrown.
- **Always `fc.asyncProperty`, with the predicate unwrapped.** It accepts sync and async predicates in both majors: 5 deprecates it as an alias of `property`, which is synchronous in 4. An async wrapper would hide a synchronous predicate from fast-check 5, and `fc.timeout` would then miss a slow one.
- **Predicate contract (v1): `true` or nothing passes.** Throwing, or returning anything else, fails, as fast-check itself rules. `t.*` assertions inside a predicate would re-report on every run (up to `numRuns`), so they are unsupported; a scoped sub-tester that materializes only the shrunk failing run is a possible later refinement.
- **Peers, not dependencies.** The consumer's project owns the tape-six and fast-check versions; the plugin declares `tape-six ^1.16.0` (`registerTesterMethod`, `reportAssertion`, `Tester`-as-interface) and `fast-check ^4.11.0 || ^5.0.0` (`noDefaultPlugins`, which 4.11.0 added, and the `RunDetails` shape).
- **`swarm()` mixes two distributions.** Nine runs in ten draw a weight per arbitrary, zero or 1 to 100, and one in ten keeps equal weights. Drawn weights alone almost never use ten arbitraries at once, and equal weights alone almost never let one operation dominate. The weights come first through `chain`, so fast-check shrinks and replays them with the values.
- **Side-effect registration.** Importing the module installs both methods via `registerTesterMethod`, which throws loudly on a conflicting name — collisions must surface, not be silently renamed around.

## Boundaries

- tape-six surface used: `registerTesterMethod` (from `tape-six/Tester.js`) and `Tester.reportAssertion`. Nothing else.
- fast-check surface used: `asyncProperty`, `assert` with `noDefaultPlugins` and `plugins`, `scheduler`, `stringify`, `oneof`, `tuple`, `constant`, and `integer`, and the `RunDetails` fields `failed`, `counterexample`, `counterexamplePath`, `seed`, `numRuns`, `numSkips`, `numShrinks`, `errorInstance`.
- The module's one **runtime export** is `swarm`; `index.d.ts` also exports helper types (`ArbitraryTuple`, `PropPredicate`, `SchedulerBody`, `SchedulerOptions`) and augments `tape-six`'s `Tester`.
