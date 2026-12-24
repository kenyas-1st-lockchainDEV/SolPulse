-- SQL Editor bundle for migrations 130, 140, and 150 only.
-- Run only after checking the target project's migration ledger.
-- This script deliberately aborts if its prerequisite history is missing or any
-- bundled version is already recorded. It does not update migration history.
BEGIN;

DO $preflight$
BEGIN
    IF to_regclass('supabase_migrations.schema_migrations') IS NULL THEN
        RAISE EXCEPTION 'Supabase migration history is unavailable; stop and establish applied versions before deployment.';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261210000000'
    ) OR NOT EXISTS (
        SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261211000000'
    ) OR NOT EXISTS (
        SELECT 1 FROM supabase_migrations.schema_migrations WHERE version = '20261212000000'
    ) THEN
        RAISE EXCEPTION 'Required migration history 100/110/120 is not recorded; verify prerequisites before deployment.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM supabase_migrations.schema_migrations
        WHERE version IN ('20261213000000', '20261214000000', '20261215000000')
    ) THEN
        RAISE EXCEPTION 'At least one bundled migration is already recorded. Do not run this bundle unchanged; include only confirmed-pending versions.';
    END IF;
END;
$preflight$;

-- Begin 20261213000000_production_ingestion.sql
ALTER TABLE public.ingestion_runs
    ADD COLUMN IF NOT EXISTS duplicates_skipped INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS irrelevant_filtered INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS correlations_created INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS duration_ms INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS provider_errors JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS collection_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS processing_counts JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS idx_summaries_event_id_unique
    ON public.summaries (event_id);

CREATE INDEX IF NOT EXISTS idx_events_source_url
    ON public.events (source_url)
    WHERE source_url IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_block_time
    ON public.events (block_time DESC);

ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.summaries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ingestion_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sources ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.events TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.summaries TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ingestion_runs TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.sources TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.event_correlations TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.event_correlation_members TO service_role;

-- End 20261213000000_production_ingestion.sql

-- Begin 20261214000000_atomic_persistence.sql
CREATE TABLE IF NOT EXISTS public.ingestion_locks (
    lock_key TEXT PRIMARY KEY,
    run_id UUID,
    acquired_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW() + INTERVAL '30 minutes'
);

CREATE INDEX IF NOT EXISTS idx_ingestion_locks_expires_at
    ON public.ingestion_locks (expires_at);

ALTER TABLE public.ingestion_locks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ingestion_locks FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.ingestion_locks TO service_role;

