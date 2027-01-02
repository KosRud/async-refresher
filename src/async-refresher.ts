import { AsyncRefresherResult } from "./async-refresher.types.ts";
import { isMarkedUncatchable } from "./async-refresher.uncatchable-error.ts";

interface AsyncRefresherOptions {
  onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  onError: (err: unknown) => void;
}

export class AsyncRefresher {
  /** Consumer's callback — can throw! */
  #onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  /** Consumer's callback — can throw! */
  #onError: (err: unknown) => void;
  #isFresh = true;
  /** Result of the last refresh attempt. */
  #refreshResult: AsyncRefresherResult = AsyncRefresherResult.OK;
  /** Whether the refresh loop is currently in flight. */
  #isLoopRunning = false;
  #isOngoingRefreshStale = false;
  /** Abort signal source for the in-flight `onRefresh` callback. */
  #abortController: AbortController | null = null;
  /** Waiters from {@link whenFresh}. */
  #freshWaiters: (() => void)[] = [];
  /** Waiters from {@link whenFreshOrError}. */
  #resultWaiters: ((result: AsyncRefresherResult) => void)[] = [];

  constructor(options: AsyncRefresherOptions) {
    this.#onRefresh = options.onRefresh;
    this.#onError = options.onError;
  }

  // Triggering a refresh
  // ----------------------------------------------------------------------------
  /** Exactly {@link markStale} + {@link refreshIfStale}. */
  refresh(): void {
    this.markStale();
    this.refreshIfStale();
  }

  /**
   * Marks stale and aborts ongoing refresh callbacks. Does NOT trigger a
   * refresh.
   */
  markStale(): void {
    this.#isFresh = false;
    this.#isOngoingRefreshStale = true;
    this.#abortController?.abort();
  }

  /**
   * Initiates a refresh IFF the tracked entity was marked stale since the last refresh.
   */
  refreshIfStale(): void {
    if (this.#isFresh) return;

    void this.#runRefreshLoop();
  }

  // Waiting for freshness
  // ----------------------------------------------------------------------------
  /**
   * Synchronous getter — "is it fresh *right now*".
   * @returns `true` if not stale and no refresh in flight, otherwise `false`.
   * */
  get isFresh(): boolean {
    return this.#isFresh;
  }

  /**
   * Resolved when {@link isFresh} becomes (or already is) `true`. Waits
   * silently through errors in the `onRefresh` callback.
   */
  whenFresh(): Promise<void> {
    if (this.isFresh) return Promise.resolve();

    return new Promise((resolve) => {
      this.#freshWaiters.push(resolve);
    });
  }

  /**
   * Resolves when (any of these):
   * - `isFresh` becomes (or already is) `true`
   * - `onRefresh` callback throws — the error is caught and returned as value
   *
   * Will resolve immediately with the retained error if (all of these):
   * - The last invocation of `onRefresh` callback threw.
   * - No new refresh attempt is pending, i.e. no {@link refreshIfStale}/{@link refresh}
   *   was called since `onRefresh` threw.
   * @returns
   *   - `{ ok: true }` → {@link isFresh} became (or already was) `true`.
   *   - `{ ok: false, error }` → the last invocation of the `onRefresh` callback threw
   */
  whenFreshOrError(): Promise<AsyncRefresherResult> {
    if (this.isFresh) return Promise.resolve(AsyncRefresherResult.OK);
    if (!this.#refreshResult.ok) return Promise.resolve(this.#refreshResult);

    return new Promise((resolve) => {
      this.#resultWaiters.push(resolve);
    });
  }

  // Refresh loop
  // ----------------------------------------------------------------------------

  async #runRefreshLoop(): Promise<void> {
    // Only one refresh loop can be live at any given time. An already running loop will
    // keep looping until `isFresh` becomes `true` anyway — no extra nudges needed.
    if (this.#isLoopRunning) return;
    this.#isLoopRunning = true;

    const result = await this.#refreshLoop();

    this.#isLoopRunning = false;
    this.#abortController = null;

    // Invoke the refresh outcome AFTER setting `#isLoopRunning=false`
    // The `onError` callback must see a settled refresh loop, so it can
    // initiate a new refresh immediately from inside the callback.
    if (result.ok) this.#refreshSuccess();
    else this.#refreshError(result.error);
  }

  async #refreshLoop(): Promise<AsyncRefresherResult> {
    // Endless looping on repeated invalidation is by design; only a thrown
    // `onRefresh` ends the loop early.
    while (!this.#isFresh) {
      const result = await this.#oneRefreshAttempt();
      if (!result.ok) return result;
    }

    return AsyncRefresherResult.OK;
  }

  async #oneRefreshAttempt(): Promise<AsyncRefresherResult> {
    this.#isOngoingRefreshStale = false;
    this.#abortController = new AbortController();
    this.#refreshResult = AsyncRefresherResult.OK; // clear the previous attempt's error

    try {
      await this.#onRefresh(this.#abortController.signal);
    } catch (err) {
      if (isMarkedUncatchable(err)) throw err;
      return { ok: false, error: err };
    }

    // This attempt could be invalidated while in flight.
    if (!this.#isOngoingRefreshStale) this.#isFresh = true;

    return AsyncRefresherResult.OK;
  }

  // Notify waiters
  // ----------------------------------------------------------------------------

  #notifyFreshWaiters() {
    const freshWaiters = this.#freshWaiters;
    this.#freshWaiters = [];
    for (const notify of freshWaiters) notify();
  }

  #notifyResultWaiters(result: AsyncRefresherResult) {
    const resultWaiters = this.#resultWaiters;
    this.#resultWaiters = [];
    for (const waiter of resultWaiters) waiter(result);
  }

  // Settle a refresh
  // ----------------------------------------------------------------------------

  #refreshSuccess() {
    this.#notifyFreshWaiters();
    this.#notifyResultWaiters(AsyncRefresherResult.OK);
  }

  #refreshError(error: unknown) {
    const failure: AsyncRefresherResult = Object.freeze({
      ok: false,
      error: error,
    });
    this.#refreshResult = failure;

    this.#notifyResultWaiters(failure);
    this.#notifyError(error);
  }

  // Error handling
  // ----------------------------------------------------------------------------

  /**
   * `onError` is the consumer's callback. If it throws, don't suppress — fail fast.
   * However, instead of simply letting the error escape into the consumer's code, we
   * wrap it into a `SuppressedError` and attach the original error from `onRefresh`
   * callback, which caused `onError` to be invoked in the first place.
   */
  #notifyError(refreshError: unknown) {
    try {
      this.#onError(refreshError);
    } catch (handlerError) {
      throw new SuppressedError(handlerError, refreshError);
    }
  }
}
