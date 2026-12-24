import { supabaseAdmin } from '@/lib/supabase/client';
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

export class SupabaseEventRepository implements EventRepository {
  async existsByIdentity(event: NormalizedEvent, contentHash: string | null): Promise<boolean> {
    if (event.source_id) {
      const { data, error } = await supabaseAdmin.from('events').select('id').eq('source_id', event.source_id).eq('source_type', event.source_type).limit(1).maybeSingle();
      if (error) throw error;
      if (data) return true;
    }
    if (event.transaction_signature) {
      const { data, error } = await supabaseAdmin.from('events').select('id').eq('transaction_signature', event.transaction_signature).limit(1).maybeSingle();
      if (error) throw error;
      if (data) return true;
    }
    if (event.source_url) {
      const { data, error } = await supabaseAdmin.from('events').select('id').eq('source_url', event.source_url).limit(1).maybeSingle();
      if (error) throw error;
      if (data) return true;
    }
    if (contentHash) {
      const { data, error } = await supabaseAdmin.from('events').select('id').eq('content_hash', contentHash).limit(1).maybeSingle();
      if (error) throw error;
      if (data) return true;
    }
    return false;
  }

  async insertEventAndSummary(
    event: NormalizedEvent,
    assessment: AISummary,
    contentHash: string | null
  ): Promise<string> {
    const { data, error } = await supabaseAdmin.rpc('insert_event_and_summary', {
      p_source_type: event.source_type,
      p_source_id: event.source_id ?? null,
      p_content_hash: contentHash,
      p_event_type: assessment.event_category,
      p_title: event.title ?? null,
      p_description: event.description ?? null,
      p_raw_data: event.raw_data,
      p_normalized_data: event.normalized_data,
      p_source_url: event.source_url ?? null,
      p_transaction_signature: event.transaction_signature ?? null,
      p_slot: event.slot ?? null,
      p_program_id: event.program_id ?? null,
      p_block_time: event.block_time ?? null,
      p_verification_status: event.verification_status,
      p_relevance_score: assessment.relevance_score,
      p_ai_analysis: assessment,
      p_summary: {
        best_friend: assessment.best_friend,
        hard_data: assessment.hard_data,
        eli5: assessment.eli5,
        headline: assessment.headline,
        structured_output: assessment,
        model_name: assessment.model_identifier,
      },
    });
    if (error) throw error;
    if (typeof data !== 'string') throw new Error('Database did not return the saved event ID.');
    return data;
  }

  async loadRecentEvidence(): Promise<StoredEvidence[]> {
    const since = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabaseAdmin
      .from('events')
      .select('id, source_type, event_type, title, description, source_url, transaction_signature, block_time, ai_analysis')
      .gte('block_time', since)
      .is('duplicate_of', null)
      .not('ai_analysis', 'is', null)
      .order('block_time', { ascending: true })
      .limit(250);
    if (error) throw error;
    return (data || []).map((event) => ({
      event_id: event.id,
      source_type: event.source_type,
      event_type: event.event_type,
      title: event.title,
      description: event.description,
      source_reference: event.source_url || event.transaction_signature,
      block_time: event.block_time,
      ai_analysis: event.ai_analysis,
    }));
  }

  async collapseDuplicates(canonicalId: string, duplicateIds: string[]): Promise<number> {
    if (duplicateIds.length === 0) return 0;
    const { data, error } = await supabaseAdmin
      .from('events')
      .update({ duplicate_of: canonicalId })
      .in('id', duplicateIds)
      .is('duplicate_of', null)
      .select('id');
    if (error) throw error;
    return data?.length || 0;
  }

