export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  shouldRetry?: (error: unknown, attempt: number) => boolean;
  onRetry?: (error: unknown, attempt: number, nextDelayMs: number) => void;
}

const NON_TRANSIENT_RE = /\b(401|403|ssrf|auth_required|captcha_detected|invalid api key|unauthorized)\b/i;
const TRANSIENT_RE =
  /\b(429|500|502|503|504|timeout|timed out|etimedout|econnreset|econnrefused|enotfound|err_connection|err_name_not_resolved|network|unavailable|invalid or empty storyboard|rate limit)\b/i;

/**
 * Classifies whether an error is transient (worth retrying) vs permanent (auth/SSRF/invalid key).
 */
export function isTransientError(error: unknown): boolean {
  const msg = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? "");
  if (NON_TRANSIENT_RE.test(msg)) return false;
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
    return true;
  }
  return TRANSIENT_RE.test(msg);
}

/**
 * Executes an async operation with bounded exponential backoff + jitter (default 3 attempts).
 */
export async function withRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<T> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3);
  const baseDelayMs = Math.max(50, options.baseDelayMs ?? 700);
  const shouldRetry = options.shouldRetry ?? isTransientError;

  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await operation(attempt);
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !shouldRetry(err, attempt)) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 200);
      const delayMs = baseDelayMs * attempt + jitter;
      options.onRetry?.(err, attempt, delayMs);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}
