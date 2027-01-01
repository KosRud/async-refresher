export type AsyncRefresherResult = { ok: true } | { ok: false; error: unknown };

export const AsyncRefresherResult: { OK: AsyncRefresherResult } = { OK: { ok: true } };
