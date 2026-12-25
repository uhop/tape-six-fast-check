# tape-six-fast-check [![NPM version][npm-img]][npm-url]

[npm-img]: https://img.shields.io/npm/v/tape-six-fast-check.svg
[npm-url]: https://npmjs.org/package/tape-six-fast-check

`tape-six-fast-check` brings property-based testing to [tape-six](https://github.com/uhop/tape-six), powered by [fast-check](https://fast-check.dev/): two tester methods — `t.prop()` for properties and `t.scheduler()` for race-condition testing — reported as counted tape-six assertions with **structured** counterexamples, seeds, and replay paths. Its `swarm()` generator reaches deep states that a fixed mix of operations rarely does.

ES modules, TypeScript bindings included. Works wherever tape-six and fast-check run: Node, Deno, Bun, and browsers (with an import map).

```js
import test from 'tape-six';
import * as fc from 'fast-check';
import 'tape-six-fast-check';

test('sorting is idempotent', async t => {
  await t.prop(
    [fc.array(fc.integer())],
    a => {
      const once = [...a].sort((x, y) => x - y);
      const twice = [...once].sort((x, y) => x - y);
      return JSON.stringify(once) === JSON.stringify(twice);
    },
    'sort(sort(a)) === sort(a)'
  );
});
```

- **On success:** one counted, named passing assertion — visible in the plan and the TAP output like any other `t.*` assertion.
- **On failure:** one failing assertion carrying the shrunk counterexample, the seed, and the replay path as **structured data** (read from fast-check's run details, never parsed from message text), located at the `t.prop()` call site.

## Install

```bash
npm install --save-dev tape-six-fast-check tape-six fast-check
```

`tape-six` (1.16.0 or later) and `fast-check` (4.11.0 or later, or 5) are **peer dependencies** — your project supplies them; the plugin pins neither.

## Usage

Import the package once per test file — it registers the tester methods as a side effect:

```js
import 'tape-six-fast-check';
```

### t.prop()

```js
await t.prop(arbitraries, predicate, options?, msg?)
```

Runs the given property with `fc.assert()` and reports one aggregate assertion on the current test. Returns the full fast-check [run details](https://fast-check.dev/docs/reference/runners/#run-details).

- `arbitraries` — a non-empty **array** of fast-check arbitraries, one per predicate argument.
- `predicate` — the property body: `(...values) => boolean | void | Promise<boolean | void>`. **Return `true` or nothing to pass.** Throwing, or returning anything else, fails. Sync or async. With fast-check 5, the predicate also receives the [execution context](https://fast-check.dev/docs/api/interfaces/PredicateExecutionContext/) after the values. If a function takes optional, default, or rest parameters, wrap it, as in `s => isValid(s)`: passed directly, `isValid` takes the context as its option.
- `options` — [`fc.assert()` parameters](https://fast-check.dev/docs/api/interfaces/Parameters/): `numRuns`, `seed`, `path`, `endOnFailure`, `plugins`, …
- `msg` — the assertion name (defaults to `'property holds'`). May take the options slot: `t.prop(arbs, predicate, 'name')`.

Do **not** call `t.*` assertions inside the predicate — it runs up to `numRuns` times, so every inner assertion would be re-reported on each run. Signal through the return value or by throwing; the plugin reports a single aggregate assertion per `t.prop()` call.

```js
test('addition is commutative', async t => {
  await t.prop([fc.integer(), fc.integer()], (a, b) => a + b === b + a, 'a + b === b + a');
});
```

### Replaying a failure

A failed run reports its counterexample, `seed`, and `path` as structured assertion data. Pin them in `options` to replay the exact shrunk case:

```js
await t.prop([fc.array(fc.integer())], mySortIsStable, {
  seed: -1651341797,
  path: '25:3:1',
  endOnFailure: true
});
```

The report also has the counterexample as text, `counterexampleText`, printed by `fc.stringify()`. It shows what plain data can't, such as values drawn with `fc.gen()` and the command names of `fc.commands()`.

### Plugins

fast-check [plugins](https://fast-check.dev/docs/reference/configuration/plugins/) set time limits, run hooks around each run, and skip repeated values. Pass them in `options.plugins`:

```js
await t.prop(
  [fc.webPath()],
  async (path, {signal}) => (await fetch(base + path, {signal})).status < 500,
  {plugins: [fc.timeout(1000)]},
  'no path crashes the server'
);
```

With fast-check 5, `fc.timeout()` aborts `signal` when the time is up. fast-check 4 has the same plugins, but passes no context to the predicate.

A plugin that throws fails the assertion, and its error is reported as structured data. For example, `fc.interruptAfterTimeLimit(5000, {failOnInterrupt: true})` fails a property that is still running after five seconds.

### t.scheduler()

```js
await t.scheduler(body, options?, msg?)
```

Race-condition testing sugar over `fc.asyncProperty(fc.scheduler(), body)`. The `body` receives fast-check's cooperative [scheduler](https://fast-check.dev/docs/advanced/race-conditions/): wrap promises with `s.schedule(...)` (or `s.scheduleFunction(...)`), drain with `await s.waitIdle()`, and fast-check explores task interleavings across runs. Return `true` or nothing to pass, as in `t.prop()`; the same aggregate reporting and replay mechanics apply.

- `options` additionally accepts `act` — passed through to `fc.scheduler({act})` (for React-style wrappers).

```js
test('last write wins regardless of interleaving', async t => {
  await t.scheduler(async s => {
    let state = 'initial';
    s.schedule(Promise.resolve()).then(() => (state = 'a'));
    s.schedule(Promise.resolve()).then(() => (state = 'b'));
    await s.waitIdle();
    return state !== 'initial';
  }, 'some write always lands');
});
```

If your code returns a promise for its result, as a queue or a worker pool does, drain with `await s.waitFor(promise)`. It runs scheduled tasks until that promise settles, while `s.waitIdle()` can stop early when the next task is scheduled late. This example checks that a pool of two workers returns results in the order of its input, whichever task finishes first:

```js
const mapLimited = async (items, limit, fn) => {
  const results = [];
  const entries = items.entries(); // shared: each worker takes the next item
  const worker = async () => {
    for (const [i, item] of entries) results[i] = await fn(item);
  };
  await Promise.all(Array.from({length: limit}, worker));
  return results;
};

test('results keep the order of the input', async t => {
  await t.scheduler(async s => {
    const double = s.scheduleFunction(async n => n * 2);
    const results = await s.waitFor(mapLimited([1, 2, 3, 4], 2, double));
    return results.join() === '2,4,6,8';
  }, 'the pool keeps the order');
});
```

### swarm()

```js
swarm(arbitraries, build);
```

Returns a generator for sequences that favor different operations in each run. `fc.oneof()` gives every operation the same chance in every run, so `shift` and `clear` keep a queue nearly empty, and a bug in a long queue stays hidden. `swarm()` draws a new weight for each operation in each run, often zero, so some runs are nearly all `push`. Some runs keep equal weights, to find the bugs that need every operation.

- `arbitraries` — a non-empty **array** of generators, such as one per operation.
- `build` — gets one generator that draws from them with the run's weights, and returns the generator to use, such as `op => fc.array(op)`. It is called again for each run.

```js
import {swarm} from 'tape-six-fast-check';

test('a queue behaves like an array', async t => {
  const push = fc.nat().map(value => ({name: 'push', value}));
  const shift = fc.constant({name: 'shift'});
  const clear = fc.constant({name: 'clear'});

  await t.prop([swarm([push, shift, clear], op => fc.array(op, {size: 'medium'}))], ops => {
    const queue = new Queue();
    let model = [];
    for (const {name, value} of ops) {
      if (name === 'push') {
        queue.push(value);
        model.push(value);
      } else if (name === 'clear') {
        queue.clear();
        model = [];
      } else if (queue.shift() !== model.shift()) return false;
    }
    return true;
  });
});
```

Set `size`: a sequence stops at 10 operations by default. For [model-based testing](https://fast-check.dev/docs/advanced/model-based-testing/), pass the commands: `swarm(commands, command => fc.commands([command], {size: 'medium'}))`.

## TypeScript

The typings augment tape-six's `Tester` interface, so `t.prop` / `t.scheduler` are fully typed after a single `import 'tape-six-fast-check'`. Predicate argument types are inferred from the arbitraries tuple:

```ts
await t.prop([fc.integer(), fc.string()], (n, s) => typeof n === 'number' && s.length >= 0);
```

Exported helper types: `ArbitraryTuple`, `PropPredicate`, `SchedulerBody`, `SchedulerOptions`.

## AI agents

The package ships an [Agent Skill](https://agentskills.io/) that teaches coding agents to write property tests with it: how to choose a property, aim the generators, and read a failure. Point your agent at `node_modules/tape-six-fast-check/skills/write-properties/SKILL.md`, or copy that folder to where your agent keeps its skills, such as `.claude/skills/`.

## In the browser

tape-six runs browser tests off plain ES modules and an import map served by `tape6-server` — the setup is documented in the tape-six wiki: [Set-up tests](https://github.com/uhop/tape-six/wiki/Set-up-tests) and [Environment ‐ Browsers](https://github.com/uhop/tape-six/wiki/Environment-‐-Browsers). To use `t.prop()` / `t.scheduler()` there, extend that import map with this package, `fast-check`, and the `pure-rand` subpaths fast-check imports:

```html
<script type="importmap">
  {
    "imports": {
      "tape-six": "/node_modules/tape-six/index.js",
      "tape-six/": "/node_modules/tape-six/src/",
      "tape-six-fast-check": "/node_modules/tape-six-fast-check/index.js",
      "fast-check": "/node_modules/fast-check/lib/fast-check.js",
      "pure-rand/distribution/uniformBigInt": "/node_modules/pure-rand/lib/esm/distribution/uniformBigInt.js",
      "pure-rand/distribution/uniformInt": "/node_modules/pure-rand/lib/esm/distribution/uniformInt.js",
      "pure-rand/generator/xorshift128plus": "/node_modules/pure-rand/lib/esm/generator/xorshift128plus.js"
    }
  }
</script>
```

The `pure-rand` entries are needed because import maps don't apply a package's `exports` table: fast-check imports extensionless subpaths (`pure-rand/distribution/uniformInt`), so each one is mapped to its `.js` file explicitly. The list mirrors fast-check 5.0.1. fast-check 4.11 also imports `generator/congruential32`, `generator/mersenne`, `generator/xoroshiro128plus`, and `utils/skipN`, which map the same way. Alternatively, a single CDN entry replaces the `fast-check` _and_ `pure-rand` lines — the CDN resolves the dependency itself:

```json
"fast-check": "https://cdn.jsdelivr.net/npm/fast-check@5/+esm"
```

## Release notes

- 1.1.0 — fast-check 5 support (fast-check 4 now needs 4.11.0 or later), failures that show the counterexample as text and the number of skipped inputs, an agent skill for writing property tests. With fast-check 5, a predicate gets one more argument: see [`t.prop()`](#tprop).
- 1.0.0 — Initial release: `t.prop()`, `t.scheduler()`, TypeScript augmentation of `Tester`.

## License

BSD-3-Clause © 2026 [Eugene Lazutkin](https://www.lazutkin.com/).
