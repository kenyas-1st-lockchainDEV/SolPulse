import { Item } from 'rss-parser';
import { fetchRSSFeed, normalizeRSSItem } from '../src/lib/ingestion/rss';
import { createContentHash, buildCorrelationGroups } from '../src/lib/ingestion/dedupe-correlation';
import { isEventRelevant } from '../src/lib/ingestion/filters';
import { fetchRecentXPosts, normalizeXPost } from '../src/lib/ingestion/x';

describe('source normalization and filtering', () => {
  it('normalizes RSS GUIDs and valid publication timestamps', () => {
    const event = normalizeRSSItem({
      guid: 'article-guid',
      title: 'Solana protocol update',
      link: 'https://example.com/solana-update',
      isoDate: '2026-12-13T10:00:00.000Z',
      contentSnippet: 'A protocol announcement.',
    } as Item, {
      name: 'Example Protocol',
      url: 'https://example.com/feed.xml',
    });

    expect(event.source_type).toBe('rss');
    expect(event.source_id).toBe('article-guid');
    expect(event.block_time).toBe('2026-12-13T10:00:00.000Z');
  });

  it('rejects RSS redirects to a different host', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: 'http://127.0.0.1/private-feed.xml' },
      })
    );
    try {
      await expect(fetchRSSFeed({
        name: 'Example Protocol',
        url: 'https://example.com/feed.xml',
      })).rejects.toThrow('not allowed');
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('normalizes an X post with its author and canonical status URL', () => {
    const event = normalizeXPost({
      id: 'post-123',
      text: 'Solana protocol update',
      author_id: 'author-1',
      created_at: '2026-12-13T10:00:00.000Z',
    }, {
      id: 'author-1',
      username: 'solana_dev',
      name: 'Solana Developer',
    });

    expect(event.source_type).toBe('x');
    expect(event.source_id).toBe('post-123');
    expect(event.source_url).toBe('https://x.com/solana_dev/status/post-123');
    expect(event.normalized_data.username).toBe('solana_dev');
  });

  it('uses the official X recent-search endpoint and bearer authentication', async () => {
    const previousToken = process.env.X_BEARER_TOKEN;
    process.env.X_BEARER_TOKEN = 'test-bearer-token';
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      data: [{
        id: 'post-456',
        text: 'Solana ecosystem update',
        author_id: 'author-2',
        created_at: '2026-12-13T11:00:00.000Z',
      }],
      includes: { users: [{ id: 'author-2', username: 'builder' }] },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    try {
      const events = await fetchRecentXPosts(10);
      const [input, init] = fetchMock.mock.calls[0];
      const headers = new Headers(init?.headers);

      expect(new URL(String(input)).pathname).toBe('/2/tweets/search/recent');
      expect(headers.get('Authorization')).toBe('Bearer test-bearer-token');
      expect(events).toHaveLength(1);
      expect(events[0].source_id).toBe('post-456');
    } finally {
      fetchMock.mockRestore();
      if (previousToken === undefined) delete process.env.X_BEARER_TOKEN;
      else process.env.X_BEARER_TOKEN = previousToken;
    }
  });

  it('rejects events below the relevance threshold', () => {
    expect(isEventRelevant({ is_relevant: true, relevance_score: 0.55 })).toBe(true);
    expect(isEventRelevant({ is_relevant: true, relevance_score: 0.54 })).toBe(false);
    expect(isEventRelevant({ is_relevant: false, relevance_score: 1 })).toBe(false);
  });

  it('deduplicates identical content independent of source URL', () => {
    const text = 'Solana protocol announces a major network upgrade for validators.';
    expect(createContentHash('Network upgrade', `${text} https://one.example`))
      .toBe(createContentHash('Network upgrade', `${text} https://two.example`));
    expect(createContentHash('SOL', 'Short mention')).toBeNull();
  });

  it('groups recent cross-source evidence by specific entity and ignores generic entities', () => {
    const base = {
      event_type: 'ECOSYSTEM_NEWS',
      title: 'Protocol update',
      description: 'A development update with supporting details.',
      source_reference: null,
      ai_analysis: { relevant_entities: ['Jupiter Exchange', 'Solana'] },
    };
    const groups = buildCorrelationGroups([
      { ...base, event_id: 'helius-id', source_type: 'helius', block_time: '2026-12-13T10:00:00.000Z' },
      { ...base, event_id: 'x-id', source_type: 'x', block_time: '2026-12-13T11:00:00.000Z' },
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0].entity).toBe('jupiter exchange');
    expect(groups[0].events.map((event) => event.event_id)).toEqual(['helius-id', 'x-id']);
  });
});
