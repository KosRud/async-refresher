import type { AsyncRefresherResult } from "./async-refresher.types.ts";

const FRESH: AsyncRefresherResult = Object.freeze<{ ok: true }>({ ok: true });

interface AsyncRefresherOptions {
  onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  onError: (err: unknown) => void;
}

export class AsyncRefresher {
  /** Consumer's callback — can throw! */
  #onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  /** Consumer's callback — can throw! */
  #onError: (err: unknown) => void;
  #isStale = false;
  /** Result of the last refresh attempt. */
  refreshResult: AsyncRefresherResult = FRESH;
  /** Whether the refresh loop is currently in flight. */
  isLoopRunning = false;
  /** Abort signal source for the in-flight `onRefresh` callback. */
  #controller: AbortController | null = null;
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
    this.#isStale = true;
    this.#controller?.abort();
  }

  /**
   * Initiates a refresh IFF the tracked entity was marked stale since the last refresh.
   */
  refreshIfStale(): void {
    if (!this.#isStale) return;

    void this.#runRefreshLoop();
  }

  // Waiting for freshness
  // ----------------------------------------------------------------------------
  /**
   * Synchronous getter — "is it fresh *right now*".
   * @returns `true` if not stale and no refresh in flight, otherwise `false`.
   * */
  get isFresh(): boolean {
    return !this.#isStale && !this.isLoopRunning;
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
    if (this.isFresh) return Promise.resolve(FRESH);
    if (!this.refreshResult.ok) return Promise.resolve(this.refreshResult);

    return new Promise((resolve) => {
      this.#resultWaiters.push(resolve);
    });
  }

  // Refresh loop
  // ----------------------------------------------------------------------------

  async #runRefreshLoop(): Promise<void> {
    // Only one refresh loop can be live at any given time. An already running loop will
    // keep looping until `isFresh` becomes `true` anyway — no extra nudges needed.
    if (this.isLoopRunning) return;

    this.isLoopRunning = true;
    this.refreshResult = FRESH; // clear the previous attempt's error

    while (this.#isStale) {
      const result = await this.#oneRefreshAttempt();
      if (result == "error") return;
    }

    this.#refreshSuccess();
  }

  async #oneRefreshAttempt(): Promise<"ok" | "error"> {
    this.#isStale = false;
    this.#controller = new AbortController();

    try {
      await this.#onRefresh(this.#controller.signal);
    } catch (err) {
      this.#refreshError(err);
      return "error";
    }

    this.#controller = null;
    this.refreshResult = FRESH;

    return "ok";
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
    this.#controller = null;
    this.isLoopRunning = false;
    this.#isStale = false;

    if (this.isFresh) {
      this.#notifyFreshWaiters();
      this.#notifyResultWaiters(FRESH);
    }
  }

  #refreshError(error: unknown) {
    this.#controller = null;
    this.isLoopRunning = false;
    this.#isStale = true;

    const failure: AsyncRefresherResult = Object.freeze({
      ok: false,
      error: error,
    });
    this.refreshResult = failure;

    this.#notifyResultWaiters(failure);
    this.#notifyError(error); // consumer's callback — if it throws, fail fast (don't catch)
  }

  // Error handling
  // ----------------------------------------------------------------------------

  #notifyError(refreshError: unknown) {
    try {
      this.#onError(refreshError);
    } catch (handlerError) {
      throw new SuppressedError(handlerError, refreshError);
    }
  }
}
