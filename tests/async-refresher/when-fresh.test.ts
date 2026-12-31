import { expect, test } from "bun:test";
import { AsyncRefresher } from "../../src/async-refresher.ts";
import { settlesWithin } from "../async-refresher.test-helpers.ts";

test("AsyncRefresher: whenFresh() resolves immediately when fresh", async () => {
  const refresher = new AsyncRefresher({
    onRefresh: () => Promise.resolve(),
    onError: () => {},
  });

  expect(await settlesWithin(refresher.whenFresh())).toBe(true);
});

test("AsyncRefresher: whenFresh() resolves on the fresh transition", async () => {
  const gate = Promise.withResolvers<void>();
  const errors: unknown[] = [];
  const refresher = new AsyncRefresher({
    onRefresh: () => gate.promise,
    onError: (err) => {
      errors.push(err);
    },
  });

  refresher.refresh();
  const freshPromise = refresher.whenFresh();

  expect(refresher.isFresh).toBe(false);
  expect(await settlesWithin(freshPromise)).toBe(false);

  gate.resolve();
  await freshPromise;

  expect(refresher.isFresh).toBe(true);
  expect(errors).toEqual([]);
});

test("AsyncRefresher: whenFresh() does not resolve while a re-marked run is pending", async () => {
  const firstGate = Promise.withResolvers<void>();
  const secondGate = Promise.withResolvers<void>();
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return calls == 1 ? firstGate.promise : secondGate.promise;
    },
    onError: () => {},
  });

  refresher.refresh();
  refresher.markStale();
  const freshPromise = refresher.whenFresh();

  firstGate.resolve();
  expect(await settlesWithin(freshPromise)).toBe(false);
  expect(calls).toBe(2);

  secondGate.resolve();
  await freshPromise;

  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: deferred whenFresh() stays pending until a trigger runs the work", async () => {
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return Promise.resolve();
    },
    onError: () => {},
  });

  refresher.markStale();
  const freshPromise = refresher.whenFresh();

  expect(await settlesWithin(freshPromise)).toBe(false);
  expect(calls).toBe(0);

  refresher.refreshIfStale();
  await freshPromise;

  expect(calls).toBe(1);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: failed refresh stays stale, whenFresh() waiters keep waiting, next trigger retries", async () => {
  const errors: unknown[] = [];
  let calls = 0;
  let shouldFail = true;
  const refresher = new AsyncRefresher({
    onRefresh: () => {
      calls += 1;
      return shouldFail
        ? Promise.reject(new Error("refresh failed"))
        : Promise.resolve();
    },
    onError: (err) => {
      errors.push(err);
    },
  });

  refresher.refresh();
  const freshPromise = refresher.whenFresh();

  expect(await settlesWithin(freshPromise)).toBe(false);
  expect(calls).toBe(1);
  expect(errors.length).toBe(1);
  expect(refresher.isFresh).toBe(false);

  shouldFail = false;
  refresher.refresh();
  await freshPromise;

  expect(calls).toBe(2);
  expect(errors.length).toBe(1);
  expect(refresher.isFresh).toBe(true);
});
