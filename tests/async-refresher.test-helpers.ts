import { test as bunTest } from "bun:test";
import { AsyncRefresher } from "../src/async-refresher.ts";
import { markUncatchable } from "../src/async-refresher.uncatchable-error.ts";

const settleProbeMs = 10;
const attemptSettleDelayMs = 20;
const maxOnRefreshCalls = 20;
/**
 * `[test] timeout` in `bunfig.toml` is not yet supported as of bun 1.4.4.
 * See {@link https://github.com/oven-sh/bun/pull/39260}.
 */
const testTimeoutMs = 1000;

// Use this instead of `bun:test`'s `test` — it enforces `testTimeoutMs`.
export function test(name: string, fn: () => void | Promise<void>): void {
  bunTest(name, fn, { timeout: testTimeoutMs });
}

export async function settlesWithin(promise: Promise<unknown>): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), settleProbeMs);
  });
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Long enough for a refresh attempt's promise chain and any unhandled
// rejection to surface.
export function waitForAttemptToSettle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, attemptSettleDelayMs));
}

export interface TestRefresherOptions {
  onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  onError: (err: unknown) => void;
}

/**
 * `AsyncRefresher` whose `onRefresh` throws a marked error once called more than
 * {@link maxOnRefreshCalls} times.
 *
 * `bun:test` caps the execution time of tests as a guardrail against
 * hanging. However, it works via timers, and those never run if nothing
 * yields to the event loop.
 *
 * A busy refresh loop that never yields can happen if you have (all of
 * these):
 * - `onRefresh` callback that never yields
 * - `markStale()` called non-stop in quick succession
 *
 * This is correct behavior — the refresher is trying to catch up, and you
 * keep moving the goal post in front of it. If you give it some breathing
 * room to settle, the loop stops.
 *
 * A bug in the refresher's stale/fresh bookkeeping can lead to a busy loop
 * that never settles and never yields. Tests will hang and bun won't catch
 * it, because the timers never had a chance to run.
 *
 * This helper caps the refresh loop iteration count directly, catching
 * hangs that bun can't detect. Once the cap is reached, it throws a marked
 * error: the refresher re-throws it instead of containing it, so the test
 * fails immediately via unhandled rejection.
 */
export function createTestRefresher(options: TestRefresherOptions): AsyncRefresher {
  let calls = 0;
  return new AsyncRefresher({
    onRefresh: (abortSignal) => {
      calls += 1;
      if (calls > maxOnRefreshCalls) {
        throw markUncatchable(
          new Error(`onRefresh called more than ${maxOnRefreshCalls} times`),
        );
      }
      return options.onRefresh(abortSignal);
    },
    onError: options.onError,
  });
}
