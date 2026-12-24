import { IngestionReport, NormalizedEvent } from '../src/types';
import { supabaseAdmin } from '../src/lib/supabase/client';
import { analyzeAndSummarizeEvent, correlateEvidence } from '../src/lib/ingestion/gemini';
import { fetchRecentTransactions } from '../src/lib/ingestion/helius';
import { fetchRSSFeed } from '../src/lib/ingestion/rss';
import { fetchRecentXPosts } from '../src/lib/ingestion/x';
import { BlueskyEventProvider, normalizeBlueskyPost } from '../src/lib/ingestion/bluesky';
import { runIngestionPipeline } from '../src/lib/ingestion/pipeline';
import { Correlation } from '../src/types';
import { SupabaseCorrelationRepository, SupabaseEventRepository } from '../src/lib/repositories/supabase';
import {
  MemoryCorrelationMemberRepository,
  MemoryCorrelationRepository,
  MemoryEventRepository,
  MemoryIngestionRunRepository,
} from '../src/lib/repositories/memory';

jest.mock('@/lib/supabase/client', () => ({
  supabaseAdmin: { from: jest.fn(), rpc: jest.fn() },
}));
jest.mock('@/lib/ingestion/helius', () => ({
  fetchRecentTransactions: jest.fn().mockResolvedValue([]),
  normalizeHeliusEvent: jest.fn(),
  HeliusSourceProvider: class {
    name = 'Helius';
    sourceType = 'helius';
    enabled = true;
    async collect() {
      return { provider: this.name, source_type: this.sourceType, events: [], collected_count: 0, duration_ms: 0 };
    }
  },
}));
jest.mock('@/lib/ingestion/rss', () => ({
  fetchRSSFeed: jest.fn().mockResolvedValue([]),
  VERIFIED_RSS_SOURCES: [{ name: 'Test RSS', url: 'https://example.test/feed.xml' }],
  RSSSourceProvider: class {
    name = 'RSS';
    sourceType = 'rss';
    enabled = true;
    async collect() {
      return { provider: this.name, source_type: this.sourceType, events: [], collected_count: 0, duration_ms: 0 };
    }
  },
}));
jest.mock('@/lib/ingestion/x', () => ({
  fetchRecentXPosts: jest.fn().mockResolvedValue([]),
  XSourceProvider: class {
    name = 'X';
    sourceType = 'x';
    enabled = true;
    async collect() {
      const events = await jest.requireMock('@/lib/ingestion/x').fetchRecentXPosts(25);
      return { provider: this.name, source_type: this.sourceType, events, collected_count: events.length, duration_ms: 0 };
    }
  },
}));
jest.mock('@/lib/ingestion/gemini', () => ({
  analyzeAndSummarizeEvent: jest.fn(),
  correlateEvidence: jest.fn(),
}));

interface DatabaseResult {
  data: unknown;
  error: unknown;
}

let identityLookupError: unknown = null;

class MockQueryBuilder {
  private operation = 'select';
  private selectedIds: string[] = [];

  constructor(
    private readonly table: string,
    private readonly inserted: { table: string; value: unknown }[],
    private readonly recentEvidence: Record<string, unknown>[]
  ) {}

  select(): this { return this; }
  eq(): this { return this; }
  is(): this { return this; }
  in(_column: string, values: string[]): this {
    this.selectedIds = values;
    return this;
  }
  limit(): this { return this; }
  gte(): this { return this; }
  not(): this { return this; }
  order(): this { return this; }

  insert(value: unknown): this {
    this.operation = 'insert';
    this.inserted.push({ table: this.table, value });
    return this;
  }

  update(): this {
    this.operation = 'update';
    return this;
  }

  upsert(value: unknown): this {
    this.operation = 'upsert';
    this.inserted.push({ table: this.table, value });
    return this;
  }

  single(): Promise<DatabaseResult> {
    const id = this.table === 'ingestion_runs'
      ? 'run-1'
      : this.table === 'event_correlations'
        ? 'correlation-1'
        : 'event-1';
    return Promise.resolve({ data: { id }, error: null });
  }

