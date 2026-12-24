import { z } from 'zod';

export const EventCategorySchema = z.enum([
  'DEX_SWAP',
  'DEFI_ACTIVITY',
  'TOKEN_MINT',
  'PROTOCOL_INTERACTION',
  'MAJOR_TRANSFER',
  'PROGRAM_DEPLOYMENT',
  'INFRASTRUCTURE',
  'ECOSYSTEM_NEWS'
]);

export type EventCategory = z.infer<typeof EventCategorySchema>;

export type SourceType = 'helius' | 'rss' | 'x' | 'bluesky';

export const NormalizedEventSchema = z.object({
  source_type: z.enum(['helius', 'rss', 'x', 'bluesky']),
  event_type: EventCategorySchema,
  source_id: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  raw_data: z.record(z.string(), z.unknown()),
  normalized_data: z.record(z.string(), z.unknown()),
  source_url: z.string().url().optional(),
  transaction_signature: z.string().optional(),
  slot: z.number().optional(),
  program_id: z.string().optional(),
  block_time: z.string().optional(), // ISO string
  verification_status: z.string().default('verified'),
  timestamp: z.string().optional(), // ISO string
});

export type NormalizedEvent = z.infer<typeof NormalizedEventSchema>;

export const AISummarySchema = z.object({
  is_relevant: z.boolean(),
  relevance_score: z.number().min(0).max(1),
  relevance_reason: z.string(),
  headline: z.string(),
  summary: z.string(),
  best_friend: z.string(),
  hard_data: z.string(),
  eli5: z.string(),
  event_category: EventCategorySchema,
  relevant_entities: z.array(z.string()),
  verified_facts: z.array(z.string()),
  source_references: z.array(z.string()),
  generation_timestamp: z.string(),
  model_identifier: z.string(),
});

export type AISummary = z.infer<typeof AISummarySchema>;

export const CorrelationSchema = z.object({
  related: z.boolean(),
  relationship: z.enum(['corroborates', 'contextualizes', 'contradicts', 'related']),
  headline: z.string(),
  summary: z.string(),
  evidence_event_ids: z.array(z.string()),
  duplicate_event_ids: z.array(z.string()),
  relevant_entities: z.array(z.string()),
  model_identifier: z.string(),
  generation_timestamp: z.string(),
});

export type Correlation = z.infer<typeof CorrelationSchema>;

export interface IngestionReport {
  status: 'success' | 'partial_success' | 'failed';
  events_processed: number;
  articles_processed: number;
  x_posts_processed: number;
  irrelevant_filtered: number;
  duplicates_skipped: number;
  duplicates_collapsed: number;
  correlations_created: number;
  errors: string[];
  started_at: string;
  completed_at: string;
  duration_ms: number;
  helius_processed: number;
  rss_processed: number;
  provider_errors: Array<{
    provider: string;
    message: string;
    code?: string;
    retryable: boolean;
  }>;
  collection_counts: Record<string, number>;
  processing_counts: Record<string, number>;
}