const settleProbeMs = 10;
const attemptSettleDelayMs = 20;

export async function settlesWithin(
  promise: Promise<unknown>,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), settleProbeMs);
  });
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Long enough for a refresh attempt's promise chain and any unhandled
// rejection to surface.
export function waitForAttemptToSettle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, attemptSettleDelayMs));
}
