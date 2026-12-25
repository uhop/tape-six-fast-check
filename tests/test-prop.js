import test from 'tape-six';
import * as fc from 'fast-check';

import 'tape-six-fast-check';

const fakeTester = () => {
  const reported = [];
  return {reported, reportAssertion: a => reported.push(a)};
};

test('t.prop: passing property reports one counted assertion', async t => {
  t.plan(2);
  const details = await t.prop(
    [fc.integer(), fc.integer()],
    (a, b) => a + b === b + a,
    'addition commutes'
  );
  t.ok(!details.failed, 'run details report success');
});

test('t.prop: failing property reports a structured counterexample', async t => {
  const fake = fakeTester();
  const details = await t.prop.call(
    fake,
    [fc.integer({min: 1, max: 100})],
    n => n < 50,
    {seed: 42},
    'all values are small'
  );

  t.ok(details.failed, 'run details report failure');
  t.equal(fake.reported.length, 1, 'exactly one aggregate assertion');

  const a = fake.reported[0];
  t.equal(a.ok, false, 'the assertion failed');
  t.equal(a.message, 'all values are small', 'the message is the given name');
  t.equal(a.operator, 'prop', 'operator is prop');
  t.ok(a.marker instanceof Error, 'marker is an Error for source location');
  t.equal(a.expected, true, 'expected is true');
  t.equal(a.actual.seed, 42, 'the forced seed is reported');
  t.deepEqual(a.actual.counterexample, details.counterexample, 'counterexample is structured data');
  t.ok(a.actual.counterexample[0] >= 50, 'the counterexample violates the predicate');
  t.equal(typeof a.actual.path, 'string', 'the replay path is present');
});

test('t.prop: replay via seed + path reproduces the counterexample', async t => {
  const fake = fakeTester();
  const args = [[fc.integer({min: 1, max: 1000})], n => n < 500];
  const first = await t.prop.call(fake, ...args, {seed: 987});
  const replay = await t.prop.call(fake, ...args, {
    seed: first.seed,
    path: first.counterexamplePath,
    endOnFailure: true
  });
  t.ok(first.failed && replay.failed, 'both runs failed');
  t.deepEqual(
    replay.counterexample,
    first.counterexample,
    'replay lands on the same counterexample'
  );
});

test('t.prop: a throwing predicate fails and captures the error', async t => {
  const fake = fakeTester();
  const boom = new Error('boom');
  const details = await t.prop.call(
    fake,
    [fc.integer()],
    () => {
      throw boom;
    },
    {seed: 1}
  );
  t.ok(details.failed, 'the property failed');
  t.equal(fake.reported[0].actual.error, boom, 'the thrown error rides the structured payload');
});

test('t.prop: a plugin that throws fails the assertion with its error', async t => {
  const fake = fakeTester();
  const boom = new Error('boom');
  const details = await t.prop.call(fake, [fc.nat()], n => n >= 0, {
    plugins: [
      () => ({
        onAllRunsComplete() {
          throw boom;
        }
      })
    ]
  });
  t.notOk(details.failed, 'the property itself held');
  t.equal(fake.reported.length, 1, 'exactly one aggregate assertion');
  t.equal(fake.reported[0].ok, false, 'the assertion failed');
  t.equal(fake.reported[0].actual.error, boom, "the plugin's error rides the structured payload");
});

test("t.prop: the property's own error wins over a plugin's", async t => {
  const fake = fakeTester();
  const boom = new Error('boom');
  await t.prop.call(
    fake,
    [fc.nat()],
    () => {
      throw boom;
    },
    {
      plugins: [
        () => ({
          onAllRunsComplete() {
            throw new Error('from the plugin');
          }
        })
      ]
    }
  );
  t.equal(fake.reported[0].actual.error, boom, 'the thrown error is reported');
});

test('t.prop: plugins from the options run beside the reporting', async t => {
  const fake = fakeTester();
  let count = 0;
  await t.prop.call(fake, [fc.nat()], n => n >= 0, {
    numRuns: 5,
    plugins: [fc.beforeEach(() => void ++count)]
  });
  t.equal(count, 5, 'the hook ran before each run');
  t.equal(fake.reported[0].ok, true, 'the assertion passed');
});

test('t.prop: a run that cannot start rejects and reports nothing', async t => {
  const fake = fakeTester();
  const plugins = [
    () => {
      throw new RangeError('bad plugin');
    }
  ];
  await t.rejects(
    t.prop.call(fake, [fc.nat()], n => n >= 0, {plugins}),
    RangeError
  );
  t.equal(fake.reported.length, 0, 'no assertion');
});

