import type { AISummary, IngestionReport, NormalizedEvent } from '@/types';
import type { IntelligenceProvider } from '@/lib/intelligence/types';
import type { SourceProvider } from '@/lib/providers/types';
import type {
  CorrelationMemberRepository,
  CorrelationRepository,
  EventRepository,
  IngestionRunRepository,
} from '@/lib/repositories/types';
import { analyzeAndSummarizeEvent, correlateEvidence } from './gemini';
import { HeliusSourceProvider } from './helius';
import { RSSSourceProvider } from './rss';
import { XSourceProvider } from './x';
import { buildCorrelationGroups, createContentHash, createCorrelationKey } from './dedupe-correlation';
import { isEventRelevant } from './filters';
import {
  SupabaseCorrelationMemberRepository,
  SupabaseCorrelationRepository,
  SupabaseEventRepository,
  SupabaseIngestionRunRepository,
} from '@/lib/repositories/supabase';
import { getSolPulseConfig, validateServerEnvironment } from '@/lib/config';
import { MockIntelligenceProvider } from '@/lib/intelligence/mock';
import { MockSourceProvider } from '@/lib/providers/mock';
import { memoryRepositories } from '@/lib/repositories/memory-store';

export interface IngestionPipelineOptions {
  providers?: SourceProvider[];
  intelligence?: IntelligenceProvider;
  events?: EventRepository;
  runs?: IngestionRunRepository;
  correlations?: CorrelationRepository;
  correlationMembers?: CorrelationMemberRepository;
  runKey?: string;
}

