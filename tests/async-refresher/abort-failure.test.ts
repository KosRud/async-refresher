import { expect, test } from "bun:test";
import { AsyncRefresher } from "../../src/async-refresher.ts";
import {
  settlesWithin,
  waitForAttemptToSettle,
} from "../async-refresher.test-helpers.ts";

test("AsyncRefresher: a rejection after abort latches the error and stops the loop", async () => {
  const refreshError = new Error("refresh failed");
  const gate = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  const errors: unknown[] = [];
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: (signal) => {
      calls += 1;
      signals.push(signal);
      if (calls > 1) return Promise.resolve();
      return gate.promise.then(() => {
        throw refreshError;
      });
    },
    onError: (err) => {
      errors.push(err);
    },
  });

  refresher.refresh();
  const fresh = refresher.whenFresh();
  refresher.markStale();
  expect(signals[0]?.aborted).toBe(true);

  gate.resolve();
  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: refreshError,
  });
  await waitForAttemptToSettle();

  expect(calls).toBe(1);
  expect(errors).toEqual([refreshError]);
  expect(refresher.isFresh).toBe(false);
  expect(await settlesWithin(fresh)).toBe(false);
  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: refreshError,
  });

  refresher.refreshIfStale();
  await refresher.whenFresh();

  expect(calls).toBe(2);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: a synchronous throw after abort latches the error and stops the loop", async () => {
  const refreshError = new Error("refresh failed");
  const errors: unknown[] = [];
  let calls = 0;
  const refresher = new AsyncRefresher({
    onRefresh: (signal) => {
      calls += 1;
      if (calls > 1) return Promise.resolve();
      refresher.markStale();
      expect(signal.aborted).toBe(true);
      throw refreshError;
    },
    onError: (err) => {
      errors.push(err);
    },
  });

  refresher.refresh();
  await waitForAttemptToSettle();

  expect(calls).toBe(1);
  expect(errors).toEqual([refreshError]);
  expect(refresher.isFresh).toBe(false);
  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: refreshError,
  });

  refresher.refresh();
  await refresher.whenFresh();

  expect(calls).toBe(2);
  expect(refresher.isFresh).toBe(true);
});

test("AsyncRefresher: onError retry after an aborted abnormal throw starts a fresh attempt without overlap", async () => {
  for (const trigger of ["refreshIfStale", "refresh"] as const) {
    const refreshError = new Error("refresh failed");
    const firstGate = Promise.withResolvers<void>();
    const secondGate = Promise.withResolvers<void>();
    const signals: AbortSignal[] = [];
    const errors: unknown[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let calls = 0;
    const refresher = new AsyncRefresher({
      onRefresh: (signal) => {
        calls += 1;
        signals.push(signal);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const first = calls == 1;
        const gate = first ? firstGate : secondGate;
        return gate.promise.then(() => {
          inFlight -= 1;
          if (first) throw refreshError;
        });
      },
      onError: (err) => {
        errors.push(err);
        refresher[trigger]();
      },
    });

    refresher.refresh();
    const resultBefore = refresher.whenFreshOrError();
    refresher.markStale();
    expect(signals[0]?.aborted).toBe(true);

    firstGate.resolve();
    expect(await resultBefore).toEqual({ ok: false, error: refreshError });
    expect(errors).toEqual([refreshError]);

    expect(calls).toBe(2);
    expect(signals[1]).not.toBe(signals[0]);
    expect(signals[1]?.aborted).toBe(false);
    expect(inFlight).toBe(1);
    expect(maxInFlight).toBe(1);

    const resultAfter = refresher.whenFreshOrError();
    expect(await settlesWithin(resultAfter)).toBe(false);

    secondGate.resolve();
    expect(await resultAfter).toEqual({ ok: true });
    await refresher.whenFresh();
    await waitForAttemptToSettle();

    expect(calls).toBe(2);
    expect(maxInFlight).toBe(1);
    expect(errors).toEqual([refreshError]);
    expect(refresher.isFresh).toBe(true);
  }
});

test("AsyncRefresher: an aborted abnormal failure stays latched until a later manual trigger", async () => {
  for (const trigger of ["refreshIfStale", "refresh"] as const) {
    const refreshError = new Error("refresh failed");
    const gate = Promise.withResolvers<void>();
    const signals: AbortSignal[] = [];
    const errors: unknown[] = [];
    let calls = 0;
    const refresher = new AsyncRefresher({
      onRefresh: (signal) => {
        calls += 1;
        signals.push(signal);
        if (calls > 1) return Promise.resolve();
        return gate.promise.then(() => {
          throw refreshError;
        });
      },
      onError: (err) => {
        errors.push(err);
      },
    });

    refresher.refresh();
    const fresh = refresher.whenFresh();
    refresher.markStale();
    expect(signals[0]?.aborted).toBe(true);

    gate.resolve();
    await waitForAttemptToSettle();

    expect(calls).toBe(1);
    expect(errors).toEqual([refreshError]);
    expect(refresher.isFresh).toBe(false);
    expect(await refresher.whenFreshOrError()).toEqual({
      ok: false,
      error: refreshError,
    });
    expect(calls).toBe(1);
    expect(await settlesWithin(fresh)).toBe(false);

    refresher[trigger]();
    await fresh;

    expect(calls).toBe(2);
    expect(signals[1]?.aborted).toBe(false);
    expect(refresher.isFresh).toBe(true);
    expect(await refresher.whenFreshOrError()).toEqual({ ok: true });
  }
});

test("AsyncRefresher: an AbortError thrown while the signal is not aborted is an abnormal failure", async () => {
  const abortError = new DOMException("refresh aborted", "AbortError");
  const signals: AbortSignal[] = [];
  const errors: unknown[] = [];
  const refresher = new AsyncRefresher({
    onRefresh: (signal) => {
      signals.push(signal);
      return Promise.reject(abortError);
    },
    onError: (err) => {
      errors.push(err);
    },
  });

  refresher.refresh();
  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: abortError,
  });

  expect(signals.length).toBe(1);
  expect(signals[0]?.aborted).toBe(false);
  expect(errors).toEqual([abortError]);
  expect(refresher.isFresh).toBe(false);
  expect(await refresher.whenFreshOrError()).toEqual({
    ok: false,
    error: abortError,
  });
});
