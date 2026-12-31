import { expect, test } from "bun:test";
import { AsyncRefresher } from "../../src/async-refresher.ts";
import {
  settlesWithin,
  waitForAttemptToSettle,
} from "../async-refresher.test-helpers.ts";

test("AsyncRefresher: whenFreshOrError() settles immediately with the retained error and starts no new attempt", async () => {
  const refreshError = new Error("refresh failed");
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return Promise.reject(refreshError);
    },
    onError: () => {},
  });

  refresher.refresh();
  await waitForAttemptToSettle();
  expect(calls).toBe(1);
  expect(refresher.isFresh).toBe(false);

  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: refreshError,
  });
  expect(calls).toBe(1);
});

test("AsyncRefresher: a null-ish refresh error is retained and fast-settles", async () => {
  for (const nullish of [undefined, null] as const) {
    let calls = 0;
    const refresher = new AsyncRefresher({
      onRefresh: () => {
        calls += 1;
        return Promise.reject(nullish);
      },
      onError: () => {},
    });

    refresher.refresh();
    await waitForAttemptToSettle();
    expect(calls).toBe(1);
    expect(refresher.isFresh).toBe(false);

    expect(await refresher.whenFreshOrError()).toEqual({
      ok: false,
      error: nullish,
    });
    expect(calls).toBe(1);
  }
});

test("AsyncRefresher: a successful attempt clears the retained error", async () => {
  const refreshError = new Error("refresh failed");
  let shouldFail = true;
  const refresher = new AsyncRefresher({
    onRefresh: () =>
      shouldFail ? Promise.reject(refreshError) : Promise.resolve(),
    onError: () => {},
  });

  refresher.refresh();
  await waitForAttemptToSettle();
  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: refreshError,
  });

  shouldFail = false;
  refresher.refresh();
  await waitForAttemptToSettle();
  expect(refresher.isFresh).toBe(true);
  expect(await settlesWithin(refresher.whenFreshOrError())).toBe(true);

  refresher.markStale();
  const result = refresher.whenFreshOrError();
  expect(await settlesWithin(result)).toBe(false);

  refresher.refreshIfStale();
  await result;
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: a retry in flight beats the retained error", async () => {
  const refreshError = new Error("refresh failed");
  const retryGate = Promise.withResolvers<void>();
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return calls == 1 ? Promise.reject(refreshError) : retryGate.promise;
    },
    onError: () => {},
  });

  refresher.refresh();
  await waitForAttemptToSettle();
  expect(calls).toBe(1);

  refresher.refresh();
  const result = refresher.whenFreshOrError();
  expect(await settlesWithin(result)).toBe(false);

  retryGate.resolve();
  await result;

  expect(calls).toBe(2);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: a failing retry settles with the retry's error, not the retained one", async () => {
  const firstError = new Error("first failure");
  const secondError = new Error("second failure");
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return Promise.reject(calls == 1 ? firstError : secondError);
    },
    onError: () => {},
  });

  refresher.refresh();
  await waitForAttemptToSettle();
  expect(calls).toBe(1);

  refresher.refresh();
  const result = await refresher.whenFreshOrError();
  expect(result).toEqual({ ok: false, error: secondError });
  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: secondError,
  });
  expect(calls).toBe(2);
});
