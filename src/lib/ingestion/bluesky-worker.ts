import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { CursorStore, EventBatch, JetstreamConsumer, RawEvent } from '@bsky/jetstream';
import type { NormalizedEvent } from '@/types';
import type { SourceProvider } from '@/lib/providers/types';
import { runIngestionPipeline } from './pipeline';
import { BlueskyEventProvider, isPotentiallySolanaRelated, normalizeBlueskyPost } from './bluesky';
import { isTransientGeminiStatus } from './gemini-resilience';

export const BLUESKY_JETSTREAM_URL = 'wss://jetstream.us-east.bsky.network';
const BLUESKY_CURSOR_VERSION = 2;
const MAX_SEEN_URIS = 20000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;

export class FileCursorStore implements CursorStore {
  constructor(private readonly filePath: string) {}

  async load(): Promise<number | undefined> {
    let contents: string;
    try {
      contents = await readFile(this.filePath, 'utf8');
    } catch (error) {
      if (isNodeError(error) && error.code === 'ENOENT') return undefined;
      throw error;
    }

    let cursor: unknown;
    try {
      cursor = JSON.parse(contents);
    } catch (error) {
      throw new Error(`Bluesky cursor file is not valid JSON: ${this.filePath}`, { cause: error });
    }
    if (
      !isRecord(cursor) ||
      cursor.version !== BLUESKY_CURSOR_VERSION ||
      typeof cursor.seq !== 'number' ||
      !Number.isSafeInteger(cursor.seq) ||
      cursor.seq < 0
    ) {
      throw new Error(`Bluesky cursor file has an invalid v2 cursor: ${this.filePath}`);
    }
    return cursor.seq;
  }

  async save(seq: number): Promise<void> {
    if (!Number.isSafeInteger(seq) || seq < 0) {
      throw new Error('Bluesky cursor must be a non-negative safe integer.');
    }
    const directory = path.dirname(this.filePath);
    await mkdir(directory, { recursive: true });
    const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporaryPath, `${JSON.stringify({ version: BLUESKY_CURSOR_VERSION, seq })}\n`, {
        encoding: 'utf8',
        mode: 0o600,
      });
      await rename(temporaryPath, this.filePath);
    } catch (error) {
      try {
        await unlink(temporaryPath);
      } catch (cleanupError) {
        if (!isNodeError(cleanupError) || cleanupError.code !== 'ENOENT') {
          throw new AggregateError([error, cleanupError], 'Could not save the Bluesky cursor or clean up its temporary file.');
        }
      }
      throw error;
    }
  }
}

export interface BlueskyWorkerErrorContext {
  phase: 'post' | 'connection' | 'reconnect' | 'advisory';
  seq?: number;
  uri?: string;
  retryable: boolean;
}

export type BlueskyWorkerErrorHandler = (error: Error, context: BlueskyWorkerErrorContext) => void;
export type BlueskyEventProcessor = (event: NormalizedEvent) => Promise<void>;
export class PermanentBlueskyProcessingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermanentBlueskyProcessingError';
  }
}
export class RetryableGeminiProcessingError extends Error {
  constructor(message: string, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'RetryableGeminiProcessingError';
  }
}
export type BlueskyConnect = (
  consumer: JetstreamConsumer,
  cursor: CursorStore,
  signal: AbortSignal,
  onReconnect: (error: Error, attempt: number) => void
) => Promise<void>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === 'object' && error !== null &&
    'code' in error && typeof error.code === 'string';
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error('Unknown Bluesky Jetstream error.');
}

function defaultErrorHandler(error: Error, context: BlueskyWorkerErrorContext): void {
  console.error(`[bluesky:${context.phase}] ${error.message}`, {
    seq: context.seq,
    uri: context.uri,
    retryable: context.retryable,
  });
}

