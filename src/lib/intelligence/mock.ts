import type { AISummary, Correlation, NormalizedEvent } from '@/types';
import type { CorrelationEvidence } from '@/lib/ingestion/gemini';
import type { IntelligenceProvider } from './types';

export class MockIntelligenceProvider implements IntelligenceProvider {
  readonly name = 'deterministic-mock';

  async analyzeAndSummarize(event: NormalizedEvent): Promise<AISummary> {
    const isRelevant = !/\b(promo|airdrop|buy now|giveaway)\b/i.test(
      `${event.title || ''} ${event.description || ''}`
    );
    const headline = event.title || 'Solana ecosystem update';
    const observed = event.description || event.title || 'No description supplied.';
    return {
      is_relevant: isRelevant,
      relevance_score: isRelevant ? 0.9 : 0.2,
      relevance_reason: isRelevant
        ? 'The supplied source data contains a specific ecosystem update.'
        : 'The supplied text appears promotional.',
      headline,
      summary: observed,
      best_friend: `Here’s the update: ${observed}`,
      hard_data: `Observed evidence: ${observed}`,
      eli5: `This means: ${observed}`,
      event_category: event.event_type,
      relevant_entities: /\bjupiter\b/i.test(`${event.title || ''} ${event.description || ''}`)
        ? ['Jupiter']
        : [
          event.normalized_data.publisher
          ? String(event.normalized_data.publisher)
          : event.normalized_data.program
            ? String(event.normalized_data.program)
            : event.normalized_data.username
              ? `@${String(event.normalized_data.username)}`
              : 'Jupiter',
      ],
      verified_facts: [observed],
      source_references: [event.source_url, event.transaction_signature].filter(
        (value): value is string => typeof value === 'string'
      ),
      generation_timestamp: '2026-12-14T12:00:00.000Z',
      model_identifier: this.name,
    };
  }

  async correlateEvidence(evidence: CorrelationEvidence[]): Promise<Correlation> {
    const sourceTypes = [...new Set(evidence.map((item) => item.source_type))];
    const sharedEntities = evidence[0]?.relevant_entities.filter((entity) =>
      evidence.slice(1).every((item) => item.relevant_entities.includes(entity))
    ) || [];
    const text = evidence.map((item) => `${item.title || ''} ${item.description || ''}`).join(' ').toLowerCase();
    const hasContradiction = /\b(denied|false|contradicts|unconfirmed|reverted)\b/i.test(text);
    const related = sourceTypes.length >= 2 && sharedEntities.length > 0;
    const relationship: Correlation['relationship'] = hasContradiction
      ? 'contradicts'
      : related
        ? 'corroborates'
        : 'contextualizes';
    const duplicateIds = evidence.length > 1
      ? evidence.slice(1).filter((item) =>
          evidence[0].title && item.title &&
          item.title.toLowerCase() === evidence[0].title.toLowerCase()
        ).map((item) => item.event_id)
      : [];
    return {
      related,
      relationship,
      headline: related ? 'Cross-source ecosystem update' : 'Insufficient cross-source evidence',
      summary: related
        ? 'Multiple source types provide context for the matching entity.'
        : 'The supplied evidence does not span multiple sources.',
      evidence_event_ids: related ? evidence.map((item) => item.event_id) : [],
      duplicate_event_ids: duplicateIds,
      relevant_entities: evidence.flatMap((item) => item.relevant_entities).filter(
        (value, index, list) => list.indexOf(value) === index
      ),
      model_identifier: this.name,
      generation_timestamp: '2026-12-14T12:00:00.000Z',
    };
  }
}