  maybeSingle(): Promise<DatabaseResult> {
    return Promise.resolve({ data: null, error: identityLookupError });
  }

  private result(): DatabaseResult {
    if (this.operation === 'select' && this.table === 'events') {
      return { data: this.recentEvidence, error: null };
    }
    if (this.operation === 'update' && this.table === 'events') {
      return { data: this.selectedIds.map((id) => ({ id })), error: null };
    }
    return { data: null, error: null };
  }

  then<TResult1 = DatabaseResult, TResult2 = never>(
    onfulfilled?: ((value: DatabaseResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.result()).then(onfulfilled, onrejected);
  }
}

function createEvent(sourceId: string): NormalizedEvent {
  return {
    source_type: 'x',
    source_id: sourceId,
    event_type: 'ECOSYSTEM_NEWS',
    title: 'A Solana protocol release with a significant network update',
    description: `Solana protocol release ${sourceId} with evidence about a significant network update.`,
    raw_data: { id: sourceId },
    normalized_data: {},
    source_url: `https://x.com/i/web/status/${sourceId}`,
    block_time: '2026-12-13T10:00:00.000Z',
    verification_status: 'unverified',
  };
}

function createAssessment(isRelevant: boolean) {
  return {
    is_relevant: isRelevant,
    relevance_score: isRelevant ? 0.9 : 0.2,
    relevance_reason: isRelevant ? 'Specific Solana update.' : 'Unrelated promotion.',
    headline: 'Solana protocol update',
    summary: 'The post describes a protocol release.',
    best_friend: 'A protocol shared a release update.',
    hard_data: 'The post states that a release is available.',
    eli5: 'A Solana project shared an update.',
    event_category: 'ECOSYSTEM_NEWS' as const,
    relevant_entities: ['Jupiter Exchange'],
    verified_facts: [],
    source_references: [],
    generation_timestamp: '2026-12-13T10:00:00.000Z',
    model_identifier: 'test-model',
  };
}

describe('ingestion pipeline persistence', () => {
  const inserted: { table: string; value: unknown }[] = [];
  let recentEvidence: Record<string, unknown>[] = [];

  beforeEach(() => {
    inserted.length = 0;
    recentEvidence = [];
    identityLookupError = null;
    const from = supabaseAdmin.from as unknown as jest.MockedFunction<(table: string) => MockQueryBuilder>;
    from.mockImplementation((table: string) => new MockQueryBuilder(table, inserted, recentEvidence));
    jest.mocked(fetchRecentTransactions).mockResolvedValue([]);
    jest.mocked(fetchRSSFeed).mockResolvedValue([]);
    jest.mocked(fetchRecentXPosts).mockResolvedValue([
      createEvent('relevant-post'),
      createEvent('relevant-post'),
      createEvent('irrelevant-post'),
    ]);
    jest.mocked(analyzeAndSummarizeEvent).mockImplementation(async (event) =>
      createAssessment(event.source_id !== 'irrelevant-post')
    );
    jest.mocked(correlateEvidence).mockReset();
  });

  it('fails closed when checking whether an event identity already exists fails', async () => {
    const lookupError = new Error('identity query unavailable');
    identityLookupError = lookupError;

    await expect(new SupabaseEventRepository().existsByIdentity(createEvent('retry-post'), null))
      .rejects.toBe(lookupError);
  });

  it('persists relevant records once, filters irrelevant content, and reports duplicates', async () => {
    const memoryEvents = new MemoryEventRepository();
    const memoryRuns = new MemoryIngestionRunRepository();
    const memoryMembers = new MemoryCorrelationMemberRepository();
    const memoryCorrelations = new MemoryCorrelationRepository(memoryEvents, memoryMembers);
    const report: IngestionReport = await runIngestionPipeline({
      providers: [{
        name: 'X',
        sourceType: 'x',
        enabled: true,
        collect: async () => ({
          provider: 'X',
          source_type: 'x',
          events: await fetchRecentXPosts(25),
          collected_count: (await fetchRecentXPosts(25)).length,
          duration_ms: 0,
        }),
      }],
      intelligence: {
        name: 'test',
        analyzeAndSummarize: analyzeAndSummarizeEvent,
        correlateEvidence,
      },
      events: memoryEvents,
      runs: memoryRuns,
      correlations: memoryCorrelations,
      correlationMembers: memoryMembers,
    });
    const eventRows = [...memoryEvents.events.values()];
    const summaryRows = [...memoryEvents.summaries.values()];

    expect(report.status).toBe('success');
    expect(report.x_posts_processed).toBe(1);
    expect(report.irrelevant_filtered).toBe(1);
    expect(report.duplicates_skipped).toBe(1);
    expect(eventRows).toHaveLength(1);
    expect(summaryRows).toHaveLength(1);
  });

  it('persists normalized Bluesky provenance through the production event repository', async () => {
    const event = normalizeBlueskyPost({
      kind: 'commit',
      did: 'did:plc:bluesky-test',
      seq: 123,
      time: '2026-12-23T10:00:00.000Z',
      commit: {
        operation: 'create',
        collection: 'app.bsky.feed.post',
        rkey: 'post-key',
        rev: '3mabc',
        cid: 'bafyreiexample',
        record: {
          $type: 'app.bsky.feed.post',
          text: 'Solana protocol release with a major network update',
          createdAt: '2026-12-23T09:59:00.000Z',
        },
      },
    });
    if (!event) throw new Error('Bluesky test fixture did not normalize.');

    const rpc = supabaseAdmin.rpc as jest.Mock;
    rpc.mockClear().mockResolvedValueOnce({ data: 'saved-bluesky-event', error: null });
    const memoryEvents = new MemoryEventRepository();
    const members = new MemoryCorrelationMemberRepository();
    const report = await runIngestionPipeline({
      providers: [new BlueskyEventProvider(event)],
      intelligence: {
        name: 'test',
        analyzeAndSummarize: async () => createAssessment(true),
        correlateEvidence,
      },
      events: new SupabaseEventRepository(),
      runs: new MemoryIngestionRunRepository(),
      correlations: new MemoryCorrelationRepository(memoryEvents, members),
      correlationMembers: members,
      runKey: 'bluesky-supabase-persistence-test',
    });

    expect(report.status).toBe('success');
    expect(report.processing_counts.bluesky).toBe(1);
    expect(rpc).toHaveBeenCalledWith('insert_event_and_summary', expect.objectContaining({
      p_source_type: 'bluesky',
      p_source_id: 'at://did:plc:bluesky-test/app.bsky.feed.post/post-key',
      p_raw_data: expect.objectContaining({
        seq: 123,
        record: { $type: 'app.bsky.feed.post', text: 'Solana protocol release with a major network update', createdAt: '2026-12-23T09:59:00.000Z' },
      }),
    }));
  });

  it('stores a Gemini-confirmed correlation when recent evidence spans sources', async () => {
    jest.mocked(fetchRecentXPosts).mockResolvedValue([createEvent('new-x-post')]);
    recentEvidence = [
      {
        id: 'prior-helius-event',
        source_type: 'helius',
        event_type: 'DEFI_ACTIVITY',
        title: 'Jupiter protocol release',
        description: 'A protocol release announcement.',
        source_url: null,
        transaction_signature: 'signature-1',
        block_time: '2026-12-13T09:00:00.000Z',
        ai_analysis: { relevant_entities: ['Jupiter Exchange'] },
      },
      {
        id: 'event-1',
        source_type: 'x',
        event_type: 'ECOSYSTEM_NEWS',
        title: 'Jupiter protocol update',
        description: 'A social post about the release.',
        source_url: 'https://x.com/i/web/status/new-x-post',
        transaction_signature: null,
        block_time: '2026-12-13T10:00:00.000Z',
        ai_analysis: { relevant_entities: ['Jupiter Exchange'] },
      },
    ];
    jest.mocked(correlateEvidence).mockResolvedValue({
      related: true,
      relationship: 'corroborates',
      headline: 'Jupiter release discussed across sources',
      summary: 'A post and an on-chain event share a specific protocol entity.',
      evidence_event_ids: ['memory-event-1', 'memory-event-2'],
      duplicate_event_ids: ['memory-event-2'],
      relevant_entities: ['Jupiter Exchange'],
      model_identifier: 'test-model',
      generation_timestamp: '2026-12-13T11:00:00.000Z',
    } satisfies Correlation);

    const memoryEvents = new MemoryEventRepository();
    const memoryRuns = new MemoryIngestionRunRepository();
    const memoryMembers = new MemoryCorrelationMemberRepository();
    const memoryCorrelations = new MemoryCorrelationRepository(memoryEvents, memoryMembers);
    await memoryEvents.insertEventAndSummary({
      source_type: 'helius',
      source_id: 'prior-helius-event',
      event_type: 'DEFI_ACTIVITY',
      title: 'Jupiter protocol release',
      description: 'A protocol release announcement.',
      raw_data: {},
      normalized_data: {},
      transaction_signature: 'signature-1',
      block_time: '2026-12-13T09:00:00.000Z',
      verification_status: 'verified',
    }, createAssessment(true), null);
    const report = await runIngestionPipeline({
      providers: [{
        name: 'X',
        sourceType: 'x',
        enabled: true,
        collect: async () => ({
          provider: 'X',
          source_type: 'x',
          events: await fetchRecentXPosts(25),
          collected_count: (await fetchRecentXPosts(25)).length,
          duration_ms: 0,
        }),
      }],
      intelligence: {
        name: 'test',
        analyzeAndSummarize: analyzeAndSummarizeEvent,
        correlateEvidence,
      },
      events: memoryEvents,
      runs: memoryRuns,
      correlations: memoryCorrelations,
      correlationMembers: memoryMembers,
    });

    expect(report.correlations_created).toBe(1);
    expect(report.duplicates_collapsed).toBe(1);
    expect(memoryCorrelations.correlations.size).toBeGreaterThan(0);
  });

  it('rolls back correlation, members, and duplicate changes when persistence fails', async () => {
    const events = new MemoryEventRepository();
    const members = new MemoryCorrelationMemberRepository();
    const correlations = new MemoryCorrelationRepository(events, members);
    const canonicalId = await events.insertEventAndSummary(
      createEvent('canonical'),
      createAssessment(true),
      null
    );
    const duplicateId = await events.insertEventAndSummary(
      createEvent('duplicate'),
      createAssessment(true),
      null
    );
    jest.spyOn(events, 'collapseDuplicates').mockRejectedValue(new Error('database failure'));

    await expect(correlations.persistCorrelation({
      correlation_key: 'test-correlation',
      headline: 'Jupiter events',
      summary: 'Related Jupiter evidence.',
      relationship: 'corroborates',
      relevant_entities: ['Jupiter'],
      source_types: ['helius', 'x'],
      evidence: [],
      model_name: 'test',
      event_ids: [canonicalId, duplicateId],
      canonical_event_id: canonicalId,
      duplicate_event_ids: [duplicateId],
    })).rejects.toThrow('database failure');

    expect(correlations.correlations.size).toBe(0);
    expect(members.members.size).toBe(0);
    expect(events.events.get(duplicateId)?.duplicate_of).toBeNull();
  });

  it('uses the atomic correlation RPC and propagates database failures', async () => {
    const rpc = supabaseAdmin.rpc as jest.Mock;
    rpc.mockResolvedValueOnce({ data: null, error: new Error('transaction failed') });
    const repository = new SupabaseCorrelationRepository();

    await expect(repository.persistCorrelation({
      correlation_key: 'test-correlation',
      headline: 'Jupiter events',
      summary: 'Related Jupiter evidence.',
      relationship: 'corroborates',
      relevant_entities: ['Jupiter'],
      source_types: ['helius', 'x'],
      evidence: [],
      model_name: 'test',
      event_ids: ['event-1', 'event-2'],
      canonical_event_id: 'event-1',
      duplicate_event_ids: ['event-2'],
    })).rejects.toThrow('transaction failed');

    expect(rpc).toHaveBeenCalledWith('persist_correlation', expect.objectContaining({
      p_canonical_event_id: 'event-1',
      p_duplicate_event_ids: ['event-2'],
    }));
  });
});
