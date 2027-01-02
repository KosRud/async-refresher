import { expect } from "bun:test";
import { createTestRefresher, test } from "../async-refresher.test-helpers.ts";

test("AsyncRefresher: each invocation gets a fresh AbortSignal and markStale() aborts it synchronously", async () => {
  const gate = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  const observedAtAbort: boolean[] = [];
  let calls = 0;
  const refresher = createTestRefresher({
    onRefresh: (signal) => {
      calls += 1;
      signals.push(signal);
      if (calls > 1) return Promise.resolve();
      signal.addEventListener("abort", () => {
        observedAtAbort.push(signal.aborted);
      });
      return gate.promise;
    },
    onError: () => {},
  });

  refresher.refresh();
  expect(signals.length).toBe(1);
  expect(signals[0]?.aborted).toBe(false);

  refresher.markStale();
  expect(signals[0]?.aborted).toBe(true);
  expect(observedAtAbort).toEqual([true]);

  gate.resolve();
  await refresher.whenFresh();

  expect(calls).toBe(2);
  expect(signals[1]).not.toBe(signals[0]);
  expect(signals[1]?.aborted).toBe(false);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: refresh() while an attempt is in flight aborts its signal synchronously", async () => {
  const gate = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  let calls = 0;
  const refresher = createTestRefresher({
    onRefresh: (signal) => {
      calls += 1;
      signals.push(signal);
      return calls == 1 ? gate.promise : Promise.resolve();
    },
    onError: () => {},
  });

  refresher.refresh();
  refresher.refresh();
  expect(signals[0]?.aborted).toBe(true);
  expect(calls).toBe(1);

  gate.resolve();
  await refresher.whenFresh();

  expect(calls).toBe(2);
  expect(signals[1]?.aborted).toBe(false);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: markStale() after an attempt settled does not abort its signal", async () => {
  const signals: AbortSignal[] = [];
  const refresher = createTestRefresher({
    onRefresh: (signal) => {
      signals.push(signal);
      return Promise.resolve();
    },
    onError: () => {},
  });

  refresher.refresh();
  await refresher.whenFresh();
  expect(signals[0]?.aborted).toBe(false);

  refresher.markStale();
  expect(signals[0]?.aborted).toBe(false);
});

test("AsyncRefresher: a callback that bails gracefully on abort reruns without onError", async () => {
  const signals: AbortSignal[] = [];
  const errors: unknown[] = [];
  let calls = 0;
  const refresher = createTestRefresher({
    onRefresh: (signal) => {
      calls += 1;
      signals.push(signal);
      if (calls > 1) return Promise.resolve();
      return new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve());
      });
    },
    onError: (err) => {
      errors.push(err);
    },
  });

  refresher.refresh();
  const fresh = refresher.whenFresh();
  const result = refresher.whenFreshOrError();

  refresher.markStale();
  expect(signals[0]?.aborted).toBe(true);

  await fresh;
  expect(await result).toEqual({ ok: true });

  expect(calls).toBe(2);
  expect(signals[1]).not.toBe(signals[0]);
  expect(signals[1]?.aborted).toBe(false);
  expect(errors).toEqual([]);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: a callback that ignores the signal still reruns after markStale()", async () => {
  const gate = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  let calls = 0;
  const refresher = createTestRefresher({
    onRefresh: (signal) => {
      calls += 1;
      signals.push(signal);
      return calls == 1 ? gate.promise : Promise.resolve();
    },
    onError: () => {},
  });

  refresher.refresh();
  const fresh = refresher.whenFresh();
  refresher.markStale();
  expect(signals[0]?.aborted).toBe(true);

  gate.resolve();
  await fresh;

  expect(calls).toBe(2);
  expect(signals[1]?.aborted).toBe(false);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: repeated markStale() during one attempt aborts once and reruns once", async () => {
  const gate = Promise.withResolvers<void>();
  let aborts = 0;
  let calls = 0;
  const refresher = createTestRefresher({
    onRefresh: (signal) => {
      calls += 1;
      if (calls > 1) return Promise.resolve();
      signal.addEventListener("abort", () => {
        aborts += 1;
      });
      return gate.promise;
    },
    onError: () => {},
  });

  refresher.refresh();
  refresher.markStale();
  refresher.markStale();
  refresher.refresh();
  expect(aborts).toBe(1);

  gate.resolve();
  await refresher.whenFresh();

  expect(calls).toBe(2);
  expect(aborts).toBe(1);
  expect(refresher.isFresh).toBe(true);
});