test(
  't.prop: the predicate receives the execution context after its values',
  {skip: fc.__version.startsWith('4.')},
  async t => {
    const fake = fakeTester();
    await t.prop.call(fake, [fc.nat()], (_, {signal}) => signal instanceof AbortSignal, {
      plugins: [fc.timeout(10_000)]
    });
    t.equal(fake.reported[0].ok, true, 'fc.timeout supplies the signal');
  }
);

test(
  't.prop: fc.timeout fails a slow synchronous predicate',
  {skip: fc.__version.startsWith('4.')},
  async t => {
    const fake = fakeTester();
    const spin = () => {
      const end = performance.now() + 20;
      while (performance.now() < end);
    };
    await t.prop.call(fake, [fc.nat()], spin, {
      numRuns: 1,
      endOnFailure: true,
      plugins: [fc.timeout(1)]
    });
    t.equal(fake.reported[0].ok, false, 'the assertion failed');
  }
);

test('t.prop: the counterexample is reported as text too', async t => {
  const textOf = async (arb, predicate) => {
    const fake = fakeTester();
    await t.prop.call(fake, [arb], predicate, {seed: 1});
    return fake.reported[0].actual.counterexampleText;
  };
  class Push {
    check() {
      return true;
    }
    run() {
      throw new Error('boom');
    }
    toString() {
      return 'push()';
    }
  }
  t.equal(await textOf(fc.constant(NaN), () => false), '[Number.NaN]');
  t.equal(await textOf(fc.gen(), g => g(fc.nat) < 5), '[[5]]', 'drawn values');
  t.matchString(
    await textOf(fc.commands([fc.constant(new Push())]), cmds =>
      fc.modelRun(() => ({model: {}, real: {}}), cmds)
    ),
    /^\[push\(\) \/\*replayPath="[^"]+"\*\/\]$/,
    'command names and their replayPath'
  );
  t.equal(await textOf(fc.nat(), () => fc.pre(false)), null, 'no counterexample, no text');
});

test('t.prop: a run that skips too many inputs reports how many', async t => {
  const fake = fakeTester();
  await t.prop.call(fake, [fc.nat()], () => fc.pre(false), {numRuns: 3, maxSkipsPerRun: 10});
  const {ok, actual} = fake.reported[0];
  t.equal(ok, false, 'the assertion failed');
  t.equal(actual.counterexample, null, 'no input ran to the end');
  t.equal(actual.numSkips, 31, 'the first skip past numRuns * maxSkipsPerRun stops the run');
});

test('t.prop: only true or nothing passes', async t => {
  const outcome = async (value, isAsync) => {
    const fake = fakeTester();
    await t.prop.call(fake, [fc.nat()], isAsync ? async () => value : () => value, {numRuns: 1});
    return fake.reported[0].ok;
  };
  for (const isAsync of [false, true]) {
    const kind = isAsync ? 'async' : 'sync';
    for (const value of [true, undefined])
      t.equal(await outcome(value, isAsync), true, `${kind} ${value} passes`);
    for (const value of [false, 0, 1, '', 'x', null, [], {}])
      t.equal(await outcome(value, isAsync), false, `${kind} ${JSON.stringify(value)} fails`);
  }
});

test('t.prop: async predicates are supported', async t => {
  const details = await t.prop(
    [fc.nat({max: 1000})],
    async n => {
      await Promise.resolve();
      return n >= 0;
    },
    {numRuns: 20},
    'async nat is non-negative'
  );
  t.ok(!details.failed, 'async predicate passed');
});

test('t.prop: the message can take the options slot', async t => {
  const fake = fakeTester();
  await t.prop.call(fake, [fc.nat()], n => n >= 0, 'nat is non-negative');
  t.equal(
    fake.reported[0].message,
    'nat is non-negative',
    'message picked up from the options slot'
  );
  t.equal(fake.reported[0].ok, true, 'the assertion passed');
});

test('t.prop: the default message is used when none is given', async t => {
  const fake = fakeTester();
  await t.prop.call(fake, [fc.boolean()], b => b || !b, {numRuns: 5});
  t.equal(fake.reported[0].message, 'property holds', 'default message');
});

test('t.prop: invalid arguments reject with TypeError', async t => {
  await t.rejects(
    t.prop([], () => true),
    TypeError,
    'empty arbitraries array rejects'
  );
  await t.rejects(
    t.prop(fc.nat(), () => true),
    TypeError,
    'non-array arbitraries reject'
  );
  await t.rejects(t.prop([fc.nat()], 42), TypeError, 'non-function predicate rejects');
});
