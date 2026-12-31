import { fileURLToPath } from "node:url";
import { expect, test } from "bun:test";
import { FixtureMode } from "../fixtures.modes.ts";
import type {
  AbortedOnErrorResult,
  TwoPassResult,
  WaiterErrorResult,
} from "../types.ts";

const fixtureTimeoutMs = 10_000;
const suppressedFailureLabel = "boom/refresh";

async function runFixture<T>(mode: FixtureMode): Promise<T> {
  const fixture = fileURLToPath(
    new URL("../fixtures.refresher-unhandled.ts", import.meta.url),
  );
  // A wedged fixture (e.g. a refresher bug leaving a promise pending) would
  // otherwise hang the test forever; the timeout kill surfaces as a non-zero
  // exit code below.
  const proc = Bun.spawn([process.execPath, "run", fixture, mode], {
    stdout: "pipe",
    stderr: "pipe",
    timeout: fixtureTimeoutMs,
  });

  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  const code = await proc.exited;

  if (code != 0) {
    const cause =
      proc.signalCode != null
        ? `killed by ${proc.signalCode}`
        : `exit code ${code}`;
    throw new Error(`fixture ${mode} ${cause}: ${stderr}`);
  }
  return JSON.parse(stdout) as T;
}

test("AsyncRefresher: throwing onError escapes as unhandled rejection and does not wedge", async () => {
  const { first, second } = await runFixture<TwoPassResult>(
    FixtureMode.asyncOnError,
  );

  expect(first.calls).toBe(1);
  expect(first.isFresh).toBe(false);
  expect(first.unhandled).toEqual([suppressedFailureLabel]);

  expect(second.calls).toBe(2);
  expect(second.isFresh).toBe(false);
  expect(second.unhandled).toEqual([
    suppressedFailureLabel,
    suppressedFailureLabel,
  ]);
});

test("AsyncRefresher: sync-throwing refresh does not wedge even when onError throws", async () => {
  const { first, second } = await runFixture<TwoPassResult>(
    FixtureMode.syncOnError,
  );

  expect(first.calls).toBe(1);
  expect(first.isFresh).toBe(false);
  expect(first.unhandled).toEqual([suppressedFailureLabel]);

  expect(second.calls).toBe(2);
  expect(second.isFresh).toBe(false);
  expect(second.unhandled).toEqual([
    suppressedFailureLabel,
    suppressedFailureLabel,
  ]);
});

test("AsyncRefresher: throwing onError still settles whenFreshOrError() waiters with the refresh error", async () => {
  const result = await runFixture<WaiterErrorResult>(
    FixtureMode.whenFreshOrErrorOnError,
  );

  expect(result.settledWithRefreshError).toBe(true);
  expect(result.isFresh).toBe(false);
  expect(result.unhandled).toEqual([suppressedFailureLabel]);
});

test("AsyncRefresher: throwing onError after an aborted abnormal failure escapes as SuppressedError and does not wedge", async () => {
  const { beforeRetry, afterRetry } = await runFixture<AbortedOnErrorResult>(
    FixtureMode.abortedOnError,
  );

  expect(beforeRetry).toEqual({
    calls: 1,
    isFresh: false,
    unhandled: [suppressedFailureLabel],
  });
  expect(afterRetry).toEqual({
    calls: 2,
    isFresh: true,
    unhandled: [suppressedFailureLabel],
  });
});
