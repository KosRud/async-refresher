import { test as bunTest } from "bun:test";
import { AsyncRefresher } from "../src/async-refresher.ts";

const settleProbeMs = 10;
const attemptSettleDelayMs = 20;
const maxOnRefreshCalls = 20;
const testTimeoutMs = 1000; // bun 1.4.4 ignores bunfig's `[test] timeout`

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
 * `AsyncRefresher` whose `onRefresh` never settles once called more than
 * {@link maxOnRefreshCalls} times.
 *
 * A broken refresher can spin its refresh loop on microtasks forever, starving
 * timers — no test timeout (bun's built-in or `settlesWithin`) ever fires.
 * Stalling the attempt instead of spinning frees the event loop so bun's
 * per-test timeout fails the test. Throwing does not work: the refresh loop
 * catches it and spins again.
 */
export function createTestRefresher(options: TestRefresherOptions): AsyncRefresher {
  let calls = 0;
  let reportedRunaway = false;
  return new AsyncRefresher({
    onRefresh: (abortSignal) => {
      calls += 1;
      if (calls > maxOnRefreshCalls) {
        if (!reportedRunaway) {
          reportedRunaway = true;
          console.error(`onRefresh called more than ${maxOnRefreshCalls} times`);
        }
        return new Promise<never>(() => {});
      }
      return options.onRefresh(abortSignal);
    },
    onError: options.onError,
  });
}
