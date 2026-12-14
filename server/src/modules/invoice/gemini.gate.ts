/**
 * One shared gate for every Gemini call made by this server.
 *
 * Why: when Gemini is overloaded (503 "high demand", 429 quota), each request retrying on its
 * own just adds load. The gate makes the whole server back off together:
 *  - at most `maxConcurrent` calls are in flight, and that drops to 1 while Gemini is struggling
 *    (raised again after a few successes);
 *  - after a full round of failures, every caller waits for the same pause, which grows
 *    exponentially with random jitter, or follows Google's own `retryDelay` when it sends one.
 */

const MAX_CONCURRENT = 2;
const SUCCESSES_TO_RECOVER = 3;
const BASE_DELAY_MS = 2_000;
const MAX_DELAY_MS = 20_000;

let limit = MAX_CONCURRENT;
let inFlight = 0;
let pausedUntil = 0;
let successStreak = 0;
const waiters: Array<() => void> = [];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function release(): void {
  inFlight--;
  while (inFlight < limit && waiters.length > 0) {
    inFlight++;
    waiters.shift()!();
  }
}

async function acquire(): Promise<void> {
  if (inFlight < limit) {
    inFlight++;
  } else {
    await new Promise<void>((resolve) => waiters.push(resolve));
  }
  // Respect a shared pause that may have been set while we were queued
  const wait = pausedUntil - Date.now();
  if (wait > 0) await sleep(wait);
}

/** Runs one Gemini call inside the gate. */
export async function withGeminiSlot<T>(fn: () => Promise<T>): Promise<T> {
  await acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}

export function reportGeminiSuccess(): void {
  successStreak++;
  if (limit < MAX_CONCURRENT && successStreak >= SUCCESSES_TO_RECOVER) {
    limit++;
    successStreak = 0;
  }
}

/** Google's 429 errors often say how long to wait, e.g. "retryDelay": "31s". */
export function parseRetryDelayMs(err: unknown): number | null {
  const text = err instanceof Error ? err.message : String(err ?? '');
  const match = text.match(/retry[_ ]?delay"?\s*[:=]\s*"?(\d+(?:\.\d+)?)s/i);
  return match ? Math.min(Number(match[1]) * 1000, 60_000) : null;
}

/** Exponential backoff with full jitter: random in [base*2^n / 2, base*2^n], capped. */
export function backoffDelayMs(attempt: number): number {
  const ceiling = Math.min(MAX_DELAY_MS, BASE_DELAY_MS * 2 ** attempt);
  return Math.round(ceiling / 2 + Math.random() * (ceiling / 2));
}

/**
 * Called after every model in the chain failed with a temporary error. Slows the whole server
 * down and returns how long this caller should wait before its next round.
 */
export function reportGeminiOverload(attempt: number, err: unknown): number {
  successStreak = 0;
  limit = 1;
  const delay = parseRetryDelayMs(err) ?? backoffDelayMs(attempt);
  pausedUntil = Math.max(pausedUntil, Date.now() + delay);
  return pausedUntil - Date.now();
}

/** For tests only. */
export function resetGeminiGate(): void {
  limit = MAX_CONCURRENT;
  inFlight = 0;
  pausedUntil = 0;
  successStreak = 0;
  waiters.length = 0;
}
