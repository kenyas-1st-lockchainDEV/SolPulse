import {
  GeminiCircuitOpenError,
  GeminiResilience,
  parseRetryAfter,
} from '@/lib/ingestion/gemini-resilience';

function httpFailure(status: number, retryAfterMs?: number): Error & {
  status: number;
  retryAfterMs?: number;
} {
  return Object.assign(new Error(`HTTP ${status}`), { status, retryAfterMs });
}

describe('Gemini resilience', () => {
  it('retries HTTP 503 with bounded exponential backoff and exhausts after the configured attempts', async () => {
    const wait = jest.fn().mockResolvedValue(undefined);
    const operation = jest.fn().mockRejectedValue(httpFailure(503));
    const resilience = new GeminiResilience({
      retries: 2,
      retryBaseMs: 100,
      retryMaxMs: 200,
      random: () => 0,
      wait,
      log: jest.fn(),
    });

    await expect(resilience.execute(operation)).rejects.toMatchObject({ status: 503 });
    expect(operation).toHaveBeenCalledTimes(3);
    expect(wait.mock.calls.map(([delay]) => delay)).toEqual([50, 100]);
  });

  it('honors Retry-After for HTTP 429 and parses both seconds and date values', async () => {
    const wait = jest.fn().mockResolvedValue(undefined);
    const operation = jest.fn()
      .mockRejectedValueOnce(httpFailure(429, 2500))
      .mockResolvedValueOnce('recovered');
    const resilience = new GeminiResilience({
      retries: 1,
      retryBaseMs: 100,
      random: () => 0,
      wait,
      log: jest.fn(),
    });

    await expect(resilience.execute(operation)).resolves.toBe('recovered');
    expect(wait).toHaveBeenCalledWith(2500);
    expect(parseRetryAfter('2.5', 0)).toBe(2500);
    expect(parseRetryAfter('Thu, 01 Jan 1970 00:00:03 GMT', 1000)).toBe(2000);
  });

  it('opens after sustained failures and allows a single recovery probe after cooldown', async () => {
    let now = 1000;
    const log = jest.fn();
    const resilience = new GeminiResilience({
      retries: 0,
      failureThreshold: 1,
      circuitResetMs: 100,
      now: () => now,
      log,
    });
    const failedRequest = jest.fn().mockRejectedValue(httpFailure(503));

    await expect(resilience.execute(failedRequest)).rejects.toMatchObject({ status: 503 });
    await expect(resilience.execute(failedRequest)).rejects.toBeInstanceOf(GeminiCircuitOpenError);
    expect(failedRequest).toHaveBeenCalledTimes(1);

    now += 100;
    await expect(resilience.execute(async () => 'healthy')).resolves.toBe('healthy');
    expect(log).toHaveBeenCalledWith('info', 'Recovery probe succeeded; circuit breaker closed.');
  });

  it('limits active requests and queues callers behind backpressure', async () => {
    let active = 0;
    let maxActive = 0;
    let started = 0;
    const pending: Array<() => void> = [];
    const startNotifications: Array<() => void> = [];
    const startedPromises = Array.from({ length: 3 }, () =>
      new Promise<void>((resolve) => startNotifications.push(resolve))
    );
    const resilience = new GeminiResilience({
      concurrency: 1,
      maxQueued: 2,
      retries: 0,
      log: jest.fn(),
    });
    const operation = () => resilience.execute(() => {
      active++;
      started++;
      startNotifications[started - 1]?.();
      maxActive = Math.max(maxActive, active);
      return new Promise<void>((resolve) => pending.push(() => {
        active--;
        resolve();
      }));
    });

    const requests = [operation(), operation(), operation()];
    await startedPromises[0];
    expect(active).toBe(1);
    pending.shift()?.();
    await startedPromises[1];
    expect(active).toBe(1);
    pending.shift()?.();
    await startedPromises[2];
    pending.shift()?.();
    await Promise.all(requests);

    expect(maxActive).toBe(1);
  });
});
