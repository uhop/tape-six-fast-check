import test from 'tape-six';

import 'tape-six-fast-check';

const fakeTester = () => {
  const reported = [];
  return {reported, reportAssertion: a => reported.push(a)};
};

test('t.scheduler: scheduled tasks drain and complete', async t => {
  t.plan(2);
  const details = await t.scheduler(
    async s => {
      const log = [];
      s.schedule(Promise.resolve('a')).then(v => log.push(v));
      s.schedule(Promise.resolve('b')).then(v => log.push(v));
      await s.waitIdle();
      return log.length === 2;
    },
    {numRuns: 10},
    'both tasks complete'
  );
  t.ok(!details.failed, 'run details report success');
});

test('t.scheduler: finds an order-dependent bug', async t => {
  const fake = fakeTester();
  const details = await t.scheduler.call(
    fake,
    async s => {
      let value = null;
      s.schedule(Promise.resolve()).then(() => (value = 'first'));
      s.schedule(Promise.resolve()).then(() => (value = 'second'));
      await s.waitIdle();
      return value === 'second'; // holds only under one of the two interleavings
    },
    {seed: 5, numRuns: 50}
  );
  t.ok(details.failed, 'the interleaving bug was found');
  t.equal(fake.reported.length, 1, 'exactly one aggregate assertion');
  t.equal(fake.reported[0].ok, false, 'the assertion failed');
  t.equal(fake.reported[0].operator, 'scheduler', 'operator is scheduler');
  t.equal(fake.reported[0].actual.seed, 5, 'the forced seed is reported');
});

test('t.scheduler: waitFor drains a worker pool', async t => {
  const pool = store => async (items, limit, fn) => {
    const results = [];
    const entries = items.entries();
    const worker = async () => {
      for (const [i, item] of entries) store(results, i, await fn(item));
    };
    await Promise.all(Array.from({length: limit}, worker));
    return results;
  };
  const keepsOrder = mapLimited => async s => {
    const double = s.scheduleFunction(async n => n * 2);
    const results = await s.waitFor(mapLimited([1, 2, 3, 4], 2, double));
    return results.join() === '2,4,6,8';
  };
  const byIndex = pool((results, i, value) => (results[i] = value));
  const byCompletion = pool((results, _, value) => results.push(value));

  await t.scheduler(keepsOrder(byIndex), 'storing by index keeps the order');

  const fake = fakeTester();
  await t.scheduler.call(fake, keepsOrder(byCompletion), {seed: 5});
  t.equal(fake.reported[0].ok, false, 'storing by completion is caught');
});

test('t.scheduler: the message can take the options slot', async t => {
  const fake = fakeTester();
  await t.scheduler.call(
    fake,
    async s => {
      await s.waitIdle();
    },
    'drains an empty scheduler'
  );
  t.equal(fake.reported[0].message, 'drains an empty scheduler', 'message picked up');
  t.equal(fake.reported[0].ok, true, 'the assertion passed');
});

test('t.scheduler: the default message is used when none is given', async t => {
  const fake = fakeTester();
  await t.scheduler.call(fake, async s => s.waitIdle(), {numRuns: 3});
  t.equal(fake.reported[0].message, 'scheduled property holds', 'default message');
});

test('t.scheduler: invalid arguments reject with TypeError', async t => {
  await t.rejects(t.scheduler(42), TypeError, 'non-function body rejects');
});
