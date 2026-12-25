---
name: write-properties
description: Writes property-based tests and race-condition tests with tape-six-fast-check, the plugin that adds t.prop() and t.scheduler() to tape-six. Use when asked for property-based, generative, randomized, or fuzz tests in a project that uses tape-six; when testing a parser, codec, sort, cache, queue, or other code with many possible inputs or interleavings; or when reading, replaying, or fixing a failed t.prop or t.scheduler assertion.
---

# Write property tests

A property states what holds for every input. fast-check generates the inputs and shrinks a failure
to a small counterexample; `tape-six-fast-check` reports each property as one tape-six assertion.

The full API is in `node_modules/tape-six-fast-check/llms-full.txt`.

## The form

```js
import test from 'tape-six';
import * as fc from 'fast-check';
import assert from 'node:assert/strict';
import 'tape-six-fast-check';

test('JSON round trip', async t => {
  await t.prop(
    [fc.jsonValue()],
    value => {
      const text = JSON.stringify(value);
      assert.equal(JSON.stringify(JSON.parse(text)), text);
    },
    'parse(stringify(x)) gives x back'
  );
});
```

- `t.prop(arbitraries, predicate, options?, msg?)`: the first argument is an array, with one
  generator per predicate argument.
- **The predicate passes when it returns `true` or nothing.** Anything else fails, so write
  `a.length > 0`, not `a.length`.
- To compare structures, throw from `node:assert/strict`: its diff reaches the report. Never call
  `t.*` inside the predicate, which runs up to `numRuns` times (100 by default).
- fast-check 5 passes the predicate one more argument, `{signal}`, after its values. For a function
  with optional, default, or rest parameters, write `s => isValid(s)`: `isValid` alone would take
  that object as its option.
- Always `await` the call.

Check the installed fast-check version. Version 5 differs from what you may remember:

| Before                                                       | In version 5                                                  |
| ------------------------------------------------------------ | ------------------------------------------------------------- |
| `import fc from 'fast-check'`                                | `import * as fc from 'fast-check'`                            |
| `fc.check(…)`                                                | removed; `t.prop()` returns the run details                   |
| `{timeout: 1000}`, `{skipEqualValues: true}`                 | `{plugins: [fc.timeout(1000), fc.skipEqualValues()]}`         |
| `fc.sample(arb, 10)`                                         | `await fc.sample(arb, {numRuns: 10})`                         |
| `fc.unicodeString()`, `fc.hexaString()`, `fc.stringOf(unit)` | `fc.string({unit: 'grapheme'})`, or `unit` set to a generator |

## Steps

### 1. Choose the property

Take it from the documentation or the stated contract. A property read off the implementation
certifies its bugs. Look for one of these:

- **Round trip:** `decode(encode(x))` equals `x`.
- **Reference:** a fast version agrees with a slow, obvious one.
- **Every output:** the result is sorted and holds the same elements as the input.
- **Never:** no input makes it throw an undocumented error, exceed a bound, or change its argument.
- **Relation:** a known change to the input changes the output in a known way, such as adding a
  filter never adding results.

Prefer two simple properties to one that repeats the algorithm. When the expected value can only be
computed by the code under test, write example tests instead.

### 2. Aim the generators

Defaults are small and spread wide, so they miss common bugs. Shape them to the code.

**`maxLength` doesn't make inputs long.** Arrays, strings, and command sequences stop at 10 items
until you set `size` or `minLength`:

```js
fc.array(fc.nat(), {maxLength: 5000}); // wrong: never more than 10 items
fc.array(fc.nat(), {size: 'medium'}); // up to 100; 'large' goes to 1,000
fc.commands(list, {maxCommands: 200}); // wrong: never more than 10 commands
fc.commands(list, {size: 'medium'}); // up to 100
```

When the code stores, buffers, splits, or evicts items, use a longer size. Then aim the values:

- **Different operations in each run.** With a fixed `fc.oneof()`, operations that undo each other keep
  the state small. `swarm()` favors different ones in each run, and so reaches a long queue or a deep
  stack:

  ```js
  import {swarm} from 'tape-six-fast-check';

  const operations = swarm([push, shift, clear], op => fc.array(op, {size: 'medium'}));
  ```

- **Collisions.** `fc.array(fc.integer())` rarely holds a duplicate. For code about equal keys,
  ties, or cache hits, narrow the range: `fc.array(fc.nat({max: 5}))`.
- **Boundaries in the code.** Mix the code's own limits into the wide range:

  ```js
  const powersMinusOne = fc.nat({max: 31}).map(k => 2 ** k - 1);
  const size = fc.oneof(fc.nat(), powersMinusOne, fc.constantFrom(4095, 4096, 4097));
  ```

- **Text.** `fc.string()` is printable ASCII. Use `{unit: 'grapheme'}` for real text and
  `{unit: 'binary'}` for any code point.
- **Odd values.** `fc.double()` includes `NaN`, infinities, and `-0`; `fc.date()` includes invalid
  dates. Turn them off (`noNaN`, `noDefaultInfinity`, `noInvalidDate`) only when the contract
  excludes them.
