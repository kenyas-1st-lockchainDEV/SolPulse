import 'server-only';

import type { EventCategory, NormalizedEvent } from '@/types';
import type { CollectionResult, ProviderError, SourceProvider } from '@/lib/providers/types';
import { isRetryableResponseError, withRetry } from '@/lib/providers/retry';

export interface HeliusParsedTransaction extends Record<string, unknown> {
  description: string;
  type: string;
  source: string;
  fee: number;
  feePayer: string;
  signature: string;
  slot: number;
  timestamp: number;
  nativeTransfers?: unknown[];
  tokenTransfers?: unknown[];
  accountData?: unknown[];
  transactionError?: unknown;
  instructions?: unknown[];
  events?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getHeliusApiKey(): string {
  const apiKey = process.env.HELIUS_API_KEY?.trim();
  if (!apiKey || apiKey.toLowerCase().startsWith('your_')) {
    throw new Error('HELIUS_API_KEY is missing or still a placeholder.');
  }
  return apiKey;
}

async function readJson(response: Response, requestName: string): Promise<unknown> {
  if (!response.ok) {
    throw new Error(`${requestName} failed with HTTP ${response.status}.`);
  }

  try {
    return await response.json();
  } catch {
    throw new Error(`${requestName} returned invalid JSON.`);
  }
}

export async function fetchRecentTransactions(
  programId: string,
  limit = 10
): Promise<HeliusParsedTransaction[]> {
  if (!programId.trim()) throw new Error('A Solana program ID is required.');
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Helius transaction limit must be between 1 and 100.');
  }

  const apiKey = getHeliusApiKey();
  const historyUrl = new URL(`https://api.helius.xyz/v0/addresses/${encodeURIComponent(programId)}/transactions`);
  historyUrl.searchParams.set('api-key', apiKey);
  historyUrl.searchParams.set('limit', String(limit));
  const historyResponse = await fetch(historyUrl, {
    signal: AbortSignal.timeout(15000),
  });
  const payload = await readJson(historyResponse, 'Helius address transaction history');
  if (!Array.isArray(payload)) {
    throw new Error('Helius address transaction history returned an unexpected response.');
  }
  return payload.filter(isRecord).filter((tx) =>
    typeof tx.signature === 'string' &&
    typeof tx.slot === 'number' &&
    typeof tx.timestamp === 'number'
  ) as HeliusParsedTransaction[];
}

export function normalizeHeliusEvent(tx: HeliusParsedTransaction): NormalizedEvent {
  if (
    typeof tx.signature !== 'string' ||
    tx.signature.trim().length === 0 ||
    tx.signature.length > 200 ||
    !Number.isSafeInteger(tx.slot) ||
    tx.slot < 0 ||
    !Number.isFinite(tx.timestamp)
  ) {
    throw new Error('Helius returned a transaction with invalid identity or chain position.');
  }
  const parsedDate = Number.isFinite(tx.timestamp) ? new Date(tx.timestamp * 1000) : null;
  const blockTime = parsedDate && Number.isFinite(parsedDate.getTime())
    ? parsedDate.toISOString()
    : undefined;

  return {
    source_type: 'helius',
    source_id: tx.signature,
    event_type: mapHeliusTypeToCategory(tx.type),
    title: tx.description || `Solana Transaction: ${tx.type}`,
    description: tx.description,
    raw_data: { ...tx },
    normalized_data: {
      type: tx.type,
      source: tx.source,
      fee: tx.fee,
      feePayer: tx.feePayer,
      tokenTransfers: tx.tokenTransfers || [],
      nativeTransfers: tx.nativeTransfers || [],
      events: tx.events || [],
    },
    transaction_signature: tx.signature,
    slot: tx.slot,
    program_id: tx.source,
    block_time: blockTime,
    verification_status: tx.transactionError ? 'failed' : 'verified',
  };
}

function mapHeliusTypeToCategory(type: string): EventCategory {
  const mapping: Record<string, EventCategory> = {
    SWAP: 'DEX_SWAP',
    TRANSFER: 'MAJOR_TRANSFER',
    MINT: 'TOKEN_MINT',
    BURN: 'DEFI_ACTIVITY',
    STAKE: 'DEFI_ACTIVITY',
    UNSTAKE: 'DEFI_ACTIVITY',
    CREATE_ID_ACCOUNT: 'PROGRAM_DEPLOYMENT',
  };

  return mapping[type] || 'PROTOCOL_INTERACTION';
}

export class HeliusSourceProvider implements SourceProvider {
  readonly name = 'Helius';
  readonly sourceType = 'helius' as const;

  constructor(
    readonly enabled = true,
    private readonly programIds: string[] = [
      'whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc',
      '675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8',
    ],
    private readonly limit = 5
  ) {}

  async collect(): Promise<CollectionResult> {
    const started = Date.now();
    const events: NormalizedEvent[] = [];
    let error: CollectionResult['error'];
    const errors: ProviderError[] = [];
    for (const programId of this.programIds) {
      try {
        const transactions = await withRetry(
          () => fetchRecentTransactions(programId, this.limit),
          {
            timeout_ms: 15000,
            retries: 2,
            retry_base_ms: 500,
            isRetryable: isRetryableResponseError,
          }
        );
        events.push(...transactions.map(normalizeHeliusEvent));
      } catch (cause) {
        const providerError: ProviderError = {
          provider: this.name,
          message: cause instanceof Error ? cause.message : 'Helius collection failed.',
          code: `program:${programId}`,
          retryable: isRetryableResponseError(cause),
        };
        errors.push(providerError);
        error = providerError;
      }
    }
    return {
      provider: this.name,
      source_type: 'helius',
      events,
      collected_count: events.length,
      error,
      errors,
      duration_ms: Date.now() - started,
    };
  }
}
