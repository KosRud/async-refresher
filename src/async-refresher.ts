import type { AsyncRefresherResult } from "./async-refresher.types.ts";

const FRESH: AsyncRefresherResult = Object.freeze<{ ok: true }>({ ok: true });

interface AsyncRefresherOptions {
  onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  onError: (err: unknown) => void;
}

/**
 * Async refresher that serializes work for a single entity. At most one
 * refresh is in flight at a time; stale marks arriving during a refresh
 * abort the in-flight invocation and cause another iteration to run after it
 * settles.
 *
 * Triggering:
 * - `refresh()` marks stale and kicks off work in one step — exactly
 *   `markStale()` + `refreshIfStale()`.
 * - `markStale()` marks stale and aborts the in-flight invocation's
 *   `AbortSignal`, without running work; a separate `refreshIfStale()` call
 *   (from a different trigger, for example a client request) kicks off the
 *   work. `markStale()` during in-flight work still causes a re-run via the
 *   same serialization loop.
 *
 * Failure semantics:
 * - Each invocation gets its own `AbortSignal`. To cancel, `onRefresh`
 *   observes `abortSignal.aborted` and returns normally — the stale flag
 *   alone decides whether the loop re-runs.
 * - A throw is always a failure, even when the signal was aborted. A failed
 *   refresh keeps the stale mark, releases the in-flight flag, calls
 *   `onError`, and stops. The next trigger retries it — including a
 *   `refreshIfStale()`/`refresh()` called from inside `onError`.
 * - `onError` is the consumer's failure policy. If it throws, a
 *   `SuppressedError` (onError's error primary, refresh error suppressed)
 *   escapes as an unhandled rejection on purpose; the refresher still resets
 *   so later triggers run.
 * - The failure is retained until the next attempt starts — a
 *   `refreshIfStale()`/`refresh()` call clears it. While retained,
 *   `whenFreshOrError()` settles with it immediately.
 */
export class AsyncRefresher {
  #onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  #onError: (err: unknown) => void;
  #needed = false;
  #result: AsyncRefresherResult = FRESH;
  #running = false;
  #controller: AbortController | null = null;
  #freshWaiters: (() => void)[] = [];
  #resultWaiters: {
    resolve: (result: AsyncRefresherResult) => void;
  }[] = [];

  constructor(options: AsyncRefresherOptions) {
    this.#onRefresh = options.onRefresh;
    this.#onError = options.onError;
  }

  // Triggering
  // ----------------------------------------------------------------------------
  /** Mark stale and immediately kick off refresh. Exactly `markStale()` + `refreshIfStale()`. */
  refresh(): void {
    this.markStale();
    this.refreshIfStale();
  }

  /**
   * Mark stale WITHOUT kicking off refresh, aborting the in-flight
   * invocation's `AbortSignal` synchronously. Use when the trigger for
   * running the work is external (for example a client request), not the
   * same event that marks the tracked entity stale.
   */
  markStale(): void {
    this.#needed = true;
    this.#controller?.abort();
  }

  /** If stale and not already running, kick off refresh. No-op if fresh or already in-flight. */
  refreshIfStale(): void {
    if (!this.#needed) return;
    this.#kickOff();
  }

  // Waiting
  // ----------------------------------------------------------------------------
  /** True if not stale and no refresh in flight. */
  get isFresh(): boolean {
    return !this.#needed && !this.#running;
  }

  /**
   * Resolves when the `isFresh` getter turns true: stale mark cleared AND no
   * work in flight. Never rejects, and never resolves while merely
   * stale-mid-flight. While marked stale with no refresh in flight, it may
   * stay pending indefinitely until an external trigger runs the work.
   */
  whenFresh(): Promise<void> {
    if (this.isFresh) return Promise.resolve();
    return new Promise((resolve) => {
      this.#freshWaiters.push(resolve);
    });
  }

  /**
   * Resolves with the result when freshness is reached or a failure blocks
   * it. Check order:
   * - fresh → `{ ok: true }` immediately;
   * - attempt in flight → waits for that attempt's result (a retained
   *   failure from an earlier attempt does not preempt it);
   * - idle after a failed attempt → `{ ok: false, error }` immediately with
   *   that attempt's error and starts no new attempt;
   * - otherwise waits for the next attempt: success → `{ ok: true }`,
   *   failure → `{ ok: false, error }`; may stay pending if no trigger ever
   *   comes.
   */
  whenFreshOrError(): Promise<AsyncRefresherResult> {
    if (this.isFresh) return Promise.resolve(FRESH);
    if (!this.#result.ok) return Promise.resolve(this.#result);
    return new Promise((resolve) => {
      this.#resultWaiters.push({ resolve });
    });
  }

  // Refresh loop
  // ----------------------------------------------------------------------------
  #kickOff() {
    if (this.#running) return;
    // `#running` must be set before the loop body runs: a synchronously
    // throwing refresh releases it in the same synchronous tick, and a later
    // assignment would leave the in-flight flag stuck true forever.
    this.#running = true;
    this.#result = FRESH;
    void this.#runAttempts();
  }

  async #runAttempts(): Promise<void> {
    while (this.#needed) {
      this.#needed = false;
      const controller = new AbortController();
      this.#controller = controller;
      try {
        await this.#onRefresh(controller.signal);
      } catch (err) {
        // Cleared before onError: a retry kicked off from the handler
        // installs its own controller.
        this.#controller = null;
        // The re-marked stale state must wait for the next trigger, not
        // satisfy the while condition again as a hot retry spin.
        this.#needed = true;
        const failure: AsyncRefresherResult = Object.freeze<{
          ok: false;
          error: unknown;
        }>({ ok: false, error: err });
        this.#result = failure;
        // Settle awaiters before onError: a throwing handler must not rob
        // them of the real refresh error.
        this.#failResultWaiters(failure);
        // Release before onError so the handler sees a concluded attempt:
        // `whenFreshOrError()` fast-settles, `refreshIfStale()` retries.
        this.#releaseRunning();
        this.#notifyError(err);
        return;
      }
      this.#controller = null;
      this.#result = FRESH;
    }
    this.#releaseRunning();
  }

  #releaseRunning() {
    this.#running = false;
    this.#settleWaiters();
  }

  #settleWaiters() {
    if (!this.isFresh) return;
    const freshWaiters = this.#freshWaiters;
    const resultWaiters = this.#resultWaiters;
    this.#freshWaiters = [];
    this.#resultWaiters = [];
    for (const notify of freshWaiters) notify();
    for (const waiter of resultWaiters) waiter.resolve(FRESH);
  }

  #failResultWaiters(failure: AsyncRefresherResult) {
    const waiters = this.#resultWaiters;
    this.#resultWaiters = [];
    for (const waiter of waiters) waiter.resolve(failure);
  }

  #notifyError(refreshError: unknown) {
    try {
      this.#onError(refreshError);
    } catch (onErrorError) {
      throw new SuppressedError(onErrorError, refreshError);
    }
  }
}
