import { MockIntelligenceProvider } from '../src/lib/intelligence/mock';

describe('deterministic mock correlation', () => {
  const base = {
    event_type: 'ECOSYSTEM_NEWS',
    title: 'Jupiter update',
    description: 'Jupiter released an update.',
    source_reference: null,
    block_time: '2026-12-14T12:00:00.000Z',
  };

  it('detects corroboration for a shared entity', async () => {
    const intelligence = new MockIntelligenceProvider();
    const result = await intelligence.correlateEvidence([
      { ...base, event_id: 'helius-1', source_type: 'helius', relevant_entities: ['Jupiter'] },
      { ...base, event_id: 'rss-1', source_type: 'rss', relevant_entities: ['Jupiter'] },
    ]);
    expect(result.related).toBe(true);
    expect(result.relationship).toBe('corroborates');
  });

  it('detects contradiction terms', async () => {
    const intelligence = new MockIntelligenceProvider();
    const result = await intelligence.correlateEvidence([
      { ...base, event_id: 'helius-1', source_type: 'helius', relevant_entities: ['Jupiter'], description: 'Jupiter update confirmed.' },
      { ...base, event_id: 'x-1', source_type: 'x', relevant_entities: ['Jupiter'], description: 'Jupiter claim was denied.' },
    ]);
    expect(result.relationship).toBe('contradicts');
  });

  it('does not correlate unrelated entities', async () => {
    const intelligence = new MockIntelligenceProvider();
    const result = await intelligence.correlateEvidence([
      { ...base, event_id: 'rss-1', source_type: 'rss', relevant_entities: ['Jupiter'] },
      { ...base, event_id: 'x-1', source_type: 'x', relevant_entities: ['Raydium'] },
    ]);
    expect(result.related).toBe(false);
  });

  it('identifies exact duplicate records but preserves distinct evidence', async () => {
    const intelligence = new MockIntelligenceProvider();
    const duplicate = await intelligence.correlateEvidence([
      { ...base, event_id: 'rss-1', source_type: 'rss', relevant_entities: ['Jupiter'] },
      { ...base, event_id: 'x-1', source_type: 'x', relevant_entities: ['Jupiter'], description: 'Jupiter update with new evidence.' },
    ]);
    expect(duplicate.duplicate_event_ids).toEqual(['x-1']);

    const independent = await intelligence.correlateEvidence([
      { ...base, event_id: 'rss-1', source_type: 'rss', relevant_entities: ['Jupiter'], title: 'Jupiter treasury update' },
      { ...base, event_id: 'x-1', source_type: 'x', relevant_entities: ['Jupiter'], title: 'Jupiter technical discussion' },
    ]);
    expect(independent.duplicate_event_ids).toEqual([]);
  });
});
