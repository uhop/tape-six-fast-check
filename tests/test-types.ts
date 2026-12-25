import test from 'tape-six';
import * as fc from 'fast-check';
import type {RunDetails, Scheduler} from 'fast-check';

import {swarm} from 'tape-six-fast-check';
import type {ArbitraryTuple, PropPredicate, SchedulerOptions} from 'tape-six-fast-check';

test('types: t.prop infers predicate arguments from arbitraries', async t => {
  const details: RunDetails<[number, string]> = await t.prop(
    [fc.integer(), fc.string()],
    (n, s) => typeof n === 'number' && typeof s === 'string',
    {numRuns: 5},
    'inferred tuple'
  );
  t.ok(!details.failed);
});

test('types: the message can take the options slot', async t => {
  await t.prop([fc.boolean()], b => b || !b, 'named without options');
  t.pass();
});

test('types: predicates may be sync or async', async t => {
  const syncPredicate: PropPredicate<[number]> = n => n === n;
  const asyncPredicate: PropPredicate<[number]> = async n => n === n;
  await t.prop([fc.nat()], syncPredicate, {numRuns: 3});
  await t.prop([fc.nat()], asyncPredicate, {numRuns: 3});
  t.pass();
});

test('types: the execution context follows the values', async t => {
  await t.prop(
    [fc.nat(), fc.string()],
    (n, s, {signal}) => n >= 0 && typeof s === 'string' && signal?.aborted === false,
    {numRuns: 3, plugins: [fc.timeout(10_000)]}
  );
  t.pass();
});

test('types: swarm infers the values it draws', async t => {
  const push = fc.nat().map(value => ({name: 'push' as const, value}));
  const pop = fc.constant({name: 'pop' as const});
  await t.prop(
    [swarm([push, pop], op => fc.array(op))],
    ops => ops.every(op => (op.name === 'push' ? op.value >= 0 : op.name === 'pop')),
    {numRuns: 5}
  );
  const names: string[] = ['a', 'b'];
  await t.prop(
    [
      swarm(
        names.map(name => fc.constant(name)),
        name => fc.array(name)
      )
    ],
    drawn => drawn.every(name => name.length === 1),
    {numRuns: 5}
  );
  t.pass();
});

test('types: ArbitraryTuple maps values to arbitraries', async t => {
  const arbitraries: ArbitraryTuple<[number, boolean]> = [fc.nat(), fc.boolean()];
  await t.prop(arbitraries, (n, b) => typeof n === 'number' && typeof b === 'boolean', {
    numRuns: 3
  });
  t.pass();
});

test('types: t.scheduler receives a Scheduler and accepts options', async t => {
  const options: SchedulerOptions = {numRuns: 3, seed: 7};
  const details: RunDetails<[Scheduler]> = await t.scheduler(
    async (s: Scheduler) => {
      const wrapped = s.schedule(Promise.resolve(1));
      await s.waitIdle();
      const value: number = await wrapped;
      return value === 1;
    },
    options,
    'typed scheduler'
  );
  t.ok(!details.failed);
});