CREATE OR REPLACE FUNCTION public.try_acquire_ingestion_lock(p_lock_key TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_lock_key TEXT;
BEGIN
    DELETE FROM public.ingestion_locks WHERE expires_at < NOW();
    BEGIN
        INSERT INTO public.ingestion_locks(lock_key)
        VALUES (p_lock_key);
        RETURN p_lock_key;
    EXCEPTION
        WHEN unique_violation THEN
            RETURN NULL;
    END;
END;
$$;

CREATE OR REPLACE FUNCTION public.release_ingestion_lock(p_lock_key TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    DELETE FROM public.ingestion_locks WHERE lock_key = p_lock_key;
END;
$$;

CREATE OR REPLACE FUNCTION public.insert_event_and_summary(
    p_source_type TEXT,
    p_source_id TEXT,
    p_content_hash TEXT,
    p_event_type TEXT,
    p_title TEXT,
    p_description TEXT,
    p_raw_data JSONB,
    p_normalized_data JSONB,
    p_source_url TEXT,
    p_transaction_signature TEXT,
    p_slot BIGINT,
    p_program_id TEXT,
    p_block_time TIMESTAMP WITH TIME ZONE,
    p_verification_status TEXT,
    p_relevance_score NUMERIC,
    p_ai_analysis JSONB,
    p_summary JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_event_id UUID;
BEGIN
    INSERT INTO public.events (
        source_type, source_id, content_hash, event_type, title, description,
        raw_data, normalized_data, source_url, transaction_signature, slot,
        program_id, block_time, verification_status, relevance_score, ai_analysis
    )
    VALUES (
        p_source_type, p_source_id, p_content_hash, p_event_type, p_title, p_description,
        p_raw_data, p_normalized_data, p_source_url, p_transaction_signature, p_slot,
        p_program_id, p_block_time, p_verification_status, p_relevance_score, p_ai_analysis
    )
    RETURNING id INTO v_event_id;

    INSERT INTO public.summaries (
        event_id, best_friend, hard_data, eli5, headline, structured_output, model_name
    )
    VALUES (
        v_event_id,
        p_summary->>'best_friend',
        p_summary->>'hard_data',
        p_summary->>'eli5',
        p_summary->>'headline',
        p_summary->'structured_output',
        p_summary->>'model_name'
    );

    RETURN v_event_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.try_acquire_ingestion_lock(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_ingestion_lock(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.insert_event_and_summary(
    TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, BIGINT,
    TEXT, TIMESTAMP WITH TIME ZONE, TEXT, NUMERIC, JSONB, JSONB
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.try_acquire_ingestion_lock(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_ingestion_lock(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.insert_event_and_summary(
    TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB, TEXT, TEXT, BIGINT,
    TEXT, TIMESTAMP WITH TIME ZONE, TEXT, NUMERIC, JSONB, JSONB
) TO service_role;

-- End 20261214000000_atomic_persistence.sql

-- Begin 20261215000000_atomic_correlations_and_schema_verification.sql
CREATE OR REPLACE FUNCTION public.persist_correlation(
    p_correlation_key TEXT,
    p_headline TEXT,
    p_summary TEXT,
    p_relationship TEXT,
    p_relevant_entities TEXT[],
    p_source_types TEXT[],
    p_evidence JSONB,
    p_model_name TEXT,
    p_event_ids UUID[],
    p_canonical_event_id UUID,
    p_duplicate_event_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_correlation_id UUID;
    v_duplicates_collapsed INTEGER;
BEGIN
    IF p_canonical_event_id IS NULL
        OR NOT COALESCE(p_event_ids, '{}'::UUID[]) @> ARRAY[p_canonical_event_id] THEN
        RAISE EXCEPTION 'Canonical event must be a correlation member.';
    END IF;
    IF NOT COALESCE(p_event_ids, '{}'::UUID[])
        @> COALESCE(p_duplicate_event_ids, '{}'::UUID[]) THEN
        RAISE EXCEPTION 'Collapsed events must be correlation members.';
    END IF;

    INSERT INTO public.event_correlations (
        correlation_key, headline, summary, relationship, relevant_entities,
        source_types, evidence, model_name, updated_at
    )
    VALUES (
        p_correlation_key, p_headline, p_summary, p_relationship, p_relevant_entities,
        p_source_types, p_evidence, p_model_name, NOW()
    )
    ON CONFLICT (correlation_key) DO UPDATE SET
        headline = EXCLUDED.headline,
        summary = EXCLUDED.summary,
        relationship = EXCLUDED.relationship,
        relevant_entities = EXCLUDED.relevant_entities,
        source_types = EXCLUDED.source_types,
        evidence = EXCLUDED.evidence,
        model_name = EXCLUDED.model_name,
        updated_at = NOW()
    RETURNING id INTO v_correlation_id;

    INSERT INTO public.event_correlation_members (correlation_id, event_id)
    SELECT v_correlation_id, member.event_id
    FROM unnest(COALESCE(p_event_ids, '{}'::UUID[])) AS member(event_id)
    ON CONFLICT (correlation_id, event_id) DO NOTHING;

    UPDATE public.events
    SET duplicate_of = p_canonical_event_id
    WHERE id = ANY(COALESCE(p_duplicate_event_ids, '{}'::UUID[]))
      AND id <> p_canonical_event_id
      AND duplicate_of IS NULL;
    GET DIAGNOSTICS v_duplicates_collapsed = ROW_COUNT;

    RETURN jsonb_build_object(
        'correlation_id', v_correlation_id,
        'duplicates_collapsed', v_duplicates_collapsed
    );
END;
$$;

REVOKE ALL ON FUNCTION public.persist_correlation(
    TEXT, TEXT, TEXT, TEXT, TEXT[], TEXT[], JSONB, TEXT, UUID[], UUID, UUID[]
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.persist_correlation(
    TEXT, TEXT, TEXT, TEXT, TEXT[], TEXT[], JSONB, TEXT, UUID[], UUID, UUID[]
) TO service_role;

CREATE OR REPLACE FUNCTION public.verify_solpulse_schema()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
    v_missing TEXT[] := '{}';
    v_required RECORD;
    v_object OID;
    v_argument_names TEXT[];
BEGIN
    FOR v_required IN
        SELECT * FROM (VALUES
            ('sources'), ('events'), ('summaries'), ('ingestion_runs'),
            ('event_correlations'), ('event_correlation_members'), ('ingestion_locks')
        ) AS required(table_name)
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class table_class
            JOIN pg_catalog.pg_namespace table_schema ON table_schema.oid = table_class.relnamespace
            WHERE table_schema.nspname = 'public'
              AND table_class.relname = v_required.table_name
              AND table_class.relkind IN ('r', 'p')
        ) THEN
            v_missing := array_append(v_missing, format('table public.%I', v_required.table_name));
        END IF;
    END LOOP;

    FOR v_required IN
        SELECT * FROM (VALUES
            ('sources', 'id'), ('sources', 'name'), ('sources', 'source_type'),
            ('sources', 'source_url'), ('sources', 'enabled'), ('sources', 'last_fetched_at'),
            ('sources', 'status'), ('sources', 'created_at'),
            ('events', 'id'), ('events', 'source_type'), ('events', 'source_id'),
            ('events', 'content_hash'), ('events', 'event_type'), ('events', 'title'),
            ('events', 'description'), ('events', 'raw_data'), ('events', 'normalized_data'),
            ('events', 'source_url'), ('events', 'transaction_signature'), ('events', 'slot'),
            ('events', 'program_id'), ('events', 'block_time'), ('events', 'verification_status'),
            ('events', 'created_at'), ('events', 'relevance_score'), ('events', 'ai_analysis'),
            ('events', 'duplicate_of'),
            ('summaries', 'id'), ('summaries', 'event_id'), ('summaries', 'best_friend'),
            ('summaries', 'hard_data'), ('summaries', 'eli5'), ('summaries', 'headline'),
            ('summaries', 'structured_output'), ('summaries', 'model_name'), ('summaries', 'created_at'),
            ('ingestion_runs', 'id'), ('ingestion_runs', 'status'), ('ingestion_runs', 'started_at'),
            ('ingestion_runs', 'completed_at'), ('ingestion_runs', 'events_processed'),
            ('ingestion_runs', 'articles_processed'), ('ingestion_runs', 'x_posts_processed'),
            ('ingestion_runs', 'irrelevant_filtered'), ('ingestion_runs', 'duplicates_skipped'),
            ('ingestion_runs', 'duplicates_collapsed'), ('ingestion_runs', 'correlations_created'),
            ('ingestion_runs', 'duration_ms'), ('ingestion_runs', 'provider_errors'),
            ('ingestion_runs', 'collection_counts'), ('ingestion_runs', 'processing_counts'),
            ('ingestion_runs', 'errors'),
            ('event_correlations', 'id'), ('event_correlations', 'correlation_key'),
            ('event_correlations', 'headline'), ('event_correlations', 'summary'),
            ('event_correlations', 'relationship'), ('event_correlations', 'relevant_entities'),
            ('event_correlations', 'source_types'), ('event_correlations', 'evidence'),
            ('event_correlations', 'model_name'), ('event_correlations', 'created_at'),
            ('event_correlations', 'updated_at'),
            ('event_correlation_members', 'correlation_id'), ('event_correlation_members', 'event_id'),
            ('ingestion_locks', 'lock_key'), ('ingestion_locks', 'run_id'),
            ('ingestion_locks', 'acquired_at'), ('ingestion_locks', 'expires_at')
        ) AS required(table_name, column_name)
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM information_schema.columns
            WHERE table_schema = 'public'
              AND table_name = v_required.table_name
              AND column_name = v_required.column_name
        ) THEN
            v_missing := array_append(
                v_missing,
                format('column public.%I.%I', v_required.table_name, v_required.column_name)
            );
        END IF;
    END LOOP;

    FOR v_required IN
        SELECT * FROM (VALUES
            ('idx_sources_enabled', FALSE),
            ('idx_events_source_type', FALSE), ('idx_events_event_type', FALSE),
            ('idx_events_created_at', FALSE), ('idx_summaries_event_id', FALSE),
            ('idx_events_signature', FALSE), ('idx_events_source_identity', TRUE),
            ('idx_events_content_hash', TRUE), ('idx_events_duplicate_of', FALSE),
            ('idx_event_correlations_updated_at', FALSE),
            ('idx_event_correlation_members_event_id', FALSE),
            ('idx_summaries_event_id_unique', TRUE), ('idx_events_source_url', FALSE),
            ('idx_events_block_time', FALSE), ('idx_ingestion_locks_expires_at', FALSE)
        ) AS required(index_name, is_unique)
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_class index_class
            JOIN pg_catalog.pg_namespace index_schema ON index_schema.oid = index_class.relnamespace
            JOIN pg_catalog.pg_index index_info ON index_info.indexrelid = index_class.oid
            WHERE index_schema.nspname = 'public'
              AND index_class.relname = v_required.index_name
              AND index_info.indisvalid
              AND index_info.indisunique = v_required.is_unique
        ) THEN
            v_missing := array_append(
                v_missing,
                format('index public.%I (unique=%s)', v_required.index_name, v_required.is_unique)
            );
        END IF;
    END LOOP;

    FOR v_required IN
        SELECT * FROM (VALUES
            ('sources', 'sources_pkey'),
            ('sources', 'sources_source_url_key'),
            ('events', 'events_pkey'),
            ('summaries', 'summaries_pkey'),
            ('summaries', 'summaries_event_id_fkey'),
            ('ingestion_runs', 'ingestion_runs_pkey'),
            ('events', 'events_transaction_signature_key'),
            ('events', 'events_duplicate_of_fkey'),
            ('event_correlations', 'event_correlations_pkey'),
            ('event_correlations', 'event_correlations_correlation_key_key'),
            ('event_correlations', 'event_correlations_relationship_check'),
            ('event_correlation_members', 'event_correlation_members_pkey'),
            ('event_correlation_members', 'event_correlation_members_correlation_id_fkey'),
            ('event_correlation_members', 'event_correlation_members_event_id_fkey'),
            ('ingestion_locks', 'ingestion_locks_pkey')
        ) AS required(table_name, constraint_name)
    LOOP
        IF NOT EXISTS (
            SELECT 1
            FROM pg_catalog.pg_constraint constraint_info
            JOIN pg_catalog.pg_class table_class ON table_class.oid = constraint_info.conrelid
            JOIN pg_catalog.pg_namespace table_schema ON table_schema.oid = table_class.relnamespace
            WHERE table_schema.nspname = 'public'
              AND table_class.relname = v_required.table_name
              AND constraint_info.conname = v_required.constraint_name
              AND constraint_info.convalidated
        ) THEN
            v_missing := array_append(
                v_missing,
                format('constraint public.%I.%I', v_required.table_name, v_required.constraint_name)
            );
        END IF;
    END LOOP;

    FOR v_required IN
        SELECT * FROM (VALUES
            ('public.try_acquire_ingestion_lock(text)', ARRAY['p_lock_key']::TEXT[]),
            ('public.release_ingestion_lock(text)', ARRAY['p_lock_key']::TEXT[]),
            (
                'public.insert_event_and_summary(text,text,text,text,text,text,jsonb,jsonb,text,text,bigint,text,timestamp with time zone,text,numeric,jsonb,jsonb)',
                ARRAY[
                    'p_source_type', 'p_source_id', 'p_content_hash', 'p_event_type',
                    'p_title', 'p_description', 'p_raw_data', 'p_normalized_data',
                    'p_source_url', 'p_transaction_signature', 'p_slot', 'p_program_id',
                    'p_block_time', 'p_verification_status', 'p_relevance_score',
                    'p_ai_analysis', 'p_summary'
                ]::TEXT[]
            ),
            (
                'public.persist_correlation(text,text,text,text,text[],text[],jsonb,text,uuid[],uuid,uuid[])',
                ARRAY[
                    'p_correlation_key', 'p_headline', 'p_summary', 'p_relationship',
                    'p_relevant_entities', 'p_source_types', 'p_evidence', 'p_model_name',
                    'p_event_ids', 'p_canonical_event_id', 'p_duplicate_event_ids'
                ]::TEXT[]
            ),
            ('public.verify_solpulse_schema()', ARRAY[]::TEXT[])
        ) AS required(function_signature, argument_names)
    LOOP
        v_object := pg_catalog.to_regprocedure(v_required.function_signature);
        IF v_object IS NULL THEN
            v_missing := array_append(v_missing, format('function %s', v_required.function_signature));
        ELSE
            SELECT function_info.proargnames
            INTO v_argument_names
            FROM pg_catalog.pg_proc function_info
            WHERE function_info.oid = v_object;
            IF COALESCE(v_argument_names, ARRAY[]::TEXT[]) <> v_required.argument_names THEN
                v_missing := array_append(
                    v_missing,
                        format(
                            'argument names for function %s (expected %s)',
                            v_required.function_signature,
                            COALESCE(array_to_string(v_required.argument_names, ', '), '')
                        )
                );
            END IF;
            IF NOT pg_catalog.has_function_privilege('service_role', v_object, 'EXECUTE') THEN
                v_missing := array_append(
                    v_missing,
                    format('EXECUTE permission on %s for service_role', v_required.function_signature)
                );
            END IF;
            IF pg_catalog.has_function_privilege('anon', v_object, 'EXECUTE')
                OR pg_catalog.has_function_privilege('authenticated', v_object, 'EXECUTE') THEN
                v_missing := array_append(
                    v_missing,
                    format('restricted EXECUTE permission on %s (anon/authenticated can execute)', v_required.function_signature)
                );
            END IF;
        END IF;
    END LOOP;

    RETURN jsonb_build_object('ok', cardinality(v_missing) = 0, 'missing', to_jsonb(v_missing));
END;
$$;

REVOKE ALL ON FUNCTION public.verify_solpulse_schema() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_solpulse_schema() TO service_role;

NOTIFY pgrst, 'reload schema';

-- End 20261215000000_atomic_correlations_and_schema_verification.sql

COMMIT;
