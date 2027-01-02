# @kosrud/async-refresher

Reusable primitive for tracking staleness of a cached or derived entity and refreshing it on demand.

## Table of contents

<!-- TOC depthfrom:2 depthto:3 -->

- [Table of contents](#table-of-contents)
- [What is it for?](#what-is-it-for)
- [Installation](#installation)
- [Usage example](#usage-example)
- [API reference](#api-reference)
	- [AsyncRefresher constructor arguments](#asyncrefresher-constructor-arguments)
	- [AsyncRefresher members](#asyncrefresher-members)
- [Guarantees](#guarantees)
- [Failure handling](#failure-handling)
- [License](#license)

<!-- /TOC -->

## What is it for?

**Example:** the server must lazily re-build a page on demand if its source code changed since the last build.

Pseudocode:

```ts
if (page.isStale)
	await page.build();

serve(page);
```

> [!NOTE]
>The tricky part is invalidation *during* the build — the server must abort the current build, wait for it to settle, then build again. `AsyncRefresher` encapsulates this loop into a reusable primitive.

## Installation

```sh
bun add @kosrud/async-refresher
```

## Usage example

A launcher must re-compile the app if its source code changes:

```ts
import { AsyncRefresher } from "@kosrud/async-refresher";

const refreshHandler = async (signal: AbortSignal) => {
  try {
    await app.build(signal);
  } catch (err) {
    // a routine abort should NOT throw from onRefresh()
    if (signal.aborted) return;
    throw err;
  }
};

const refresher = new AsyncRefresher({
  onRefresh: refreshHandler,
  onError: (err) => console.error(err),
});

launcher.onSourceChange = () => refresher.markStale();

launcher.onLaunchRequest = async () => {
  refresher.refreshIfStale();
  const result = await refresher.whenFreshOrError();
  if (!result.ok) throw result.error;
  app.run();
};
```

## API reference

### `AsyncRefresher` constructor arguments

#### `onRefresh`

Type: `(abortSignal: AbortSignal) => Promise<void>`

A callback that will be invoked when a refresh is needed.

It can (but doesn't have to) exit early when `abortSignal` is triggered, since any remaining work would be wasted and another refresh will be called afterwards.

> [!IMPORTANT]
> - A routinely aborted `onRefresh` callback must NOT throw — any throw escaping from `onRefresh` is treated as an error.
> - Aborting `onRefresh` from external code is NOT supported. Only `AsyncRefresher` is allowed to issue the abort.

#### `onError`

Type: `(err: unknown) => void`

A callback that will be invoked whenever `onRefresh` throws. See [Failure handling](#failure-handling).

### `AsyncRefresher` members

#### `markStale()`

Type: `() => void`

Marks the tracked entity as stale. Does NOT refresh.

If a refresh was mid-execution, that invocation is aborted and considered stale. Another refresh will be invoked automatically before `isFresh` becomes `true`. The `onRefresh` callback can monitor its `abortSignal` to exit early when aborted and avoid wasted work.

It doesn't matter whether an aborted invocation of `onRefresh` exited early or reached completion — it was invalidated by the staleness mark, therefore another refresh is needed.

#### `refreshIfStale()`

Type: `() => void`

Initiates a refresh IFF the tracked entity was marked stale since the last refresh.

#### `refresh()`

Type: `() => void`

Marks the tracked entity as stale. Then, depending on whether a refresh is already mid-execution:

- NO → initiates a refresh.
- YES → aborts the ongoing invocation; after it settles, another refresh will be called automatically before `isFresh` becomes `true`.

Equivalent to calling `markStale()` followed by `refreshIfStale()`.

#### `isFresh`

Type: `boolean`

Synchronous getter — "is it fresh *right now*".

#### `whenFresh()`

Type: `() => Promise<void>`

A promise that resolves when `isFresh` becomes (or already is) `true`.

If the `onRefresh` callback throws, `whenFresh()` keeps waiting silently — failure can be observed via `onError` callback. Typically, you'd either (A) log the failure and re-try `refreshIfStale()`, or (B) panic and stop.

#### `whenFreshOrError()`

Type: `() => Promise<AsyncRefresherResult>`

A promise that resolves when (any of these):
- `isFresh` becomes (or already is) `true`
- `onRefresh` callback throws — the error is caught and returned as value

Will resolve immediately with the retained error if (all of these):
- The last invocation of `onRefresh` callback threw.
- No new refresh attempt is pending, i.e. no `refreshIfStale()`/`refresh()` was called since `onRefresh` threw.

| Returned value (one of these) | Meaning |
| --- | --- |
| `{ ok: true }` | `isFresh` became (or already was) `true` |
| `{ ok: false, error }` | the last invocation of the `onRefresh` callback threw |

## Guarantees

#### Guarantee 1 — at most one `onRefresh` in flight

At most one instance of `onRefresh` callback can be running at any given time — `AsyncRefresher` waits for the last invocation to complete before calling it again.

#### Guarantee 2 — boolean staleness flag, no queue

Repeated `markStale()` will not create a queue of pending refreshes — `AsyncRefresher` only tracks boolean state "is it stale".

#### Guarantee 3 — "fresh" means not stale *right now*

It is assumed that when `onRefresh` callback completes, the tracked entity is up to date for the instant when `onRefresh` was called. Any call to `markStale()` while `onRefresh` is running aborts that invocation and invalidates it — so whether said invocation completes or bails, `isFresh` will not become `true`.

Calling `refreshIfStale()` starts an async loop that invokes `onRefresh` until `isFresh` becomes (or already is) `true`. Pending `whenFresh()` and `whenFreshOrError()` promises will keep waiting until `onRefresh` completes without getting invalidated.

#### Guarantee 4 — throwing `onRefresh` latches until a manual re-try

If `onRefresh` throws, `isFresh` remains `false`. The error latches: the loop stops and needs a manual retry.

Subsequent calls to `whenFreshOrError()` resolve immediately, returning the last error until it is cleared. Calling `refreshIfStale()` clears the error, and starts a new refresh attempt.

## Failure handling

#### Throw in `onRefresh`

If `onRefresh` callback throws, the `onError` callback is invoked. The stale mark is NOT cleared, and `onRefresh` is NOT re-tried automatically. If you want to re-try the refresh attempt, you can call `refreshIfStale()` or `refresh()` in the `onError` callback.

> [!WARNING]
> Any throw escaping from `onRefresh` is treated as an error, including `AbortError`.

#### Throw in `onError`

If `onError` throws, `AsyncRefresher` will re-throw as `SuppressedError` which combines: (1) the error thrown by `onError`; (2) the error thrown by `onRefresh`, which caused `onError` to be called in the first place.

> [!NOTE]
> `AsyncRefresher` can recover from transient errors. Simply call `refreshIfStale()` or `refresh()` to make another attempt. Calling these methods directly from inside the `onError` callback is supported.

## License

MIT — see [LICENSE](https://github.com/KosRud/async-refresher/blob/main/LICENSE).