function createReport(): IngestionReport {
  return {
    status: 'success',
    events_processed: 0,
    articles_processed: 0,
    x_posts_processed: 0,
    irrelevant_filtered: 0,
    duplicates_skipped: 0,
    duplicates_collapsed: 0,
    correlations_created: 0,
    errors: [],
    started_at: new Date().toISOString(),
    completed_at: '',
    duration_ms: 0,
    helius_processed: 0,
    rss_processed: 0,
    provider_errors: [],
    collection_counts: {},
    processing_counts: {},
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'An unexpected error occurred.';
}

function recordError(report: IngestionReport, context: string, error: unknown): void {
  report.errors.push(`${context}: ${errorMessage(error)}`);
}

function countAccepted(report: IngestionReport, event: NormalizedEvent): void {
  if (event.source_type === 'helius') {
    report.events_processed++;
    report.helius_processed++;
  } else if (event.source_type === 'rss') {
    report.articles_processed++;
    report.rss_processed++;
  } else if (event.source_type === 'x') {
    report.x_posts_processed++;
  }
  report.processing_counts[event.source_type] =
    (report.processing_counts[event.source_type] || 0) + 1;
}

export function createLivePipelineDependencies(): Required<Omit<IngestionPipelineOptions, 'providers' | 'intelligence' | 'runKey'>> & {
  providers: SourceProvider[];
  intelligence: IntelligenceProvider;
} {
  const environment = validateServerEnvironment();
  if (!environment.ok) {
    throw new Error(`Live ingestion is missing required server configuration: ${environment.missing.join(', ')}`);
  }
  const config = getSolPulseConfig();
  return {
    providers: [
      new HeliusSourceProvider(config.heliusEnabled, undefined, config.heliusLimit),
      new RSSSourceProvider(config.rssEnabled),
      new XSourceProvider(config.xEnabled, config.xMaxResults),
    ],
    intelligence: {
      name: 'Gemini',
      analyzeAndSummarize: analyzeAndSummarizeEvent,
      correlateEvidence,
    },
    events: new SupabaseEventRepository(),
    runs: new SupabaseIngestionRunRepository(),
    correlations: new SupabaseCorrelationRepository(),
    correlationMembers: new SupabaseCorrelationMemberRepository(),
  };
}

export function createMemoryPipelineDependencies(): Required<Omit<IngestionPipelineOptions, 'providers' | 'intelligence' | 'runKey'>> & {
  providers: SourceProvider[];
  intelligence: IntelligenceProvider;
} {
  return {
    providers: [
      new MockSourceProvider('Mock Helius', 'helius'),
      new MockSourceProvider('Mock RSS', 'rss'),
      new MockSourceProvider('Mock X', 'x'),
    ],
    intelligence: new MockIntelligenceProvider(),
    events: memoryRepositories.events,
    runs: memoryRepositories.runs,
    correlations: memoryRepositories.correlations,
    correlationMembers: memoryRepositories.members,
  };
}

export async function runIngestionPipeline(
  options: IngestionPipelineOptions = {}
): Promise<IngestionReport> {
  const live = createLivePipelineDependencies();
  const providers = options.providers || live.providers;
  const intelligence = options.intelligence || live.intelligence;
  const events = options.events || live.events;
  const runs = options.runs || live.runs;
  const correlations = options.correlations || live.correlations;
  const report = createReport();

  const lockKey = options.runKey || 'solpulse-ingestion';
  let runId: string | null = null;
  let lockAcquired = false;
  try {
    const acquiredLock = await runs.tryAcquireLock(lockKey);
    if (!acquiredLock) {
      report.status = 'failed';
      report.completed_at = new Date().toISOString();
      report.duration_ms = 0;
      report.errors.push('Another ingestion run is already active.');
      return report;
    }
    lockAcquired = true;
    runId = await runs.start(report.started_at);
  } catch (error) {
    report.status = 'failed';
    report.completed_at = new Date().toISOString();
    recordError(report, 'Could not start the ingestion run', error);
    if (lockAcquired) {
      try {
        await runs.releaseLock(lockKey);
      } catch (cleanupError) {
        recordError(report, 'Could not release the ingestion lock after startup failed', cleanupError);
      }
    }
    return report;
  }

  try {
    const collected: NormalizedEvent[] = [];
    for (const provider of providers) {
      if (!provider.enabled) continue;
      try {
        const result = await provider.collect();
        collected.push(...result.events);
        report.collection_counts[result.source_type] = result.collected_count;
        if (result.errors?.length) {
          for (const providerError of result.errors) {
            if (!report.provider_errors.some((item) =>
              item.provider === providerError.provider && item.code === providerError.code
            )) {
              report.provider_errors.push(providerError);
              recordError(
                report,
                providerError.code
                  ? `${providerError.provider} (${providerError.code})`
                  : providerError.provider,
                providerError.message
              );
            }
          }
        } else if (result.error) {
          report.provider_errors.push(result.error);
          recordError(report, result.provider, result.error.message);
        }
      } catch (error) {
        report.provider_errors.push({
          provider: provider.name,
          message: errorMessage(error),
          retryable: false,
        });
        recordError(report, provider.name, error);
      }
    }

    const seenSourceIds = new Set<string>();
    const seenContentHashes = new Set<string>();
    for (const event of collected) {
      const identity = event.source_id ? `${event.source_type}:${event.source_id}` : null;
      const contentHash = createContentHash(event.title, event.description);
      try {
        if (identity && seenSourceIds.has(identity)) {
          report.duplicates_skipped++;
          continue;
        }
        if (contentHash && seenContentHashes.has(contentHash)) {
          report.duplicates_skipped++;
          continue;
        }
        if (await events.existsByIdentity(event, contentHash)) {
          report.duplicates_skipped++;
          continue;
        }

        const assessment: AISummary = await intelligence.analyzeAndSummarize(event);
        if (!isEventRelevant(assessment)) {
          report.irrelevant_filtered++;
          report.processing_counts.rejected =
            (report.processing_counts.rejected || 0) + 1;
          continue;
        }
        await events.insertEventAndSummary(event, assessment, contentHash);
        countAccepted(report, event);
        if (identity) seenSourceIds.add(identity);
        if (contentHash) seenContentHashes.add(contentHash);
      } catch (error) {
        if (typeof error === 'object' && error !== null &&
          'code' in error && error.code === '23505') {
          report.duplicates_skipped++;
          continue;
        }
        recordError(report, `Processing ${event.source_type} item`, error);
      }
    }

    const evidence = await events.loadRecentEvidence();
    for (const group of buildCorrelationGroups(evidence)) {
      try {
        const correlation = await intelligence.correlateEvidence(group.events);
        if (!correlation.related) continue;
        const citedEvents = group.events.filter((event) =>
          correlation.evidence_event_ids.includes(event.event_id)
        );
        const sourceTypes = [...new Set(citedEvents.map((event) => event.source_type))];
        if (citedEvents.length < 2 || sourceTypes.length < 2) continue;

        const canonicalEvent = [...citedEvents].sort((a, b) =>
          (a.source_type === 'helius' ? 0 : a.source_type === 'rss' ? 1 : 2) -
          (b.source_type === 'helius' ? 0 : b.source_type === 'rss' ? 1 : 2) ||
          Date.parse(a.block_time || '') - Date.parse(b.block_time || '')
        )[0];
        const duplicateIds = correlation.duplicate_event_ids.filter((id) =>
          id !== canonicalEvent.event_id &&
          citedEvents.some((event) => event.event_id === id)
        );
        const persisted = await correlations.persistCorrelation({
          correlation_key: createCorrelationKey(group.entity, citedEvents),
          headline: correlation.headline,
          summary: correlation.summary,
          relationship: correlation.relationship,
          relevant_entities: [group.entity],
          source_types: sourceTypes,
          evidence: citedEvents.map((event) => ({
            event_id: event.event_id,
            source_type: event.source_type,
            source_reference: event.source_reference,
            title: event.title,
            block_time: event.block_time,
          })),
          model_name: correlation.model_identifier,
          event_ids: citedEvents.map((event) => event.event_id),
          canonical_event_id: canonicalEvent.event_id,
          duplicate_event_ids: duplicateIds,
        });
        report.duplicates_collapsed += persisted.duplicates_collapsed;
        report.correlations_created++;
      } catch (error) {
        recordError(report, `Cross-source correlation (${group.entity})`, error);
      }
    }
  } catch (error) {
    recordError(report, 'Ingestion pipeline', error);
  }

  report.completed_at = new Date().toISOString();
  report.duration_ms = Date.parse(report.completed_at) - Date.parse(report.started_at);
  const processed = report.events_processed + report.articles_processed + report.x_posts_processed +
    (report.processing_counts.bluesky || 0) +
    report.duplicates_collapsed + report.correlations_created;
  report.status = report.errors.length === 0
    ? 'success'
    : processed > 0 ? 'partial_success' : 'failed';

  try {
    await runs.finalize(runId, report);
  } catch (error) {
    recordError(report, 'Could not finalize the ingestion run', error);
  }
  try {
    await runs.releaseLock(lockKey);
  } catch (error) {
    recordError(report, 'Could not release the ingestion lock', error);
  }
  return report;
}
