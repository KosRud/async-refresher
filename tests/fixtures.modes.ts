export const FixtureMode = {
  asyncOnError: "async-onerror",
  syncOnError: "sync-onerror",
  whenFreshOrErrorOnError: "when-fresh-or-error-onerror",
  abortedOnError: "aborted-onerror",
} as const;

export type FixtureMode = (typeof FixtureMode)[keyof typeof FixtureMode];
