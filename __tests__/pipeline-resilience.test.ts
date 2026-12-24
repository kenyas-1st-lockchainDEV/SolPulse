import { createMemoryPipelineDependencies, runIngestionPipeline } from '../src/lib/ingestion/pipeline';
import {
  MemoryCorrelationMemberRepository,
  MemoryCorrelationRepository,
  MemoryEventRepository,
  MemoryIngestionRunRepository,
} from '../src/lib/repositories/memory';
import type { NormalizedEvent } from '../src/types';

function event(sourceId: string, sourceType: NormalizedEvent['source_type'] = 'x'): NormalizedEvent {
  return {
    source_type: sourceType,
    source_id: sourceId,
    event_type: 'ECOSYSTEM_NEWS',
    title: 'Jupiter announces a protocol update',
    description: 'Jupiter announced a specific protocol update with supporting details.',
    raw_data: {},
    normalized_data: { publisher: 'Jupiter' },
    source_url: `https://example.com/${sourceId}`,
    block_time: '2026-12-14T12:00:00.000Z',
    verification_status: 'verified',
  };
}

describe('production pipeline resilience', () => {
  it('uses the unified pipeline with memory repositories', async () => {
    const dependencies = createMemoryPipelineDependencies();
    const events = new MemoryEventRepository();
    const members = new MemoryCorrelationMemberRepository();
    dependencies.events = events;
    dependencies.runs = new MemoryIngestionRunRepository();
    dependencies.correlationMembers = members;
    dependencies.correlations = new MemoryCorrelationRepository(
      events,
      members
    );
    dependencies.providers = [{
      name: 'Mock X',
      sourceType: 'x',
      enabled: true,
      collect: async () => ({
        provider: 'Mock X',
        source_type: 'x',
        events: [event('x-one')],
        collected_count: 1,
        duration_ms: 1,
      }),
    }];
    const report = await runIngestionPipeline({ ...dependencies, runKey: 'memory-resilience' });
    expect(report.status).toBe('success');
    expect(report.x_posts_processed).toBe(1);
    expect(dependencies.events.queryFeed({ page: 1, limit: 10, relevance: 'all' })).resolves.toHaveProperty('count', 1);
  });

  it('continues when a provider fails and reports partial success', async () => {
    const dependencies = createMemoryPipelineDependencies();
    const events = new MemoryEventRepository();
    const members = new MemoryCorrelationMemberRepository();
    dependencies.events = events;
    dependencies.runs = new MemoryIngestionRunRepository();
    dependencies.correlationMembers = members;
    dependencies.correlations = new MemoryCorrelationRepository(
      events,
      members
    );
    dependencies.providers = [
      {
        name: 'Healthy',
        sourceType: 'rss',
        enabled: true,
        collect: async () => ({
          provider: 'Healthy',
          source_type: 'rss',
          events: [event('rss-one', 'rss')],
          collected_count: 1,
          duration_ms: 1,
        }),
      },
      {
        name: 'Failing',
        sourceType: 'x',
        enabled: true,
        collect: async () => {
          throw new Error('provider unavailable');
        },
      },
    ];
    const report = await runIngestionPipeline({ ...dependencies, runKey: 'partial-provider' });
    expect(report.status).toBe('partial_success');
    expect(report.articles_processed).toBe(1);
    expect(report.errors).toContain('Failing: provider unavailable');
  });

  it('rejects an overlapping memory run', async () => {
    const dependencies = createMemoryPipelineDependencies();
    await dependencies.runs.tryAcquireLock('concurrency-test');
    const report = await runIngestionPipeline({ ...dependencies, runKey: 'concurrency-test' });
    expect(report.status).toBe('failed');
    expect(report.errors).toContain('Another ingestion run is already active.');
  });

  it('filters irrelevant memory events', async () => {
    const dependencies = createMemoryPipelineDependencies();
    const events = new MemoryEventRepository();
    const members = new MemoryCorrelationMemberRepository();
    dependencies.events = events;
    dependencies.runs = new MemoryIngestionRunRepository();
    dependencies.correlationMembers = members;
    dependencies.correlations = new MemoryCorrelationRepository(
      events,
      members
    );
    dependencies.providers = [{
      name: 'Mock X',
      sourceType: 'x',
      enabled: true,
      collect: async () => ({
        provider: 'Mock X',
        source_type: 'x',
        events: [{
          ...event('promo'),
          title: 'Buy now giveaway',
          description: 'Airdrop buy now promotion',
        }],
        collected_count: 1,
        duration_ms: 1,
      }),
    }];
    const report = await runIngestionPipeline({ ...dependencies, runKey: 'irrelevant-test' });
    expect(report.irrelevant_filtered).toBe(1);
    expect(report.x_posts_processed).toBe(0);
  });

  it('does not create duplicate events or summaries when an acknowledged post is replayed', async () => {
    const dependencies = createMemoryPipelineDependencies();
    const events = new MemoryEventRepository();
    const members = new MemoryCorrelationMemberRepository();
    dependencies.events = events;
    dependencies.runs = new MemoryIngestionRunRepository();
    dependencies.correlationMembers = members;
    dependencies.correlations = new MemoryCorrelationRepository(events, members);
    dependencies.providers = [{
      name: 'Bluesky',
      sourceType: 'bluesky',
      enabled: true,
      collect: async () => ({
        provider: 'Bluesky',
        source_type: 'bluesky',
        events: [event('at://did:plc:test/app.bsky.feed.post/replay', 'bluesky')],
        collected_count: 1,
        duration_ms: 1,
      }),
    }];
    const analyze = jest.spyOn(dependencies.intelligence, 'analyzeAndSummarize');

    const first = await runIngestionPipeline({ ...dependencies, runKey: 'replayed-bluesky-post' });
    const replay = await runIngestionPipeline({ ...dependencies, runKey: 'replayed-bluesky-post' });

    expect(first.processing_counts.bluesky).toBe(1);
    expect(replay.duplicates_skipped).toBe(1);
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(events.events.size).toBe(1);
    expect(events.summaries.size).toBe(1);
  });

  it('releases the acquired lock when creating the run fails', async () => {
    const dependencies = createMemoryPipelineDependencies();
    const start = jest.spyOn(dependencies.runs, 'start').mockRejectedValue(new Error('run insert failed'));
    const releaseLock = jest.spyOn(dependencies.runs, 'releaseLock');

    const report = await runIngestionPipeline({ ...dependencies, runKey: 'failed-start' });

    expect(report.status).toBe('failed');
    expect(report.errors).toContain('Could not start the ingestion run: run insert failed');
    expect(start).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledWith('failed-start');
    await expect(dependencies.runs.tryAcquireLock('failed-start')).resolves.toBe('failed-start');
  });

  it('reports lock cleanup failure without replacing the run creation error', async () => {
    const dependencies = createMemoryPipelineDependencies();
    jest.spyOn(dependencies.runs, 'start').mockRejectedValue(new Error('run insert failed'));
    jest.spyOn(dependencies.runs, 'releaseLock').mockRejectedValue(new Error('lock deletion failed'));

    const report = await runIngestionPipeline({ ...dependencies, runKey: 'failed-start-cleanup' });

    expect(report.status).toBe('failed');
    expect(report.errors).toContain('Could not start the ingestion run: run insert failed');
    expect(report.errors).toContain(
      'Could not release the ingestion lock after startup failed: lock deletion failed'
    );
  });
});
