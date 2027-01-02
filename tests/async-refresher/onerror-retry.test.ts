import { expect } from "bun:test";
import { createTestRefresher, test } from "../async-refresher.test-helpers.ts";

test("AsyncRefresher: a retry triggered from onError runs", async () => {
  for (const trigger of ["refreshIfStale", "refresh"] as const) {
    let calls = 0;
    let shouldFail = true;
    const refresher = createTestRefresher({
      onRefresh: () => {
        calls += 1;
        return shouldFail
          ? Promise.reject(new Error("refresh failed"))
          : Promise.resolve();
      },
      onError: () => {
        shouldFail = false;
        refresher[trigger]();
      },
    });

    refresher.refresh();
    await refresher.whenFresh();

    expect(calls).toBe(2);
    expect(refresher.isFresh).toBe(true);
  }
});

test("AsyncRefresher: sync-throwing refresh retried from onError does not wedge", async () => {
  let calls = 0;
  const refresher = createTestRefresher({
    onRefresh: () => {
      calls += 1;
      if (calls == 1) throw new Error("refresh failed");
      return Promise.resolve();
    },
    onError: () => {
      refresher.refreshIfStale();
    },
  });

  refresher.refresh();
  await refresher.whenFresh();

  expect(calls).toBe(2);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: a retry from onError does not rob in-flight whenFreshOrError() waiters", async () => {
  const firstError = new Error("first failure");
  let calls = 0;
  const refresher = createTestRefresher({
    onRefresh: () => {
      calls += 1;
      return calls == 1 ? Promise.reject(firstError) : Promise.resolve();
    },
    onError: () => {
      refresher.refreshIfStale();
    },
  });

  refresher.refresh();
  const result = refresher.whenFreshOrError();

  expect(await result).toEqual({ ok: false, error: firstError });

  await refresher.whenFresh();
  expect(calls).toBe(2);
  expect(refresher.isFresh).toBe(true);
});
