ALTER TABLE public.events
    ADD COLUMN IF NOT EXISTS source_id TEXT,
    ADD COLUMN IF NOT EXISTS content_hash TEXT,
    ADD COLUMN IF NOT EXISTS relevance_score NUMERIC(4, 3),
    ADD COLUMN IF NOT EXISTS ai_analysis JSONB,
    ADD COLUMN IF NOT EXISTS duplicate_of UUID REFERENCES public.events(id) ON DELETE SET NULL;

ALTER TABLE public.ingestion_runs
    ADD COLUMN IF NOT EXISTS x_posts_processed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.ingestion_runs
    ADD COLUMN IF NOT EXISTS duplicates_collapsed INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX IF NOT EXISTS idx_events_source_identity
    ON public.events (source_type, source_id)
    WHERE source_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_events_content_hash
    ON public.events (content_hash)
    WHERE content_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_events_duplicate_of
    ON public.events (duplicate_of)
    WHERE duplicate_of IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.event_correlations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    correlation_key TEXT NOT NULL UNIQUE,
    headline TEXT NOT NULL,
    summary TEXT NOT NULL,
    relationship TEXT NOT NULL
        CHECK (relationship IN ('corroborates', 'contextualizes', 'contradicts', 'related')),
    relevant_entities TEXT[] NOT NULL DEFAULT '{}',
    source_types TEXT[] NOT NULL DEFAULT '{}',
    evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
    model_name TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.event_correlation_members (
    correlation_id UUID NOT NULL
        REFERENCES public.event_correlations(id) ON DELETE CASCADE,
    event_id UUID NOT NULL
        REFERENCES public.events(id) ON DELETE CASCADE,
    PRIMARY KEY (correlation_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_event_correlations_updated_at
    ON public.event_correlations (updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_event_correlation_members_event_id
    ON public.event_correlation_members (event_id);

ALTER TABLE public.event_correlations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.event_correlation_members ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.event_correlations, public.event_correlation_members
    FROM anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.events TO service_role;
GRANT SELECT, INSERT ON TABLE public.summaries TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.ingestion_runs TO service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.event_correlations TO service_role;
GRANT SELECT, INSERT ON TABLE public.event_correlation_members TO service_role;
