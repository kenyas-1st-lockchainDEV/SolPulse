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
