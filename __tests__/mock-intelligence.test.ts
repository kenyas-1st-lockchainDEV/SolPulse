import { supabaseAdmin } from '../src/lib/supabase/client';
import { MockIntelligenceProvider } from '../src/lib/intelligence/mock';
import { MockSourceProvider, mockEvents } from '../src/lib/providers/mock';
import { createMemoryPipelineDependencies, runIngestionPipeline } from '../src/lib/ingestion/pipeline';

jest.mock('../src/lib/supabase/client', () => ({
  supabaseAdmin: { from: jest.fn(), rpc: jest.fn() },
}));

describe('deterministic mock providers', () => {
  it('collects all three source types and normalizes fixtures', async () => {
    expect(mockEvents.map((event) => event.source_type).sort()).toEqual(['helius', 'rss', 'x']);
    for (const sourceType of ['helius', 'rss', 'x'] as const) {
      const provider = new MockSourceProvider(`Mock ${sourceType}`, sourceType);
      const result = await provider.collect();
      expect(result.events.length).toBeGreaterThan(0);
      expect(result.events.every((event) => event.source_type === sourceType)).toBe(true);
    }
  });

  it('generates three tones and relevance without an API key', async () => {
    const intelligence = new MockIntelligenceProvider();
    const assessment = await intelligence.analyzeAndSummarize(mockEvents[0]);
    expect(assessment.best_friend).toBeTruthy();
    expect(assessment.hard_data).toBeTruthy();
    expect(assessment.eli5).toBeTruthy();
    expect(assessment.is_relevant).toBe(true);
  });

  it('runs a complete deterministic ingestion cycle', async () => {
    const dependencies = createMemoryPipelineDependencies();
    const report = await runIngestionPipeline({ ...dependencies, runKey: 'mock-test' });
    expect(report.status).toBe('success');
    expect(report.events_processed).toBe(1);
    expect(report.articles_processed).toBe(1);
    expect(report.x_posts_processed).toBe(1);
    expect(report.correlations_created).toBe(1);
    expect(supabaseAdmin.from).not.toHaveBeenCalled();
    expect(supabaseAdmin.rpc).not.toHaveBeenCalled();
  });
});
