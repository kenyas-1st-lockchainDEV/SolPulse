import { NextRequest } from 'next/server';
import { GET } from '../src/app/api/feed/route';
import { memoryRepositories } from '../src/lib/repositories/memory-store';

describe('/api/feed', () => {
  it('returns a mock feed with pagination and source filtering', async () => {
    const previous = process.env.SOLPULSE_MOCK_MODE;
    process.env.SOLPULSE_MOCK_MODE = 'true';
    const eventId = await memoryRepositories.events.insertEventAndSummary({
      source_type: 'x',
      source_id: 'feed-test-x',
      event_type: 'ECOSYSTEM_NEWS',
      title: 'Jupiter ecosystem update',
      description: 'Jupiter ecosystem update with evidence.',
      raw_data: {},
      normalized_data: {},
      source_url: 'https://x.com/test/status/feed-test-x',
      block_time: '2026-12-14T12:00:00.000Z',
      verification_status: 'unverified',
    }, {
      is_relevant: true,
      relevance_score: 0.9,
      relevance_reason: 'Specific ecosystem evidence.',
      headline: 'Jupiter ecosystem update',
      summary: 'Jupiter ecosystem update.',
      best_friend: 'Jupiter ecosystem update.',
      hard_data: 'Jupiter ecosystem update.',
      eli5: 'Jupiter ecosystem update.',
      event_category: 'ECOSYSTEM_NEWS',
      relevant_entities: ['Jupiter'],
      verified_facts: [],
      source_references: ['https://x.com/test/status/feed-test-x'],
      generation_timestamp: '2026-12-14T12:00:00.000Z',
      model_identifier: 'test',
    }, null);

    try {
      const response = await GET(new NextRequest('http://localhost/api/feed?source=x&page=1&limit=10'));
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.mode).toBe('mock');
      expect(body.pagination.page).toBe(1);
      expect(body.data.some((event: { id: string }) => event.id === eventId)).toBe(true);
    } finally {
      memoryRepositories.events.events.delete(eventId);
      memoryRepositories.events.summaries.delete(eventId);
      if (previous === undefined) delete process.env.SOLPULSE_MOCK_MODE;
      else process.env.SOLPULSE_MOCK_MODE = previous;
    }
  });

  it('rejects invalid source filters', async () => {
    const previous = process.env.SOLPULSE_MOCK_MODE;
    process.env.SOLPULSE_MOCK_MODE = 'true';
    try {
      const response = await GET(new NextRequest('http://localhost/api/feed?source=telegram'));
      expect(response.status).toBe(400);
    } finally {
      if (previous === undefined) delete process.env.SOLPULSE_MOCK_MODE;
      else process.env.SOLPULSE_MOCK_MODE = previous;
    }
  });

  it('accepts Bluesky as a source filter', async () => {
    const previous = process.env.SOLPULSE_MOCK_MODE;
    process.env.SOLPULSE_MOCK_MODE = 'true';
    try {
      const response = await GET(new NextRequest('http://localhost/api/feed?source=bluesky'));
      expect(response.status).toBe(200);
    } finally {
      if (previous === undefined) delete process.env.SOLPULSE_MOCK_MODE;
      else process.env.SOLPULSE_MOCK_MODE = previous;
    }
  });
});
