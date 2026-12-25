// @ts-self-types="./index.d.ts"

import * as fc from 'fast-check';
import {registerTesterMethod} from 'tape-six/Tester.js';

// the options slot can hold the message: t.prop(arbs, predicate, 'msg')
const splitTail = (options, msg) =>
  typeof options == 'string' && msg === undefined ? [{}, options] : [options || {}, msg];

const runChecked = async (tester, property, params, msg, marker, operator) => {
  let details, ok, error;
  const collector = () => ({
    onAllRunsComplete(result) {
      details = result;
      ok = !result.failed;
      error = result.errorInstance;
    }
  });
  try {
    await fc.assert(property, {
      ...params,
      noDefaultPlugins: true,
      plugins: [...(params.plugins ?? []), collector]
    });
  } catch (reason) {
    if (!details) throw reason;
    // a plugin fails a run by throwing, as fc.interruptAfterTimeLimit's failOnInterrupt does
    ok = false;
    error ??= reason;
  }
  const assertion = {ok, message: msg, marker, operator};
  if (!ok) {
    assertion.expected = true;
    // structured run details only — never parsed from fc's report text
    assertion.actual = {
      counterexample: details.counterexample,
      counterexampleText: details.counterexample && fc.stringify(details.counterexample),
      seed: details.seed,
      path: details.counterexamplePath,
      numRuns: details.numRuns,
      numSkips: details.numSkips,
      numShrinks: details.numShrinks,
      error
    };
  }
  tester.reportAssertion(assertion);
  return details;
};

async function prop(arbitraries, predicate, options, msg) {
  if (!Array.isArray(arbitraries) || !arbitraries.length)
    throw new TypeError('t.prop: arbitraries must be a non-empty array');
  if (typeof predicate != 'function') throw new TypeError('t.prop: predicate must be a function');
  const [params, message] = splitTail(options, msg);
  return runChecked(
    this,
    // deprecated in fast-check 5, but `property` is synchronous in 4
    // @ts-expect-error TS2556 — a variable-length array can't satisfy the tuple-rest signature
    fc.asyncProperty(...arbitraries, predicate),
    params,
    message || 'property holds',
    new Error(), // created here → stackList[1] (default markerIndex) is the caller
    'prop'
  );
}

async function schedulerMethod(body, options, msg) {
  if (typeof body != 'function') throw new TypeError('t.scheduler: body must be a function');
  const [{act, ...params}, message] = splitTail(options, msg);
  return runChecked(
    this,
    fc.asyncProperty(fc.scheduler(act && {act}), body),
    params,
    message || 'scheduled property holds',
    new Error(),
    'scheduler'
  );
}

const swarmWeight = fc.oneof(fc.constant(0), fc.integer({min: 1, max: 100}));

export const swarm = (arbitraries, build) => {
  if (!Array.isArray(arbitraries) || !arbitraries.length)
    throw new TypeError('swarm: arbitraries must be a non-empty array');
  if (typeof build != 'function') throw new TypeError('swarm: build must be a function');
  const weighted = fc
    .tuple(...arbitraries.map(() => swarmWeight))
    .filter(weights => weights.some(Boolean))
    .chain(weights =>
      build(fc.oneof(...arbitraries.map((arbitrary, i) => ({arbitrary, weight: weights[i]}))))
    );
  // equal weights in some runs: drawn weights alone rarely use every arbitrary at once
  return fc.oneof(
    {arbitrary: weighted, weight: 9},
    {arbitrary: build(fc.oneof(...arbitraries)), weight: 1}
  );
};

registerTesterMethod('prop', prop);
registerTesterMethod('scheduler', schedulerMethod);
