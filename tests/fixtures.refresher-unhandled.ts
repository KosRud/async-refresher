/**
 * Subprocess body for `async-refresher/onerror-throws.test.ts`: an `onError`
 * that throws rejects the internal refresh loop's promise with a
 * `SuppressedError` and no handler. `bun test` fails any test with an
 * unhandled rejection even when a listener is attached, so the scenarios run
 * in the plain Bun runtime and report through
 * `process.on("unhandledRejection")`.
 */
import { AsyncRefresher } from "../src/async-refresher.ts";
import { waitForAttemptToSettle } from "./async-refresher.test-helpers.ts";
import { FixtureMode } from "./fixtures.modes.ts";
import type {
  AbortedOnErrorResult,
  ScenarioSnapshot,
  TwoPassResult,
  WaiterErrorResult,
} from "./types.ts";

// Shared state
// ----------------------------------------------------------------------------
const boom = new Error("onError threw");
const refreshError = new Error("refresh failed");
const unhandled: unknown[] = [];

process.on("unhandledRejection", (reason: unknown) => {
  unhandled.push(reason);
});

function serializeUnhandled(): unknown[] {
  return unhandled.map((reason) => {
    if (!(reason instanceof SuppressedError)) return String(reason);
    const primary = reason.error === boom ? "boom" : String(reason.error);
    const suppressed =
      reason.suppressed === refreshError
        ? "refresh"
        : String(reason.suppressed);
    return `${primary}/${suppressed}`;
  });
}

// Scenario runners
// ----------------------------------------------------------------------------
async function runThrowingOnErrorScenario(
  refresh: () => Promise<void>,
): Promise<TwoPassResult> {
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return refresh();
    },
    onError: () => {
      throw boom;
    },
  });

  const snapshot = (): ScenarioSnapshot => ({
    calls,
    isFresh: refresher.isFresh,
    unhandled: serializeUnhandled(),
  });

  refresher.refresh();
  await waitForAttemptToSettle();
  const first = snapshot();

  refresher.refresh();
  await waitForAttemptToSettle();
  const second = snapshot();

  return { first, second };
}

async function runWaiterErrorScenario(): Promise<WaiterErrorResult> {
  const refresher = new AsyncRefresher({
    onRefresh: () => Promise.reject(refreshError),
    onError: () => {
      throw boom;
    },
  });

  refresher.refresh();
  const result = await refresher.whenFreshOrError();

  await waitForAttemptToSettle();

  return {
    settledWithRefreshError: !result.ok && result.error === refreshError,
    isFresh: refresher.isFresh,
    unhandled: serializeUnhandled(),
  };
}

async function runAbortedOnErrorScenario(): Promise<AbortedOnErrorResult> {
  const gate = Promise.withResolvers<void>();
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      if (calls > 1) return Promise.resolve();
      return gate.promise.then(() => {
        throw refreshError;
      });
    },
    onError: () => {
      throw boom;
    },
  });

  const snapshot = (): ScenarioSnapshot => ({
    calls,
    isFresh: refresher.isFresh,
    unhandled: serializeUnhandled(),
  });

  refresher.refresh();
  refresher.markStale();
  gate.resolve();
  await waitForAttemptToSettle();
  const beforeRetry = snapshot();

  refresher.refreshIfStale();
  await waitForAttemptToSettle();
  const afterRetry = snapshot();

  return { beforeRetry, afterRetry };
}

// Dispatch
// ----------------------------------------------------------------------------
function parseMode(raw: string | undefined): FixtureMode {
  const mode = Object.values(FixtureMode).find((candidate) => candidate == raw);
  if (mode == undefined) throw new Error(`unknown mode: ${raw}`);
  return mode;
}

const scenarios: Record<FixtureMode, () => Promise<unknown>> = {
  [FixtureMode.asyncOnError]: () =>
    runThrowingOnErrorScenario(() => Promise.reject(refreshError)),
  [FixtureMode.syncOnError]: () =>
    runThrowingOnErrorScenario(() => {
      throw refreshError;
    }),
  [FixtureMode.whenFreshOrErrorOnError]: runWaiterErrorScenario,
  [FixtureMode.abortedOnError]: runAbortedOnErrorScenario,
};

console.log(JSON.stringify(await scenarios[parseMode(Bun.argv[2])]()));
