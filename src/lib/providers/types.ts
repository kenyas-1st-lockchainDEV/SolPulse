import type { NormalizedEvent, SourceType } from '@/types';

export interface ProviderError {
  provider: string;
  message: string;
  code?: string;
  retryable: boolean;
}

export interface CollectionResult {
  provider: string;
  source_type: SourceType;
  events: NormalizedEvent[];
  collected_count: number;
  error?: ProviderError;
  errors?: ProviderError[];
  duration_ms: number;
}

export interface SourceProvider {
  readonly name: string;
  readonly sourceType: SourceType;
  readonly enabled: boolean;
  collect(): Promise<CollectionResult>;
}

export interface ProviderConfig {
  timeout_ms: number;
  retries: number;
  retry_base_ms: number;
}

export function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export function providerError(
  provider: string,
  message: string,
  options: { code?: string; retryable?: boolean } = {}
): ProviderError {
  return {
    provider,
    message,
    code: options.code,
    retryable: options.retryable ?? false,
  };
}