export function createBlueskyJetstreamConsumer(
  processEvent: BlueskyEventProcessor,
  onError: BlueskyWorkerErrorHandler = defaultErrorHandler,
  retry: {
    wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
    baseMs: number;
    maxMs: number;
    random: () => number;
  } = {
    wait: waitForRetry,
    baseMs: 1000,
    maxMs: 30000,
    random: Math.random,
  }
): JetstreamConsumer {
  const seenUris = new Set<string>();
  const seenOrder: string[] = [];

  function remember(uri: string): void {
    seenUris.add(uri);
    seenOrder.push(uri);
    if (seenOrder.length > MAX_SEEN_URIS) {
      const expired = seenOrder.shift();
      if (expired) seenUris.delete(expired);
    }
  }

  return {
    collections: ['app.bsky.feed.post'],
    kinds: ['commit'],
    async run(stream: AsyncIterable<EventBatch<RawEvent>>, { ack, signal }): Promise<void> {
      const retrySignal = signal ?? new AbortController().signal;
      for await (const batch of stream) {
        for (const event of batch.events) {
          if (signal?.aborted) return;
          if (event.kind !== 'commit' || event.commit.collection !== 'app.bsky.feed.post') {
            ack(event);
            continue;
          }
          if (event.commit.operation === 'delete') {
            ack(event);
            continue;
          }

          const normalized = normalizeBlueskyPost(event);
          if (!normalized) {
            const error = new PermanentBlueskyProcessingError(
              'Jetstream delivered a malformed Bluesky post commit.'
            );
            onError(error, {
              phase: 'post',
              seq: event.seq,
              retryable: false,
            });
            throw error;
          }
          const uri = String(normalized.source_id);
          if (seenUris.has(uri)) {
            ack(event);
            continue;
          }
          if (!isPotentiallySolanaRelated(normalized)) {
            ack(event);
            continue;
          }

          let retries = 0;
          while (!retrySignal.aborted) {
            try {
              await processEvent(normalized);
              remember(uri);
              ack(event);
              break;
            } catch (error) {
              if (!(error instanceof RetryableGeminiProcessingError)) {
                const permanent = error instanceof PermanentBlueskyProcessingError;
                onError(asError(error), { phase: 'post', seq: event.seq, uri, retryable: !permanent });
                throw error;
              }
              onError(error, { phase: 'post', seq: event.seq, uri, retryable: true });
              const exponential = Math.min(retry.baseMs * (2 ** Math.min(retries, 10)), retry.maxMs);
              const jittered = exponential / 2 + retry.random() * exponential / 2;
              await retry.wait(Math.max(jittered, error.retryAfterMs ?? 0), retrySignal);
              retries++;
            }
          }
        }
      }
    },
  };
}

async function connectWithOfficialSdk(
  consumer: JetstreamConsumer,
  cursor: CursorStore,
  signal: AbortSignal,
  onReconnect: (error: Error, attempt: number) => void,
  onError: BlueskyWorkerErrorHandler
): Promise<void> {
  const { Jetstream, websocketTransport } = await import('@bsky/jetstream');
  const jetstream = new Jetstream(BLUESKY_JETSTREAM_URL);
  await jetstream.runner(consumer).live({
    cursor,
    signal,
    onError: (error) => onError(error, { phase: 'connection', retryable: true }),
    onInfo: (info) => onError(new Error(info.message || info.name), {
      phase: 'advisory',
      retryable: false,
    }),
    liveTransport: websocketTransport({
      onReconnect: (error, context) => onReconnect(asError(error), context.attempt),
    }),
  });
}

function waitForRetry(milliseconds: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let remaining = milliseconds;
    let timer: NodeJS.Timeout;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const schedule = () => {
      const delay = Math.min(remaining, MAX_TIMER_DELAY_MS);
      timer = setTimeout(() => {
        remaining -= delay;
        if (remaining <= 0) finish();
        else schedule();
      }, delay);
    };
    signal.addEventListener('abort', finish, { once: true });
    schedule();
  });
}

