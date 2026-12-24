-- Grant SELECT permissions to service_role for the events and summaries tables
GRANT SELECT ON public.events TO service_role;
GRANT SELECT ON public.summaries TO service_role;

-- Also grant usage on the schema if needed
GRANT USAGE ON SCHEMA public TO service_role;