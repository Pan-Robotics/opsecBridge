/** Exponential backoff for read calls against flaky public RPCs. Pure; unit-tested. */
export interface RetryOptions {
  retries?: number;
  baseMs?: number;
  maxMs?: number;
  /** Return false to stop retrying for this error. Default: retry everything. */
  shouldRetry?: (e: unknown, attempt: number) => boolean;
  sleep?: (ms: number) => Promise<void>;
}

export async function withRetry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const base = opts.baseMs ?? 400;
  const max = opts.maxMs ?? 4000;
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (e) {
      if (attempt >= retries || (opts.shouldRetry && !opts.shouldRetry(e, attempt))) throw e;
      await sleep(Math.min(max, base * 2 ** attempt));
      attempt++;
    }
  }
}
