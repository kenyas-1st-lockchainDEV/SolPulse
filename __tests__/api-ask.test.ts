import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/ask/route';
import { memoryRepositories } from '../src/lib/repositories/memory-store';

describe('/api/ask mode separation', () => {
  const previousMockMode = process.env.SOLPULSE_MOCK_MODE;
  const previousGeminiKey = process.env.GEMINI_API_KEY;

  afterEach(() => {
    if (previousMockMode === undefined) delete process.env.SOLPULSE_MOCK_MODE;
    else process.env.SOLPULSE_MOCK_MODE = previousMockMode;
    if (previousGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousGeminiKey;
  });

  it('returns a configuration error instead of falling back to mock in live mode', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    process.env.GEMINI_API_KEY = 'your_gemini_api_key';
    const diagnostic = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = await POST(new NextRequest('http://localhost/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: 'live-event', question: 'What happened?' }),
      }));

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: 'Ask AI is not configured. Please contact the project administrator.',
      });
      expect(diagnostic).toHaveBeenCalled();
    } finally {
      diagnostic.mockRestore();
    }
  });

  it('returns a configuration error when live mode has no Gemini key', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    delete process.env.GEMINI_API_KEY;
    const diagnostic = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = await POST(new NextRequest('http://localhost/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId: 'live-event', question: 'What happened?' }),
      }));

      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: 'Ask AI is not configured. Please contact the project administrator.',
      });
      expect(diagnostic).toHaveBeenCalled();
    } finally {
      diagnostic.mockRestore();
    }
  });

  it('uses the in-memory answer only when server mock mode is enabled', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'true';
    delete process.env.GEMINI_API_KEY;
    const eventId = 'ask-mock-event';
    const previousEvent = memoryRepositories.events.events.get(eventId);
    const previousSummary = memoryRepositories.events.summaries.get(eventId);
    memoryRepositories.events.events.set(eventId, {
      id: eventId,
      description: 'A mock source event.',
    });
    memoryRepositories.events.summaries.set(eventId, { eli5: 'A mock explanation.' });
    try {
      const response = await POST(new NextRequest('http://localhost/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, question: 'What happened?' }),
      }));

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        answer: 'Mock mode: A mock explanation.',
        mode: 'mock',
      });
    } finally {
      if (previousEvent) memoryRepositories.events.events.set(eventId, previousEvent);
      else memoryRepositories.events.events.delete(eventId);
      if (previousSummary) memoryRepositories.events.summaries.set(eventId, previousSummary);
      else memoryRepositories.events.summaries.delete(eventId);
    }
  });

  it('rejects oversized request bodies', async () => {
    const response = await POST(new NextRequest('http://localhost/api/ask', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': '70000',
      },
      body: '{}',
    }));
    expect(response.status).toBe(413);
  });
});
