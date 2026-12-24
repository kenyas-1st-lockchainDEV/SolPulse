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
