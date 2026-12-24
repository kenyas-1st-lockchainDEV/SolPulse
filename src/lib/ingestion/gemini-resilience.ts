export const GEMINI_RETRYABLE_STATUSES: ReadonlySet<number> = new Set([408, 429, 500, 502, 503, 504]);
const MAX_TIMER_DELAY_MS = 2_147_483_647;

export interface GeminiHttpFailure extends Error {
  status?: number;
  retryAfterMs?: number;
  transient?: boolean;
}

export class GeminiCircuitOpenError extends Error {
  constructor(readonly retryAfterMs: number) {
    super(`Gemini circuit breaker is open; retry in ${Math.ceil(retryAfterMs)}ms.`);
    this.name = 'GeminiCircuitOpenError';
  }
}

interface GeminiResilienceOptions {
  concurrency?: number;
  maxQueued?: number;
  retries?: number;
  retryBaseMs?: number;
  retryMaxMs?: number;
  failureThreshold?: number;
  circuitResetMs?: number;
  now?: () => number;
  random?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
  log?: (level: 'info' | 'warn' | 'error', message: string) => void;
}

const retryableStatuses = GEMINI_RETRYABLE_STATUSES;

function waitForDelay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    let remaining = milliseconds;
    const schedule = () => {
      const delay = Math.min(remaining, MAX_TIMER_DELAY_MS);
      setTimeout(() => {
        remaining -= delay;
        if (remaining <= 0) resolve();
        else schedule();
      }, delay);
    };
    schedule();
  });
}

export function isTransientGeminiFailure(error: unknown): error is GeminiHttpFailure {
  if (!(error instanceof Error) || error instanceof GeminiCircuitOpenError) return false;
  const failure = error as GeminiHttpFailure;
  return failure.transient === true ||
    (failure.status !== undefined && retryableStatuses.has(failure.status));
}

export function isTransientGeminiStatus(status: number): boolean {
  return retryableStatuses.has(status);
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = Number(value);
  if (
    Number.isFinite(seconds) &&
    seconds >= 0 &&
    seconds <= Number.MAX_SAFE_INTEGER / 1000
  ) return seconds * 1000;
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return undefined;
  return Math.max(0, date - now);
}

export class GeminiResilience {
  private readonly concurrency: number;
  private readonly maxQueued: number;
  private readonly retries: number;
  private readonly retryBaseMs: number;
  private readonly retryMaxMs: number;
  private readonly failureThreshold: number;
  private readonly circuitResetMs: number;
  private readonly now: () => number;
  private readonly random: () => number;
  private readonly wait: (milliseconds: number) => Promise<void>;
  private readonly log: NonNullable<GeminiResilienceOptions['log']>;
  private active = 0;
  private queue: Array<() => void> = [];
  private failures = 0;
  private openedAt: number | undefined;
  private probeInProgress = false;

  constructor(options: GeminiResilienceOptions = {}) {
    this.concurrency = options.concurrency ?? 2;
    this.maxQueued = options.maxQueued ?? 20;
    this.retries = options.retries ?? 3;
    this.retryBaseMs = options.retryBaseMs ?? 1000;
    this.retryMaxMs = options.retryMaxMs ?? 30000;
    this.failureThreshold = options.failureThreshold ?? 5;
    this.circuitResetMs = options.circuitResetMs ?? 60000;
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
    this.wait = options.wait ?? waitForDelay;
    this.log = options.log ?? ((level, message) => console[level](`[gemini:${level}] ${message}`));

    if (
      !Number.isSafeInteger(this.concurrency) || this.concurrency < 1 ||
      !Number.isSafeInteger(this.maxQueued) || this.maxQueued < 0 ||
      !Number.isSafeInteger(this.retries) || this.retries < 0 ||
      !Number.isFinite(this.retryBaseMs) || this.retryBaseMs < 1 ||
      !Number.isFinite(this.retryMaxMs) || this.retryMaxMs < this.retryBaseMs ||
      !Number.isSafeInteger(this.failureThreshold) || this.failureThreshold < 1 ||
      !Number.isFinite(this.circuitResetMs) || this.circuitResetMs < 1
    ) {
      throw new Error('Invalid Gemini resilience configuration.');
    }
  }

  async execute<T>(operation: () => Promise<T>): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.retries; attempt++) {
      await this.acquire();
      let retryAfterMs: number | undefined;
      let delay: number | undefined;
      let recoveryProbe = false;
      try {
        recoveryProbe = this.assertCircuitAllowsRequest();
        const result = await operation();
        this.recordSuccess(recoveryProbe);
        return result;
      } catch (error) {
        lastError = error;
        if (!isTransientGeminiFailure(error)) {
          this.recordSuccess(recoveryProbe);
          throw error;
        }
        retryAfterMs = (error as GeminiHttpFailure).retryAfterMs;
        this.recordFailure();
        if (attempt === this.retries || this.openedAt !== undefined) break;

        const exponential = Math.min(this.retryBaseMs * (2 ** attempt), this.retryMaxMs);
        const jittered = exponential / 2 + this.random() * exponential / 2;
        delay = Math.max(jittered, retryAfterMs ?? 0);
        const status = (error as GeminiHttpFailure).status;
        this.log(
          status === 429 ? 'warn' : 'error',
          status === 429
            ? `Rate limited (HTTP 429); retry ${attempt + 1}/${this.retries} in ${Math.ceil(delay)}ms.`
            : `Transient model failure${status === undefined ? '' : ` (HTTP ${status})`}; retry ${attempt + 1}/${this.retries} in ${Math.ceil(delay)}ms.`
        );
      } finally {
        this.release();
      }

      if (delay !== undefined && this.openedAt === undefined) {
        await this.wait(delay);
      }
    }

    throw lastError instanceof Error ? lastError : new Error('Gemini request failed.');
  }

  private async acquire(): Promise<void> {
    if (this.active < this.concurrency) {
      this.active++;
      return;
    }
    if (this.queue.length >= this.maxQueued) {
      throw new Error('Gemini request queue is full; backpressure limit reached.');
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.active--;
  }

  private assertCircuitAllowsRequest(): boolean {
    if (this.openedAt === undefined) return false;
    const retryAfterMs = this.circuitResetMs - (this.now() - this.openedAt);
    if (retryAfterMs > 0 || this.probeInProgress) {
      throw new GeminiCircuitOpenError(Math.max(1, retryAfterMs));
    }
    this.probeInProgress = true;
    return true;
  }

  private recordFailure(): void {
    const recoveryProbe = this.probeInProgress;
    this.probeInProgress = false;
    if (this.openedAt === undefined) this.failures++;
    if (this.openedAt === undefined && this.failures >= this.failureThreshold) {
      this.openedAt = this.now();
      this.log('error', `Circuit breaker opened after ${this.failures} consecutive transient failures; pausing new requests for ${this.circuitResetMs}ms.`);
    } else if (this.openedAt !== undefined && recoveryProbe) {
      this.openedAt = this.now();
      this.log('error', `Circuit-breaker recovery probe failed; pausing requests for ${this.circuitResetMs}ms.`);
    }
  }

  private recordSuccess(recoveryProbe: boolean): void {
    if (this.openedAt !== undefined && recoveryProbe) {
      this.log('info', 'Recovery probe succeeded; circuit breaker closed.');
      this.failures = 0;
      this.openedAt = undefined;
    }
    if (this.openedAt === undefined) this.failures = 0;
    if (recoveryProbe) this.probeInProgress = false;
  }
}

export const geminiResilience = new GeminiResilience();