export async function runBlueskyJetstreamWorker(options: {
  cursor: CursorStore;
  signal: AbortSignal;
  processEvent?: BlueskyEventProcessor;
  onError?: BlueskyWorkerErrorHandler;
  connect?: BlueskyConnect;
  retryBaseMs?: number;
  retryMaxMs?: number;
  wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}): Promise<void> {
  const onError = options.onError || defaultErrorHandler;
  const processEvent = options.processEvent || processThroughPipeline;
  const connect = options.connect || ((consumer, cursor, signal, onReconnect) =>
    connectWithOfficialSdk(consumer, cursor, signal, onReconnect, onError));
  const retryBaseMs = options.retryBaseMs ?? 1000;
  const retryMaxMs = options.retryMaxMs ?? 30000;
  const wait = options.wait || waitForRetry;
  const consumer = createBlueskyJetstreamConsumer(processEvent, onError, {
    wait,
    baseMs: retryBaseMs,
    maxMs: retryMaxMs,
    random: Math.random,
  });
  let failures = 0;

  while (!options.signal.aborted) {
    try {
      await connect(consumer, options.cursor, options.signal, (error, attempt) => {
        onError(error, { phase: 'reconnect', retryable: true });
        console.warn(`[bluesky:reconnect] Jetstream reconnect attempt ${attempt}`);
      });
      if (options.signal.aborted) return;
      throw new Error('Jetstream stream ended unexpectedly.');
    } catch (error) {
      if (options.signal.aborted) return;
      if (error instanceof PermanentBlueskyProcessingError) throw error;
      onError(asError(error), { phase: 'connection', retryable: true });
    }

    const delay = Math.min(retryBaseMs * (2 ** Math.min(failures, 10)), retryMaxMs);
    failures++;
    await wait(delay, options.signal);
  }
}

async function processThroughPipeline(event: NormalizedEvent): Promise<void> {
  const provider: SourceProvider = new BlueskyEventProvider(event);
  const report = await runIngestionPipeline({
    providers: [provider],
    runKey: 'solpulse-bluesky-jetstream',
  });
  const handled = Boolean(
    report.processing_counts.bluesky ||
    report.irrelevant_filtered ||
    report.duplicates_skipped
  );
  if (!handled && report.errors.length > 0) {
    const geminiFailure = report.errors.find((message) =>
      message.startsWith('Processing bluesky item: Gemini ') ||
      message.includes('Processing bluesky item: GEMINI_API_KEY')
    );
    const geminiHttpFailure = geminiFailure?.match(
      /Gemini generation failed \(HTTP (\d{3})(?:; retry-after (\d+)ms)?\)\./
    );
    if (geminiFailure && geminiHttpFailure) {
      const status = Number(geminiHttpFailure[1]);
      if (isTransientGeminiStatus(status)) {
        throw new RetryableGeminiProcessingError(
          geminiFailure,
          geminiHttpFailure[2] ? Number(geminiHttpFailure[2]) : undefined
        );
      }
      throw new PermanentBlueskyProcessingError(geminiFailure);
    }
    const circuitPause = geminiFailure?.match(/Gemini circuit breaker is open; retry in (\d+)ms\./);
    if (geminiFailure && circuitPause) {
      throw new RetryableGeminiProcessingError(geminiFailure, Number(circuitPause[1]));
    }
    if (geminiFailure?.includes('Gemini generation failed due to a network or timeout error.')) {
      throw new RetryableGeminiProcessingError(geminiFailure);
    }
    if (geminiFailure?.includes('Gemini request queue is full')) {
      throw new RetryableGeminiProcessingError(geminiFailure);
    }
    if (geminiFailure) {
      throw new PermanentBlueskyProcessingError(geminiFailure);
    }
    throw new Error(`Ingestion pipeline did not process the Bluesky post: ${report.errors.join('; ')}`);
  }
  for (const message of report.errors) {
    console.error(`[bluesky:pipeline] ${message}`);
  }
}
