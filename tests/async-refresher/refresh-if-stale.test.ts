import { expect, test } from "bun:test";
import { AsyncRefresher } from "../../src/async-refresher.ts";
import { waitForAttemptToSettle } from "../async-refresher.test-helpers.ts";

test("AsyncRefresher: refreshIfStale() retries after a failed refresh — failure does not latch fresh", async () => {
  let calls = 0;
  let shouldFail = true;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return shouldFail
        ? Promise.reject(new Error("refresh failed"))
        : Promise.resolve();
    },
    onError: () => {},
  });

  refresher.refresh();
  await waitForAttemptToSettle();
  expect(calls).toBe(1);
  expect(refresher.isFresh).toBe(false);

  // `refreshIfStale()` alone must retry: the failed attempt left the refresher
  // stale, and only a successful attempt may latch it fresh.
  shouldFail = false;
  refresher.refreshIfStale();
  await waitForAttemptToSettle();
  expect(calls).toBe(2);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: refreshIfStale() is a no-op while fresh", async () => {
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return Promise.resolve();
    },
    onError: () => {},
  });

  refresher.refresh();
  await waitForAttemptToSettle();
  expect(calls).toBe(1);
  expect(refresher.isFresh).toBe(true);

  refresher.refreshIfStale();
  await waitForAttemptToSettle();
  expect(calls).toBe(1);
  expect(refresher.isFresh).toBe(true);
});
