import type { AISummary, NormalizedEvent, IngestionReport, Correlation } from '@/types';

export interface EventRepository {
  existsByIdentity(event: NormalizedEvent, contentHash: string | null): Promise<boolean>;
  insertEventAndSummary(event: NormalizedEvent, assessment: AISummary, contentHash: string | null): Promise<string>;
  loadRecentEvidence(): Promise<StoredEvidence[]>;
  collapseDuplicates(canonicalId: string, duplicateIds: string[]): Promise<number>;
  queryFeed(filters: FeedFilters): Promise<FeedPage>;
}

export interface FeedFilters {
  page: number;
  limit: number;
  sourceType?: NormalizedEvent['source_type'];
  eventCategory?: string;
  relevance?: 'all' | 'relevant' | 'high';
}

export interface FeedEventRecord extends NormalizedEvent {
  id: string;
  created_at?: string;
  relevance_score: number | null;
  ai_analysis: AISummary | null;
  duplicate_of: string | null;
  summaries: Array<{
    headline: string;
    best_friend: string;
    hard_data: string;
    eli5: string;
  }>;
}

export interface FeedPage {
  data: FeedEventRecord[];
  count: number;
}

export interface StoredEvidence {
  event_id: string;
  source_type: string;
  event_type: string;
  title: string | null;
  description: string | null;
  source_reference: string | null;
  block_time: string | null;
  ai_analysis: unknown;
}

export interface IngestionRunRepository {
  start(startedAt: string): Promise<string>;
  finalize(runId: string, update: IngestionReport): Promise<void>;
  tryAcquireLock(runIdKey: string): Promise<string | null>;
  releaseLock(runId: string): Promise<void>;
}

export interface CorrelationRepository {
  persistCorrelation(input: {
    correlation_key: string;
    headline: string;
    summary: string;
    relationship: Correlation['relationship'];
    relevant_entities: string[];
    source_types: string[];
    evidence: Array<Record<string, string | null>>;
    model_name: string;
    event_ids: string[];
    canonical_event_id: string;
    duplicate_event_ids: string[];
  }): Promise<{ correlation_id: string; duplicates_collapsed: number }>;
}

export interface CorrelationMemberRepository {
  addMembers(correlationId: string, eventIds: string[]): Promise<void>;
}
