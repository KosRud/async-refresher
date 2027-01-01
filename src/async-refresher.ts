import type { AsyncRefresherResult } from "./async-refresher.types.ts";

const FRESH: AsyncRefresherResult = Object.freeze<{ ok: true }>({ ok: true });

interface AsyncRefresherOptions {
  onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  onError: (err: unknown) => void;
}

export class AsyncRefresher {
  #onRefresh: (abortSignal: AbortSignal) => Promise<void>;
  #onError: (err: unknown) => void;
  #isStale = false;
  #result: AsyncRefresherResult = FRESH;
  #inFlight = false;
  #controller: AbortController | null = null;
  #freshWaiters: (() => void)[] = [];
  #resultWaiters: ((result: AsyncRefresherResult) => void)[] = [];

  constructor(options: AsyncRefresherOptions) {
    this.#onRefresh = options.onRefresh;
    this.#onError = options.onError;
  }

  // Triggering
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
    void this.#startRefresh();
  }

  // Waiting
  // ----------------------------------------------------------------------------
  /**
   * Synchronous getter — "is it fresh *right now*".
   * @returns `true` if not stale and no refresh in flight, otherwise `false`.
   * */
  get isFresh(): boolean {
    return !this.#isStale && !this.#inFlight;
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
    if (!this.#result.ok) return Promise.resolve(this.#result);

    return new Promise((resolve) => {
      this.#resultWaiters.push(resolve);
    });
  }

  // Refresh loop
  // ----------------------------------------------------------------------------
  async #startRefresh() {
    // An  already-running refresh will loop until `isFresh` becomes `true` anyway, no
    // extra nudge needed.
    if (this.#inFlight) return;

    this.#inFlight = true;
    this.#result = FRESH; // clear the previous attempt's error

    while (this.#isStale) {
      this.#isStale = false;
      this.#controller = new AbortController();
      try {
        await this.#onRefresh(this.#controller.signal);
      } catch (err) {
        this.#failAttempt(err);
        return;
      }
      this.#controller = null;
      this.#result = FRESH;
    }

    this.declareRefreshSettled();
  }

  #failAttempt(err: unknown) {
    this.#controller = null;
    this.#isStale = true;
    const failure: AsyncRefresherResult = Object.freeze({
      ok: false,
      error: err,
    });
    this.#result = failure;
    this.#notifyResultWaiters(failure);
    this.declareRefreshSettled();
    this.#notifyError(err); // consumer's callback = can throw
  }

  declareRefreshSettled() {
    this.#inFlight = false;

    if (!this.isFresh) return;

    this.#notifyFreshWaiters();
    this.#notifyResultWaiters(FRESH);
  }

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

  #notifyError(refreshError: unknown) {
    try {
      this.#onError(refreshError);
    } catch (handlerError) {
      throw new SuppressedError(handlerError, refreshError);
    }
  }
}
