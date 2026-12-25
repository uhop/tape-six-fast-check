import type {
  Arbitrary,
  Parameters,
  PluginInstance,
  RunDetails,
  Scheduler,
  SchedulerAct
} from 'fast-check';

// what fast-check passes after the generated values: its execution context in 5, nothing in 4
type ContextArgs =
  NonNullable<PluginInstance<unknown>['decorateRun']> extends (run: infer Run) => unknown
    ? Run extends (value: never, ...rest: infer Rest) => unknown
      ? Rest
      : []
    : [];

/**
 * Maps a tuple of values to the matching tuple of arbitraries. Used to infer
 * predicate argument types from the arbitraries passed to {@link Tester.prop}.
 * @see https://github.com/uhop/tape-six-fast-check#tprop
 */
export type ArbitraryTuple<Ts extends [unknown, ...unknown[]]> = {
  [K in keyof Ts]: Arbitrary<Ts[K]>;
};

/**
 * Property predicate: return `true` or nothing to pass; throwing, or returning
 * anything else, fails the property. Sync or async. With fast-check 5 it
 * receives the execution context (`{signal}`) after the generated values, so wrap
 * a function with optional parameters: `s => isValid(s)`.
 * @see https://github.com/uhop/tape-six-fast-check#tprop
 */
export type PropPredicate<Ts extends [unknown, ...unknown[]]> = (
  ...values: [...Ts, ...ContextArgs]
) => boolean | void | Promise<boolean | void>;

/**
 * Scheduler body: receives fast-check's cooperative scheduler; wrap promises
 * with `s.schedule(...)` and drain with `await s.waitIdle()` (or `s.waitFor`).
 * Return `true` or nothing to pass. With fast-check 5 it receives the execution
 * context (`{signal}`) after the scheduler.
 * @see https://github.com/uhop/tape-six-fast-check#tscheduler
 */
export type SchedulerBody = (
  s: Scheduler,
  ...context: ContextArgs
) => boolean | void | Promise<boolean | void>;

/**
 * Options for {@link Tester.scheduler}: `fc.assert()` parameters (`seed`, `path`,
 * `numRuns`, `plugins`, …) plus the scheduler's optional `act` wrapper, passed to `fc.scheduler({act})`.
 * @see https://github.com/uhop/tape-six-fast-check#tscheduler
 */
export type SchedulerOptions = Parameters<[Scheduler]> & {act?: SchedulerAct};

type ValueOf<A> = A extends Arbitrary<infer T> ? T : never;

/**
 * Generator of sequences that favors different arbitraries in each run (swarm testing).
 * `fc.oneof()` gives each of them the same chance in every run; `swarm()` draws a
 * weight for each per run, zero about half the time, and some runs keep equal weights.
 * @param arbitraries - non-empty array of arbitraries, such as one per operation
 * @param build - turns the weighted choice into the generator to use, such as
 *   `op => fc.array(op)`; called again for each run
 * @see https://github.com/uhop/tape-six-fast-check#swarm
 */
export function swarm<const As extends readonly Arbitrary<unknown>[], T>(
  arbitraries: As,
  build: (arbitrary: Arbitrary<ValueOf<As[number]>>) => Arbitrary<T>
): Arbitrary<T>;

declare module 'tape-six' {
  interface Tester {
    /**
     * Runs a fast-check property over the given arbitraries and reports one
     * aggregate assertion on this test: a counted pass, or a failure carrying
     * the structured counterexample, seed, and replay path (never parsed from
     * message text). Replay a failure with `{seed, path}` in `options`.
     * A plugin that throws fails the assertion too, with its error in the payload.
     * Returns the full fast-check run details.
     * @param arbitraries - non-empty array of arbitraries, one per predicate argument
     * @param predicate - property body; return `true` or nothing to pass
     * @param options - `fc.assert()` parameters (`seed`, `path`, `numRuns`, `plugins`, …)
     * @param msg - assertion name (defaults to `'property holds'`)
     * @see https://github.com/uhop/tape-six-fast-check#tprop
     */
    prop<Ts extends [unknown, ...unknown[]]>(
      arbitraries: [...ArbitraryTuple<Ts>],
      predicate: PropPredicate<Ts>,
      options?: Parameters<Ts>,
      msg?: string
    ): Promise<RunDetails<Ts>>;
    prop<Ts extends [unknown, ...unknown[]]>(
      arbitraries: [...ArbitraryTuple<Ts>],
      predicate: PropPredicate<Ts>,
      msg?: string
    ): Promise<RunDetails<Ts>>;

    /**
     * Race-condition testing sugar: runs `body` under fast-check's cooperative
     * scheduler (`fc.asyncProperty(fc.scheduler(), body)`), exploring task
     * interleavings, and reports one aggregate assertion on this test.
     * Returns the full fast-check run details.
     * @param body - receives the scheduler; return `true` or nothing to pass
     * @param options - `fc.assert()` parameters plus optional `act`
     * @param msg - assertion name (defaults to `'scheduled property holds'`)
     * @see https://github.com/uhop/tape-six-fast-check#tscheduler
     */
    scheduler(
      body: SchedulerBody,
      options?: SchedulerOptions,
      msg?: string
    ): Promise<RunDetails<[Scheduler]>>;
    scheduler(body: SchedulerBody, msg?: string): Promise<RunDetails<[Scheduler]>>;
  }
}

export {};
