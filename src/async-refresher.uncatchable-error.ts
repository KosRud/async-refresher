const uncatchableError = Symbol("AsyncRefresher.uncatchableError");

/**
 * An escape hatch for tests ONLY — an error marked uncatchable will be re-thrown
 * by `AsyncRefresher` instead of trying to contain it. Use when tests must fail
 * immediately instead of spinning.
 */
export function markUncatchable(error: Error): Error {
  return Object.assign(error, { [uncatchableError]: true });
}

export function isMarkedUncatchable(err: unknown): boolean {
  return typeof err == "object" && err != null && uncatchableError in err;
}
