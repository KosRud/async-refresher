import { expect, test } from "bun:test";
import { AsyncRefresher } from "../../src/async-refresher.ts";
import type { AsyncRefresherResult } from "../../src/async-refresher.types.ts";
import {
  settlesWithin,
  waitForAttemptToSettle,
} from "../async-refresher.test-helpers.ts";

test("AsyncRefresher: whenFreshOrError() resolves immediately when fresh", async () => {
  const refresher = new AsyncRefresher({
    onRefresh: () => Promise.resolve(),
    onError: () => {},
  });

  expect(await settlesWithin(refresher.whenFreshOrError())).toBe(true);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: whenFreshOrError() resolves when an in-flight attempt succeeds", async () => {
  const gate = Promise.withResolvers<void>();
  const refresher = new AsyncRefresher({
    onRefresh: () => gate.promise,
    onError: () => {},
  });

  refresher.refresh();
  const result = refresher.whenFreshOrError();

  expect(await settlesWithin(result)).toBe(false);

  gate.resolve();
  await result;

  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: whenFreshOrError() settles with the failed attempt's error", async () => {
  const refreshError = new Error("refresh failed");
  const refresher = new AsyncRefresher({
    onRefresh: () => Promise.reject(refreshError),
    onError: () => {},
  });

  refresher.refresh();
  const result = refresher.whenFreshOrError();
  const fresh = refresher.whenFresh();

  expect(await result).toEqual({ ok: false, error: refreshError });
  expect(await settlesWithin(fresh)).toBe(false);
  expect(refresher.isFresh).toBe(false);
});

test("AsyncRefresher: deferred whenFreshOrError() stays pending until a trigger runs the work", async () => {
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return Promise.resolve();
    },
    onError: () => {},
  });

  refresher.markStale();
  const result = refresher.whenFreshOrError();

  expect(await settlesWithin(result)).toBe(false);
  expect(calls).toBe(0);

  refresher.refreshIfStale();
  await result;

  expect(calls).toBe(1);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: a failed attempt does not poison later whenFreshOrError() waiters", async () => {
  let shouldFail = true;
  const refresher = new AsyncRefresher({
    onRefresh: () =>
      shouldFail
        ? Promise.reject(new Error("refresh failed"))
        : Promise.resolve(),
    onError: () => {},
  });

  refresher.refresh();
  expect((await refresher.whenFreshOrError()).ok).toBe(false);
  expect(refresher.isFresh).toBe(false);

  shouldFail = false;
  refresher.refresh();
  await refresher.whenFreshOrError();

  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: whenFreshOrError() called from onError settles with the refresh error", async () => {
  const refreshError = new Error("refresh failed");
  let observed: AsyncRefresherResult | undefined;
  const refresher = new AsyncRefresher({
    onRefresh: () => Promise.reject(refreshError),
    onError: () => {
      void refresher.whenFreshOrError().then((result) => {
        observed = result;
      });
    },
  });

  refresher.refresh();
  await waitForAttemptToSettle();

  expect(observed).toEqual({ ok: false, error: refreshError });
});
