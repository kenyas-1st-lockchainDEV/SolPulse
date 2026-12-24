import type { AISummary, IngestionReport, NormalizedEvent } from '@/types';
import type {
  CorrelationMemberRepository,
  CorrelationRepository,
  EventRepository,
  FeedFilters,
  FeedPage,
  IngestionRunRepository,
  StoredEvidence,
} from './types';

export class MemoryEventRepository implements EventRepository {
  readonly events = new Map<string, Record<string, unknown>>();
  readonly summaries = new Map<string, Record<string, unknown>>();
  private nextId = 1;

  async existsByIdentity(event: NormalizedEvent, contentHash: string | null): Promise<boolean> {
    return [...this.events.values()].some((stored) =>
      (event.source_id && stored.source_type === event.source_type && stored.source_id === event.source_id) ||
      (event.transaction_signature && stored.transaction_signature === event.transaction_signature) ||
      (event.source_url && stored.source_url === event.source_url) ||
      (contentHash && stored.content_hash === contentHash)
    );
  }

  async insertEventAndSummary(
    event: NormalizedEvent,
    assessment: AISummary,
    contentHash: string | null
  ): Promise<string> {
    const id = `memory-event-${this.nextId++}`;
    this.events.set(id, {
      id,
      source_type: event.source_type,
      source_id: event.source_id ?? null,
      content_hash: contentHash,
      event_type: assessment.event_category,
      title: event.title ?? null,
      description: event.description ?? null,
      raw_data: event.raw_data,
      normalized_data: event.normalized_data,
      source_url: event.source_url ?? null,
      transaction_signature: event.transaction_signature ?? null,
      slot: event.slot ?? null,
      program_id: event.program_id ?? null,
      block_time: event.block_time ?? null,
      verification_status: event.verification_status,
      created_at: new Date().toISOString(),
      relevance_score: assessment.relevance_score,
      ai_analysis: assessment,
      duplicate_of: null,
    });
    this.summaries.set(id, {
      event_id: id,
      best_friend: assessment.best_friend,
      hard_data: assessment.hard_data,
      eli5: assessment.eli5,
      headline: assessment.headline,
      structured_output: assessment,
      model_name: assessment.model_identifier,
    });
    return id;
  }

  async loadRecentEvidence(): Promise<StoredEvidence[]> {
    return [...this.events.values()].filter((event) => !event.duplicate_of).map((event) => ({
      event_id: String(event.id),
      source_type: String(event.source_type),
      event_type: String(event.event_type),
      title: typeof event.title === 'string' ? event.title : null,
      description: typeof event.description === 'string' ? event.description : null,
      source_reference: typeof event.source_url === 'string'
        ? event.source_url
        : typeof event.transaction_signature === 'string'
          ? event.transaction_signature
          : null,
      block_time: typeof event.block_time === 'string' ? event.block_time : null,
      ai_analysis: event.ai_analysis,
    }));
  }

  async collapseDuplicates(canonicalId: string, duplicateIds: string[]): Promise<number> {
    let collapsed = 0;
    for (const duplicateId of duplicateIds) {
      const event = this.events.get(duplicateId);
      if (event && !event.duplicate_of) {
        event.duplicate_of = canonicalId;
        collapsed++;
      }
    }
    return collapsed;
  }

  async queryFeed(filters: FeedFilters): Promise<FeedPage> {
    let rows = [...this.events.values()].filter((event) => !event.duplicate_of);
    if (filters.sourceType) rows = rows.filter((event) => event.source_type === filters.sourceType);
    if (filters.eventCategory) rows = rows.filter((event) => event.event_type === filters.eventCategory);
    if (filters.relevance === 'relevant') rows = rows.filter((event) => Number(event.relevance_score) >= 0.55);
    if (filters.relevance === 'high') rows = rows.filter((event) => Number(event.relevance_score) >= 0.85);
    rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const count = rows.length;
    const start = (filters.page - 1) * filters.limit;
    const data = rows.slice(start, start + filters.limit).map((event) => ({
      ...event,
      event_correlation_members: [],
      summaries: this.summaries.has(String(event.id))
        ? [{
            headline: String(this.summaries.get(String(event.id))?.headline || ''),
            best_friend: String(this.summaries.get(String(event.id))?.best_friend || ''),
            hard_data: String(this.summaries.get(String(event.id))?.hard_data || ''),
            eli5: String(this.summaries.get(String(event.id))?.eli5 || ''),
          }]
        : [],
    })) as never[];
    return { data, count };
  }
}

export class MemoryIngestionRunRepository implements IngestionRunRepository {
  readonly runs = new Map<string, Record<string, unknown>>();
  private readonly locks = new Set<string>();
  private nextId = 1;

  async start(startedAt: string): Promise<string> {
    const id = `memory-run-${this.nextId++}`;
    this.runs.set(id, { id, status: 'running', started_at: startedAt });
    return id;
  }

  async finalize(runId: string, update: IngestionReport): Promise<void> {
    this.runs.set(runId, { ...this.runs.get(runId), ...update });
  }

  async tryAcquireLock(runIdKey: string): Promise<string | null> {
    if (this.locks.has(runIdKey)) return null;
    this.locks.add(runIdKey);
    return runIdKey;
  }

  async releaseLock(runId: string): Promise<void> {
    this.locks.delete(runId);
  }
}

export class MemoryCorrelationRepository implements CorrelationRepository {
  readonly correlations = new Map<string, Record<string, unknown>>();
  private nextId = 1;

  constructor(
    private readonly events: MemoryEventRepository,
    private readonly members: MemoryCorrelationMemberRepository
  ) {}

  async persistCorrelation(input: Parameters<CorrelationRepository['persistCorrelation']>[0]) {
    const existing = [...this.correlations.values()].find((item) => item.correlation_key === input.correlation_key);
    const id = existing ? String(existing.id) : `memory-correlation-${this.nextId++}`;
    const previousCorrelation = this.correlations.get(id);
    const storedMembers = this.members.members.get(id);
    const previousMembers = storedMembers ? new Set(storedMembers) : undefined;
    const previousDuplicateTargets = new Map(
      input.duplicate_event_ids.map((eventId) => [
        eventId,
        this.events.events.get(eventId)?.duplicate_of,
      ])
    );
    try {
      const { event_ids, canonical_event_id, duplicate_event_ids, ...correlation } = input;
      this.correlations.set(id, {
        ...correlation,
        id,
        created_at: String(previousCorrelation?.created_at || new Date().toISOString()),
        updated_at: new Date().toISOString(),
      });
      await this.members.addMembers(id, event_ids);
      const duplicatesCollapsed = await this.events.collapseDuplicates(canonical_event_id, duplicate_event_ids);
      return { correlation_id: id, duplicates_collapsed: duplicatesCollapsed };
    } catch (error) {
      if (previousCorrelation) this.correlations.set(id, previousCorrelation);
      else this.correlations.delete(id);
      if (previousMembers) this.members.members.set(id, previousMembers);
      else this.members.members.delete(id);
      for (const [eventId, duplicateOf] of previousDuplicateTargets) {
        const event = this.events.events.get(eventId);
        if (event) event.duplicate_of = duplicateOf;
      }
      throw error;
    }
  }
}

export class MemoryCorrelationMemberRepository implements CorrelationMemberRepository {
  readonly members = new Map<string, Set<string>>();

  async addMembers(correlationId: string, eventIds: string[]): Promise<void> {
    const set = this.members.get(correlationId) || new Set<string>();
    eventIds.forEach((eventId) => set.add(eventId));
    this.members.set(correlationId, set);
  }
}