- **Objects.** Half of what `fc.dictionary()` and `fc.record()` make has a null prototype, so a strict
  comparison with a plain object fails. Pass `{noNullPrototype: true}` unless the contract covers such
  objects. Generated keys can be `valueOf`, `toString`, or `__proto__`: look a key up with
  `Object.hasOwn(object, key)`, since `key in object` also finds inherited names.
- **Valid by construction.** Build valid inputs with `map` and `chain`. `fc.pre(condition)` skips
  an input, and too many skips fail the run.

  ```js
  const sorted = fc.array(fc.integer()).map(a => a.sort((x, y) => x - y));
  const withIndex = fc
    .array(fc.nat(), {minLength: 1})
    .chain(a => fc.tuple(fc.constant(a), fc.nat({max: a.length - 1})));
  ```

- **Known cases.** `{examples: [[7, 'x']]}` runs those inputs first.

When small inputs can be enumerated, also check all of them in a plain loop: random runs can miss
the one that fails.

### 3. See it fail

A property that can't fail proves nothing. Do both checks for every property:

1. **Look at the inputs.** Run `console.log(await fc.sample(arb, {numRuns: 20}))`, and confirm that
   the long, equal, and boundary values you aimed at are there.
2. **Break the code on purpose,** such as an off-by-one or a dropped element, run the test, and see
   the property catch it. Then restore the code. When you can't edit the code, break a copy of it.

If a broken version passes, fix the generator or the property.

### 4. Run it

Run the file directly, such as `node tests/test-name.js`, and judge it by its exit status.

## Read a failure

The failed assertion's `actual` holds `{counterexample, counterexampleText, seed, path, numRuns,
numSkips, numShrinks, error}`. `counterexampleText` prints the shrunk arguments, `counterexample` holds
them as data, and `error` is what the predicate or a plugin threw.

1. Replay it while you work, with the reported values:
   `t.prop(arbitraries, predicate, {seed: 42, path: '0:1:1', endOnFailure: true})`. Changing a
   generator makes an old `path` useless.
2. Decide which side is wrong. The documentation rules: fix the code, or fix a property that asks
   for more than the documentation promises. Never narrow a generator to hide a failure.
3. After the fix, keep the counterexample as an example test or in `examples`, and remove `seed` and
   `path`, so later runs try new inputs.

When `counterexample` and `error` are both `null` and `numSkips` is large, `fc.pre()` rejected too many
inputs. Generate valid ones.

## Race conditions

`t.scheduler()` runs the body many times and settles the scheduled promises in a different order each
time. Wrap each asynchronous dependency with `s.scheduleFunction()` or `s.schedule()`, and check what
must hold in every order:

```js
test('the last search wins', async t => {
  await t.scheduler(async s => {
    const box = new SearchBox(s.scheduleFunction(async query => 'results for ' + query));
    await s.waitFor(Promise.all([box.search('a'), box.search('ab')]));
    return box.shown === 'results for ab';
  }, 'a slow early answer never replaces a later one');
});
```

- To generate the inputs too, take the scheduler as a generator in `t.prop()`:
  `t.prop([fc.scheduler(), fc.array(fc.string())], async (s, queries) => { … })`.
- Drain with `await s.waitFor(promise)` when the code returns a promise for its result, and with
  `await s.waitIdle()` when it doesn't. `s.waitAll()` is deprecated and can stop between tasks.
- Leave no real timer or network call inside: fast-check can't order or replay it.

## Stateful code

For a class or a store, generate sequences of commands and compare it with a simple model:

```js
class Push {
  constructor(value) {
    this.value = value;
  }
  check() {
    return true;
  }
  run(model, real) {
    model.push(this.value);
    real.push(this.value);
  }
  toString() {
    return `push(${this.value})`;
  }
}
class Pop {
  check(model) {
    return model.length > 0; // when the command is allowed
  }
  run(model, real) {
    assert.equal(real.pop(), model.pop());
  }
  toString() {
    return 'pop()';
  }
}

test('Stack behaves like an array', async t => {
  const commands = fc.commands([fc.nat().map(n => new Push(n)), fc.constant(new Pop())]);
  await t.prop([commands], cmds => fc.modelRun(() => ({model: [], real: new Stack()}), cmds));
});
```

To reach deep states, wrap the commands in `swarm()`:
`swarm([push, pop], command => fc.commands([command], {size: 'medium'}))`.

Use `fc.asyncModelRun` when `run` is async. To replay a failure, pass `fc.commands()` the
`replayPath` that `counterexampleText` shows, as
`fc.commands([…], {replayPath: 'Y:B'})`, beside `seed` and `path`: without it, fast-check throws
"Unable to replay".

## Time limits

Pass plugins in `options.plugins`: `fc.timeout(ms)` limits one run, and
`fc.interruptAfterTimeLimit(ms, {failOnInterrupt: true})` limits the whole property. With fast-check 5
the predicate receives `{signal}` after its values; pass it to `fetch` so a timeout stops the request.
