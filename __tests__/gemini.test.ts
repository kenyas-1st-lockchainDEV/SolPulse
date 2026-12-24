import {
  DEFAULT_GEMINI_MODEL,
  analyzeAndSummarizeEvent,
  getGeminiModelName,
  isPermanentGeminiHttpStatus,
  verifyGeminiGenerationAccess,
} from '@/lib/ingestion/gemini';

describe('Gemini model configuration and access check', () => {
  const previousApiKey = process.env.GEMINI_API_KEY;
  const previousModel = process.env.GEMINI_MODEL;
  const originalFetch = global.fetch;

  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
    if (previousApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousApiKey;
    if (previousModel === undefined) delete process.env.GEMINI_MODEL;
    else process.env.GEMINI_MODEL = previousModel;
    jest.restoreAllMocks();
  });

  it('defaults to gemini-3.5-flash-lite and honors an explicit model override', () => {
    delete process.env.GEMINI_MODEL;
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(getGeminiModelName()).toBe('gemini-3.5-flash-lite');

    process.env.GEMINI_MODEL = 'gemini-3.8-flash';
    expect(getGeminiModelName()).toBe('gemini-3.8-flash');
  });

  it('runs a safe generation check and sanitizes permanent HTTP errors', async () => {
    process.env.GEMINI_API_KEY = 'test-api-key';
    process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    global.fetch = jest.fn().mockResolvedValue(new Response('sensitive response and request details', {
      status: 404,
      statusText: 'Not Found',
    }));

    let failure: unknown;
    try {
      await verifyGeminiGenerationAccess();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(Error);
    if (!(failure instanceof Error)) throw new Error('Expected the access check to fail.');
    expect(failure.message).toBe(
      'Gemini generation access check failed (HTTP 404) for model "gemini-3.5-flash-lite". Check GEMINI_MODEL and Gemini API access.'
    );
    expect(failure.message).not.toMatch(/test-api-key|sensitive response|request details/);
    expect(isPermanentGeminiHttpStatus(404)).toBe(true);
    expect(isPermanentGeminiHttpStatus(429)).toBe(false);
    expect(global.fetch).toHaveBeenCalledWith(
      expect.stringContaining('/v1beta/models/gemini-3.5-flash-lite:generateContent'),
      expect.objectContaining({
        headers: expect.objectContaining({ 'x-goog-api-key': 'test-api-key' }),
        body: expect.stringContaining('"maxOutputTokens":32'),
      })
    );
  });

  it('retries a real HTTP 503 response and respects its Retry-After header', async () => {
    process.env.GEMINI_API_KEY = 'test-api-key';
    let notifyRetry!: () => void;
    const retryLogged = new Promise<void>((resolve) => {
      notifyRetry = resolve;
    });
    const log = jest.spyOn(console, 'error').mockImplementation(() => notifyRetry());
    const rateLimitLog = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    global.fetch = jest.fn()
      .mockResolvedValueOnce(new Response('', {
        status: 503,
        headers: { 'retry-after': '1' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                is_relevant: true,
                relevance_score: 0.9,
                relevance_reason: 'Specific Solana update.',
                headline: 'Solana validator update',
                summary: 'A validator client update.',
                best_friend: 'A validator client update.',
                hard_data: 'A validator client update was reported.',
                eli5: 'Solana validators are getting an update.',
                event_category: 'INFRASTRUCTURE',
                relevant_entities: ['Solana'],
                verified_facts: [],
                source_references: [],
                generation_timestamp: '2026-12-23T00:00:00.000Z',
                model_identifier: 'test-model',
              }),
            }],
          },
        }],
      }), { status: 200 }));

    const request = analyzeAndSummarizeEvent({
      source_type: 'bluesky',
      source_id: 'at://did:plc:test/app.bsky.feed.post/retry',
      event_type: 'ECOSYSTEM_NEWS',
      title: 'Solana validator client update',
      description: 'A specific Solana validator client update was announced.',
      raw_data: {},
      normalized_data: {},
      source_url: 'https://bsky.app/profile/example.test/post/retry',
      verification_status: 'unverified',
    });

    await retryLogged;
    await expect(request).resolves.toMatchObject({ is_relevant: true });

    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      '[gemini:error] Transient model failure (HTTP 503); retry 1/3 in 1000ms.'
    );
    expect(rateLimitLog).not.toHaveBeenCalled();
  });
});