  async queryFeed(filters: FeedFilters): Promise<FeedPage> {
    let query = supabaseAdmin
      .from('events')
      .select('*, summaries(best_friend, hard_data, eli5, headline)', { count: 'exact' })
      .is('duplicate_of', null)
      .order('block_time', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .range((filters.page - 1) * filters.limit, filters.page * filters.limit - 1);
    if (filters.sourceType) query = query.eq('source_type', filters.sourceType);
    if (filters.eventCategory) query = query.eq('event_type', filters.eventCategory);
    if (filters.relevance === 'relevant') query = query.gte('relevance_score', 0.55);
    if (filters.relevance === 'high') query = query.gte('relevance_score', 0.85);
    const { data, error, count } = await query;
    if (error) throw error;
    return { data: (data || []) as never[], count: count || 0 };
  }
}

export class SupabaseIngestionRunRepository implements IngestionRunRepository {
  async start(startedAt: string): Promise<string> {
    const { data, error } = await supabaseAdmin
      .from('ingestion_runs')
      .insert({ status: 'running', started_at: startedAt })
      .select('id')
      .single();
    if (error) throw error;
    if (!data?.id) throw new Error('Database did not return the ingestion run ID.');
    return data.id;
  }

  async tryAcquireLock(runIdKey: string): Promise<string | null> {
    const { data, error } = await supabaseAdmin.rpc('try_acquire_ingestion_lock', { p_lock_key: runIdKey });
    if (error) throw error;
    return typeof data === 'string' ? data : null;
  }

  async releaseLock(runId: string): Promise<void> {
    const { error } = await supabaseAdmin.rpc('release_ingestion_lock', { p_lock_key: runId });
    if (error) throw error;
  }

  async finalize(runId: string, update: IngestionReport): Promise<void> {
    const { error } = await supabaseAdmin
      .from('ingestion_runs')
      .update({
        status: update.status,
        completed_at: update.completed_at,
        events_processed: update.events_processed,
        articles_processed: update.articles_processed,
        x_posts_processed: update.x_posts_processed,
        irrelevant_filtered: update.irrelevant_filtered,
        duplicates_skipped: update.duplicates_skipped,
        duplicates_collapsed: update.duplicates_collapsed,
        correlations_created: update.correlations_created,
        duration_ms: update.duration_ms,
        provider_errors: update.provider_errors,
        collection_counts: update.collection_counts,
        processing_counts: update.processing_counts,
        errors: update.errors,
      })
      .eq('id', runId);
    if (error) throw error;
  }
}

export class SupabaseCorrelationRepository implements CorrelationRepository {
  async persistCorrelation(input: Parameters<CorrelationRepository['persistCorrelation']>[0]) {
    const { data, error } = await supabaseAdmin.rpc('persist_correlation', {
      p_correlation_key: input.correlation_key,
      p_headline: input.headline,
      p_summary: input.summary,
      p_relationship: input.relationship,
      p_relevant_entities: input.relevant_entities,
      p_source_types: input.source_types,
      p_evidence: input.evidence,
      p_model_name: input.model_name,
      p_event_ids: input.event_ids,
      p_canonical_event_id: input.canonical_event_id,
      p_duplicate_event_ids: input.duplicate_event_ids,
    });
    if (error) throw error;
    if (
      typeof data !== 'object' ||
      data === null ||
      typeof data.correlation_id !== 'string' ||
      !Number.isSafeInteger(data.duplicates_collapsed)
    ) {
      throw new Error('Database returned an invalid correlation persistence result.');
    }
    return {
      correlation_id: data.correlation_id,
      duplicates_collapsed: data.duplicates_collapsed as number,
    };
  }
}

export class SupabaseCorrelationMemberRepository implements CorrelationMemberRepository {
  async addMembers(correlationId: string, eventIds: string[]): Promise<void> {
    if (eventIds.length === 0) return;
    const { error } = await supabaseAdmin
      .from('event_correlation_members')
      .upsert(
        eventIds.map((eventId) => ({ correlation_id: correlationId, event_id: eventId })),
        { onConflict: 'correlation_id,event_id', ignoreDuplicates: true }
      );
    if (error) throw error;
  }
}
