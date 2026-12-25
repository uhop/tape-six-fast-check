import test from 'tape-six';
import * as fc from 'fast-check';

import {swarm} from 'tape-six-fast-check';

const fakeTester = () => {
  const reported = [];
  return {reported, reportAssertion: a => reported.push(a)};
};

const sequences = names =>
  swarm(
    names.map(name => fc.constant(name)),
    op => fc.array(op, {size: 'medium'})
  );

// false when a peek meets more than 16 items
const staysShallow = ops => {
  let size = 0;
  for (const op of ops) {
    if (op === 'peek' && size > 16) return false;
    if (op === 'push') ++size;
    if (op === 'pop' && size) --size;
    if (op === 'clear') size = 0;
  }
  return true;
};

test('swarm: a run can favor one operation, and the failure shrinks', async t => {
  const fake = fakeTester();
  const arbitrary = sequences(['push', 'pop', 'clear', 'peek']);
  const first = await t.prop.call(fake, [arbitrary], staysShallow, {seed: 1, numRuns: 1000});
  t.ok(first.failed, 'the deep case is reached');
  t.deepEqual(first.counterexample, [[...Array(17).fill('push'), 'peek']], 'smallest failure');

  const replay = await t.prop.call(fake, [arbitrary], staysShallow, {
    seed: first.seed,
    path: first.counterexamplePath,
    endOnFailure: true
  });
  t.deepEqual(replay.counterexample, first.counterexample, 'seed and path replay it');
});

test('swarm: a failure that needs every operation is still found', async t => {
  const fake = fakeTester();
  const names = [...'abcdefghij'];
  const details = await t.prop.call(
    fake,
    [sequences(names)],
    ops => new Set(ops).size < names.length,
    {seed: 1, numRuns: 1000}
  );
  t.ok(details.failed, 'some runs keep equal weights');
});

test('swarm: works with fc.commands', async t => {
  class Push {
    check() {
      return true;
    }
    run(model, real) {
      model.push(1);
      real.push(1);
    }
    toString() {
      return 'push()';
    }
  }
  class Pop {
    check(model) {
      return model.length > 0;
    }
    run(model, real) {
      model.pop();
      if (real.length > 16) throw new Error('too deep');
      real.pop();
    }
    toString() {
      return 'pop()';
    }
  }
  const fake = fakeTester();
  const commands = options =>
    swarm([fc.constant(new Push()), fc.constant(new Pop())], command =>
      fc.commands([command], {size: 'medium', ...options})
    );
  const run = cmds => fc.modelRun(() => ({model: [], real: []}), cmds);
  const first = await t.prop.call(fake, [commands()], run, {seed: 1, numRuns: 1000});
  t.ok(first.failed, 'the deep case is reached');
  t.equal([...first.counterexample[0]].length, 18, 'smallest failure');

  const text = fake.reported[0].actual.counterexampleText;
  const [, replayPath] = /replayPath="([^"]+)"/.exec(text);
  await t.prop.call(fake, [commands({replayPath})], run, {
    seed: first.seed,
    path: first.counterexamplePath,
    endOnFailure: true
  });
  t.equal(fake.reported[1].actual.counterexampleText, text, 'replayPath replays it');
});

test('swarm: invalid arguments throw TypeError', t => {
  t.throws(() => swarm([], op => op), TypeError, 'empty arbitraries array');
  t.throws(() => swarm(fc.nat(), op => op), TypeError, 'non-array arbitraries');
  t.throws(() => swarm([fc.nat()]), TypeError, 'missing build function');
});
