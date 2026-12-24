import type { ProviderConfig } from './types';
import { isRetryableHttpStatus } from './types';

export interface RetryOptions extends ProviderConfig {
  isRetryable?: (error: unknown) => boolean;
}

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options: RetryOptions
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= options.retries; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const retryable = options.isRetryable
        ? options.isRetryable(error)
        : error instanceof Error;
      if (!retryable || attempt === options.retries) break;
      await sleep(options.retry_base_ms * (2 ** attempt));
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Provider operation failed.');
}

export function isRetryableResponseError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const match = error.message.match(/HTTP (\d{3})/);
  return match ? isRetryableHttpStatus(Number(match[1])) : false;
}
