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
