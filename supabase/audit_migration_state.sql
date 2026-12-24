-- Read-only catalog audit for migrations 20261210000000 through 20261215000000.
-- Run against the intended remote database in the SQL Editor. All statements
-- are SELECT/WITH queries; this script does not change schema, data, or history.
-- Each result set includes a result_section label for easy identification.
--
-- Object names and existence are not sufficient to prove a migration complete.
-- Review definitions, types, defaults, constraints, RLS state, privileges, and
-- function bodies below against the corresponding local migration file.
-- Catalog agreement is schema evidence only; it does not prove that a
-- migration was historically applied or recorded.

-- 1. Migration ledger. Check the schema and table through catalogs so this
--    audit continues when either is absent. If the table exists, query its
--    records through query_to_xml; the fixed nested query is SELECT-only.
WITH migration_history AS (
    SELECT
        pg_catalog.to_regnamespace('supabase_migrations') AS history_schema,
        pg_catalog.to_regclass('supabase_migrations.schema_migrations') AS history_table
),
history_columns AS (
    SELECT
        COALESCE(pg_catalog.bool_or(a.attname = 'version'), false) AS has_version,
        COALESCE(pg_catalog.bool_or(a.attname = 'name'), false) AS has_name
    FROM migration_history AS history
    LEFT JOIN pg_catalog.pg_attribute AS a
        ON a.attrelid = history.history_table::oid
       AND a.attnum > 0
       AND NOT a.attisdropped
)
SELECT
    '01_migration_history' AS result_section,
    CASE
        WHEN history.history_schema IS NULL THEN 'ABSENT'
        ELSE 'PRESENT'
    END AS migration_schema_status,
    CASE
        WHEN history.history_table IS NULL THEN 'ABSENT'
        ELSE 'PRESENT'
    END AS migration_history_table_status,
    CASE
        WHEN history.history_table IS NULL THEN 'NOT_AVAILABLE_TABLE_ABSENT'
        WHEN NOT history_cols.has_version THEN 'TABLE_PRESENT_BUT_VERSION_COLUMN_ABSENT'
        ELSE 'RECORDS_RETURNED_AS_XML'
    END AS migration_records_status,
    CASE
        WHEN history.history_table IS NULL OR NOT history_cols.has_version THEN NULL
        WHEN history_cols.has_name THEN pg_catalog.query_to_xml(
            'SELECT version::text, name::text FROM supabase_migrations.schema_migrations ORDER BY version',
            true,
            false,
            ''
        )
        ELSE pg_catalog.query_to_xml(
            'SELECT version::text FROM supabase_migrations.schema_migrations ORDER BY version',
            true,
            false,
            ''
        )
    END AS migration_records_xml
FROM migration_history AS history
CROSS JOIN history_columns AS history_cols;

-- 2. The six migrations create only uuid-ossp; return an explicit absent row.
WITH expected(migration, extension_name) AS (
    VALUES ('20261210000000', 'uuid-ossp')
)
SELECT
    '02_extensions' AS result_section,
    expected.migration,
    expected.extension_name,
    CASE WHEN e.oid IS NULL THEN 'ABSENT' ELSE 'PRESENT' END AS status,
    e.extversion,
    n.nspname AS extension_schema,
    pg_catalog.pg_get_userbyid(e.extowner) AS extension_owner
FROM expected
LEFT JOIN pg_catalog.pg_extension AS e ON e.extname = expected.extension_name
LEFT JOIN pg_catalog.pg_namespace AS n ON n.oid = e.extnamespace;

-- 3. Tables introduced by the migrations.
WITH expected(migration, table_name) AS (
    VALUES
        ('20261210000000', 'sources'),
        ('20261210000000', 'events'),
        ('20261210000000', 'summaries'),
        ('20261210000000', 'ingestion_runs'),
        ('20261212000000', 'event_correlations'),
        ('20261212000000', 'event_correlation_members'),
        ('20261214000000', 'ingestion_locks')
)
SELECT
    '03_tables' AS result_section,
    expected.migration,
    expected.table_name,
    CASE
        WHEN c.oid IS NULL THEN 'ABSENT'
        WHEN c.relkind = 'r' AND c.relpersistence = 'p' THEN 'PRESENT'
        ELSE 'WRONG_RELATION_TYPE_OR_PERSISTENCE'
    END AS status,
    c.relkind,
    c.relpersistence,
    pg_catalog.pg_get_userbyid(c.relowner) AS owner
FROM expected
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS c
    ON c.relnamespace = n.oid
   AND c.relname = expected.table_name
ORDER BY expected.migration, expected.table_name;

-- 4. Every column declared by these migrations. The actual type, nullability,
--    and default are shown so they can be checked against the migration SQL.
WITH expected(migration, table_name, column_name, expected_type) AS (
    VALUES
        ('20261210000000', 'sources', 'id', 'uuid'),
        ('20261210000000', 'sources', 'name', 'text'),
        ('20261210000000', 'sources', 'source_type', 'text'),
        ('20261210000000', 'sources', 'source_url', 'text'),
        ('20261210000000', 'sources', 'enabled', 'boolean'),
        ('20261210000000', 'sources', 'last_fetched_at', 'timestamp with time zone'),
        ('20261210000000', 'sources', 'status', 'text'),
        ('20261210000000', 'sources', 'created_at', 'timestamp with time zone'),
        ('20261210000000', 'events', 'id', 'uuid'),
        ('20261210000000', 'events', 'source_type', 'text'),
        ('20261210000000', 'events', 'event_type', 'text'),
        ('20261210000000', 'events', 'title', 'text'),
        ('20261210000000', 'events', 'description', 'text'),
        ('20261210000000', 'events', 'raw_data', 'jsonb'),
        ('20261210000000', 'events', 'normalized_data', 'jsonb'),
        ('20261210000000', 'events', 'source_url', 'text'),
        ('20261210000000', 'events', 'transaction_signature', 'text'),
        ('20261210000000', 'events', 'slot', 'bigint'),
        ('20261210000000', 'events', 'program_id', 'text'),
        ('20261210000000', 'events', 'block_time', 'timestamp with time zone'),
        ('20261210000000', 'events', 'verification_status', 'text'),
        ('20261210000000', 'events', 'created_at', 'timestamp with time zone'),
        ('20261210000000', 'summaries', 'id', 'uuid'),
        ('20261210000000', 'summaries', 'event_id', 'uuid'),
        ('20261210000000', 'summaries', 'best_friend', 'text'),
        ('20261210000000', 'summaries', 'hard_data', 'text'),
        ('20261210000000', 'summaries', 'eli5', 'text'),
        ('20261210000000', 'summaries', 'headline', 'text'),
        ('20261210000000', 'summaries', 'structured_output', 'jsonb'),
        ('20261210000000', 'summaries', 'model_name', 'text'),
        ('20261210000000', 'summaries', 'created_at', 'timestamp with time zone'),
        ('20261210000000', 'ingestion_runs', 'id', 'uuid'),
        ('20261210000000', 'ingestion_runs', 'started_at', 'timestamp with time zone'),
        ('20261210000000', 'ingestion_runs', 'completed_at', 'timestamp with time zone'),
        ('20261210000000', 'ingestion_runs', 'status', 'text'),
        ('20261210000000', 'ingestion_runs', 'events_processed', 'integer'),
        ('20261210000000', 'ingestion_runs', 'articles_processed', 'integer'),
        ('20261210000000', 'ingestion_runs', 'errors', 'jsonb'),
        ('20261212000000', 'events', 'source_id', 'text'),
        ('20261212000000', 'events', 'content_hash', 'text'),
        ('20261212000000', 'events', 'relevance_score', 'numeric(4,3)'),
        ('20261212000000', 'events', 'ai_analysis', 'jsonb'),
        ('20261212000000', 'events', 'duplicate_of', 'uuid'),
        ('20261212000000', 'ingestion_runs', 'x_posts_processed', 'integer'),
        ('20261212000000', 'ingestion_runs', 'duplicates_collapsed', 'integer'),
        ('20261212000000', 'event_correlations', 'id', 'uuid'),
        ('20261212000000', 'event_correlations', 'correlation_key', 'text'),
        ('20261212000000', 'event_correlations', 'headline', 'text'),
        ('20261212000000', 'event_correlations', 'summary', 'text'),
        ('20261212000000', 'event_correlations', 'relationship', 'text'),
        ('20261212000000', 'event_correlations', 'relevant_entities', 'text[]'),
        ('20261212000000', 'event_correlations', 'source_types', 'text[]'),
        ('20261212000000', 'event_correlations', 'evidence', 'jsonb'),
        ('20261212000000', 'event_correlations', 'model_name', 'text'),
        ('20261212000000', 'event_correlations', 'created_at', 'timestamp with time zone'),
        ('20261212000000', 'event_correlations', 'updated_at', 'timestamp with time zone'),
        ('20261212000000', 'event_correlation_members', 'correlation_id', 'uuid'),
        ('20261212000000', 'event_correlation_members', 'event_id', 'uuid'),
        ('20261213000000', 'ingestion_runs', 'duplicates_skipped', 'integer'),
        ('20261213000000', 'ingestion_runs', 'irrelevant_filtered', 'integer'),
        ('20261213000000', 'ingestion_runs', 'correlations_created', 'integer'),
        ('20261213000000', 'ingestion_runs', 'duration_ms', 'integer'),
        ('20261213000000', 'ingestion_runs', 'provider_errors', 'jsonb'),
        ('20261213000000', 'ingestion_runs', 'collection_counts', 'jsonb'),
        ('20261213000000', 'ingestion_runs', 'processing_counts', 'jsonb'),
        ('20261214000000', 'ingestion_locks', 'lock_key', 'text'),
        ('20261214000000', 'ingestion_locks', 'run_id', 'uuid'),
        ('20261214000000', 'ingestion_locks', 'acquired_at', 'timestamp with time zone'),
        ('20261214000000', 'ingestion_locks', 'expires_at', 'timestamp with time zone')
)
SELECT
    '04_column_types' AS result_section,
    expected.migration,
    expected.table_name,
    expected.column_name,
    expected.expected_type,
    CASE
        WHEN a.attname IS NULL THEN 'ABSENT'
        WHEN pg_catalog.format_type(a.atttypid, a.atttypmod) = expected.expected_type
            THEN 'PRESENT_TYPE_MATCH'
        ELSE 'TYPE_MISMATCH'
    END AS status,
    pg_catalog.format_type(a.atttypid, a.atttypmod) AS actual_type,
    a.attnotnull AS actual_not_null,
    pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS actual_default
FROM expected
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS c
    ON c.relnamespace = n.oid
   AND c.relname = expected.table_name
LEFT JOIN pg_catalog.pg_attribute AS a
    ON a.attrelid = c.oid
   AND a.attname = expected.column_name
   AND a.attnum > 0
   AND NOT a.attisdropped
LEFT JOIN pg_catalog.pg_attrdef AS d
    ON d.adrelid = a.attrelid
   AND d.adnum = a.attnum
ORDER BY expected.migration, expected.table_name, expected.column_name;

-- 4a. Exact column nullability and defaults. Together with the type check
--     above, this covers each column definition introduced by the migrations.
--     Default-expression text differences are reported for review, not as
--     definitive mismatches, because catalog output may normalize expressions.
WITH expected(migration, table_name, column_name, expected_not_null, expected_default) AS (
    VALUES
        ('20261210000000', 'sources', 'id', true, 'uuid_generate_v4()'),
        ('20261210000000', 'sources', 'name', true, NULL),
        ('20261210000000', 'sources', 'source_type', true, NULL),
        ('20261210000000', 'sources', 'source_url', false, NULL),
        ('20261210000000', 'sources', 'enabled', false, 'true'),
        ('20261210000000', 'sources', 'last_fetched_at', false, NULL),
        ('20261210000000', 'sources', 'status', false, '''active''::text'),
        ('20261210000000', 'sources', 'created_at', false, 'now()'),
        ('20261210000000', 'events', 'id', true, 'uuid_generate_v4()'),
        ('20261210000000', 'events', 'source_type', true, NULL),
        ('20261210000000', 'events', 'event_type', true, NULL),
        ('20261210000000', 'events', 'title', false, NULL),
        ('20261210000000', 'events', 'description', false, NULL),
        ('20261210000000', 'events', 'raw_data', true, NULL),
        ('20261210000000', 'events', 'normalized_data', true, NULL),
        ('20261210000000', 'events', 'source_url', false, NULL),
        ('20261210000000', 'events', 'transaction_signature', false, NULL),
        ('20261210000000', 'events', 'slot', false, NULL),
        ('20261210000000', 'events', 'program_id', false, NULL),
        ('20261210000000', 'events', 'block_time', false, NULL),
        ('20261210000000', 'events', 'verification_status', false, '''verified''::text'),
        ('20261210000000', 'events', 'created_at', false, 'now()'),
        ('20261210000000', 'summaries', 'id', true, 'uuid_generate_v4()'),
        ('20261210000000', 'summaries', 'event_id', true, NULL),
        ('20261210000000', 'summaries', 'best_friend', true, NULL),
        ('20261210000000', 'summaries', 'hard_data', true, NULL),
        ('20261210000000', 'summaries', 'eli5', true, NULL),
        ('20261210000000', 'summaries', 'headline', true, NULL),
        ('20261210000000', 'summaries', 'structured_output', true, NULL),
        ('20261210000000', 'summaries', 'model_name', true, NULL),
        ('20261210000000', 'summaries', 'created_at', false, 'now()'),
        ('20261210000000', 'ingestion_runs', 'id', true, 'uuid_generate_v4()'),
        ('20261210000000', 'ingestion_runs', 'started_at', false, 'now()'),
        ('20261210000000', 'ingestion_runs', 'completed_at', false, NULL),
        ('20261210000000', 'ingestion_runs', 'status', true, NULL),
        ('20261210000000', 'ingestion_runs', 'events_processed', false, '0'),
        ('20261210000000', 'ingestion_runs', 'articles_processed', false, '0'),
        ('20261210000000', 'ingestion_runs', 'errors', false, '''[]''::jsonb'),
        ('20261212000000', 'events', 'source_id', false, NULL),
        ('20261212000000', 'events', 'content_hash', false, NULL),
        ('20261212000000', 'events', 'relevance_score', false, NULL),
        ('20261212000000', 'events', 'ai_analysis', false, NULL),
        ('20261212000000', 'events', 'duplicate_of', false, NULL),
        ('20261212000000', 'ingestion_runs', 'x_posts_processed', true, '0'),
        ('20261212000000', 'ingestion_runs', 'duplicates_collapsed', true, '0'),
        ('20261212000000', 'event_correlations', 'id', true, 'uuid_generate_v4()'),
        ('20261212000000', 'event_correlations', 'correlation_key', true, NULL),
        ('20261212000000', 'event_correlations', 'headline', true, NULL),
        ('20261212000000', 'event_correlations', 'summary', true, NULL),
        ('20261212000000', 'event_correlations', 'relationship', true, NULL),
        ('20261212000000', 'event_correlations', 'relevant_entities', true, '''{}''::text[]'),
        ('20261212000000', 'event_correlations', 'source_types', true, '''{}''::text[]'),
        ('20261212000000', 'event_correlations', 'evidence', true, '''[]''::jsonb'),
        ('20261212000000', 'event_correlations', 'model_name', true, NULL),
        ('20261212000000', 'event_correlations', 'created_at', true, 'now()'),
        ('20261212000000', 'event_correlations', 'updated_at', true, 'now()'),
        ('20261212000000', 'event_correlation_members', 'correlation_id', true, NULL),
        ('20261212000000', 'event_correlation_members', 'event_id', true, NULL),
        ('20261213000000', 'ingestion_runs', 'duplicates_skipped', true, '0'),
        ('20261213000000', 'ingestion_runs', 'irrelevant_filtered', true, '0'),
        ('20261213000000', 'ingestion_runs', 'correlations_created', true, '0'),
        ('20261213000000', 'ingestion_runs', 'duration_ms', true, '0'),
        ('20261213000000', 'ingestion_runs', 'provider_errors', true, '''[]''::jsonb'),
        ('20261213000000', 'ingestion_runs', 'collection_counts', true, '''{}''::jsonb'),
        ('20261213000000', 'ingestion_runs', 'processing_counts', true, '''{}''::jsonb'),
        ('20261214000000', 'ingestion_locks', 'lock_key', true, NULL),
        ('20261214000000', 'ingestion_locks', 'run_id', false, NULL),
        ('20261214000000', 'ingestion_locks', 'acquired_at', true, 'now()'),
        ('20261214000000', 'ingestion_locks', 'expires_at', true, '(now() + ''00:30:00''::interval)')
)
SELECT
    '04a_column_definitions' AS result_section,
    expected.migration,
    expected.table_name,
    expected.column_name,
    CASE
        WHEN a.attname IS NULL THEN 'ABSENT'
        WHEN a.attnotnull IS DISTINCT FROM expected.expected_not_null THEN 'NULLABILITY_MISMATCH'
        WHEN a.attidentity <> '' OR a.attgenerated <> '' THEN 'IDENTITY_OR_GENERATED_MISMATCH'
        WHEN (expected.expected_default IS NULL)
          <> (pg_catalog.pg_get_expr(d.adbin, d.adrelid) IS NULL) THEN 'DEFAULT_MISMATCH'
        WHEN pg_catalog.pg_get_expr(d.adbin, d.adrelid) IS NOT DISTINCT FROM expected.expected_default
            THEN 'DEFINITION_MATCH'
        ELSE 'DEFAULT_EXPRESSION_REVIEW'
    END AS status,
    expected.expected_not_null,
    a.attnotnull AS actual_not_null,
    expected.expected_default,
    pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS actual_default
FROM expected
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS c
    ON c.relnamespace = n.oid
   AND c.relname = expected.table_name
LEFT JOIN pg_catalog.pg_attribute AS a
    ON a.attrelid = c.oid
   AND a.attname = expected.column_name
   AND a.attnum > 0
   AND NOT a.attisdropped
LEFT JOIN pg_catalog.pg_attrdef AS d
    ON d.adrelid = a.attrelid
   AND d.adnum = a.attnum
ORDER BY expected.migration, expected.table_name, expected.column_name;

-- 4b. Inventory every live column on the application tables, including any
--     columns not declared by the six migrations.
SELECT
    '04b_actual_column_inventory' AS result_section,
    table_class.relname AS table_name,
    attribute.attnum AS column_position,
    attribute.attname AS column_name,
    pg_catalog.format_type(attribute.atttypid, attribute.atttypmod) AS actual_type,
    NOT attribute.attnotnull AS nullable,
    pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid) AS actual_default,
    CASE attribute.attidentity
        WHEN 'a' THEN 'ALWAYS'
        WHEN 'd' THEN 'BY_DEFAULT'
        ELSE 'NONE'
    END AS identity_kind,
    CASE attribute.attgenerated
        WHEN 's' THEN 'STORED'
        WHEN 'v' THEN 'VIRTUAL'
        ELSE 'NONE'
    END AS generated_kind
FROM pg_catalog.pg_namespace AS table_schema
JOIN pg_catalog.pg_class AS table_class
    ON table_class.relnamespace = table_schema.oid
JOIN pg_catalog.pg_attribute AS attribute
    ON attribute.attrelid = table_class.oid
LEFT JOIN pg_catalog.pg_attrdef AS default_value
    ON default_value.adrelid = attribute.attrelid
   AND default_value.adnum = attribute.attnum
WHERE table_schema.nspname = 'public'
  AND table_class.relname IN (
      'sources', 'events', 'summaries', 'ingestion_runs',
      'event_correlations', 'event_correlation_members', 'ingestion_locks'
  )
  AND attribute.attnum > 0
  AND NOT attribute.attisdropped
ORDER BY table_class.relname, attribute.attnum;

-- 5. Migration-declared indexes. Text differences in key/predicate rendering
--    are flagged for review, not declared mismatches.
WITH expected(migration, index_name, table_name, expected_unique, expected_keys, expected_predicate) AS (
    VALUES
        ('20261210000000', 'idx_events_source_type', 'events', false, ARRAY['source_type']::text[], NULL),
        ('20261210000000', 'idx_events_event_type', 'events', false, ARRAY['event_type']::text[], NULL),
        ('20261210000000', 'idx_events_created_at', 'events', false, ARRAY['created_at']::text[], NULL),
        ('20261210000000', 'idx_summaries_event_id', 'summaries', false, ARRAY['event_id']::text[], NULL),
        ('20261210000000', 'idx_sources_enabled', 'sources', false, ARRAY['enabled']::text[], NULL),
        ('20261210000000', 'idx_events_signature', 'events', false, ARRAY['transaction_signature']::text[], '(transaction_signature IS NOT NULL)'),
        ('20261212000000', 'idx_events_source_identity', 'events', true, ARRAY['source_type', 'source_id']::text[], '(source_id IS NOT NULL)'),
        ('20261212000000', 'idx_events_content_hash', 'events', true, ARRAY['content_hash']::text[], '(content_hash IS NOT NULL)'),
        ('20261212000000', 'idx_events_duplicate_of', 'events', false, ARRAY['duplicate_of']::text[], '(duplicate_of IS NOT NULL)'),
        ('20261212000000', 'idx_event_correlations_updated_at', 'event_correlations', false, ARRAY['updated_at DESC']::text[], NULL),
        ('20261212000000', 'idx_event_correlation_members_event_id', 'event_correlation_members', false, ARRAY['event_id']::text[], NULL),
        ('20261213000000', 'idx_summaries_event_id_unique', 'summaries', true, ARRAY['event_id']::text[], NULL),
        ('20261213000000', 'idx_events_source_url', 'events', false, ARRAY['source_url']::text[], '(source_url IS NOT NULL)'),
        ('20261213000000', 'idx_events_block_time', 'events', false, ARRAY['block_time DESC']::text[], NULL),
        ('20261214000000', 'idx_ingestion_locks_expires_at', 'ingestion_locks', false, ARRAY['expires_at']::text[], NULL)
)
SELECT
    '05_expected_indexes' AS result_section,
    expected.migration,
    expected.index_name,
    expected.table_name AS expected_table,
    CASE
        WHEN i.indexrelid IS NULL THEN 'ABSENT'
        WHEN t.relname <> expected.table_name THEN 'WRONG_TABLE'
        WHEN i.indisunique <> expected.expected_unique THEN 'WRONG_UNIQUENESS'
        WHEN i.indnatts <> i.indnkeyatts THEN 'UNEXPECTED_INCLUDED_COLUMNS'
        WHEN actual_keys.keys IS DISTINCT FROM expected.expected_keys THEN 'KEYS_OR_ORDER_REVIEW'
        WHEN pg_catalog.pg_get_expr(i.indpred, i.indrelid) IS DISTINCT FROM expected.expected_predicate THEN 'PREDICATE_REVIEW'
        WHEN access_method.amname <> 'btree' THEN 'WRONG_ACCESS_METHOD'
        WHEN i.indisvalid AND i.indisready THEN 'PRESENT_REVIEW_DEFINITION'
        ELSE 'INVALID_OR_NOT_READY'
    END AS status,
    t.relname AS actual_table,
    expected.expected_unique,
    i.indisunique AS actual_unique,
    i.indisvalid AS actual_valid,
    i.indisready AS actual_ready,
    access_method.amname AS actual_access_method,
    expected.expected_keys,
    actual_keys.keys AS actual_keys,
    expected.expected_predicate,
    pg_catalog.pg_get_indexdef(i.indexrelid) AS actual_definition,
    pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS actual_predicate
FROM expected
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS idx ON idx.relnamespace = n.oid AND idx.relname = expected.index_name
LEFT JOIN pg_catalog.pg_index AS i ON i.indexrelid = idx.oid
LEFT JOIN pg_catalog.pg_class AS t ON t.oid = i.indrelid
LEFT JOIN pg_catalog.pg_am AS access_method ON access_method.oid = idx.relam
LEFT JOIN LATERAL (
    SELECT array_agg(
        pg_catalog.pg_get_indexdef(i.indexrelid, key_position, true)
        ORDER BY key_position
    ) AS keys
    FROM generate_series(1, i.indnkeyatts) AS key_positions(key_position)
) AS actual_keys ON true
ORDER BY expected.migration, expected.index_name;

-- 5a. Inventory every index on the application tables, including expression
--     keys, constraint-backed indexes, and indexes not declared in migrations.
WITH expected(index_name) AS (
    VALUES
        ('idx_events_source_type'),
        ('idx_events_event_type'),
        ('idx_events_created_at'),
        ('idx_summaries_event_id'),
        ('idx_sources_enabled'),
        ('idx_events_signature'),
        ('idx_events_source_identity'),
        ('idx_events_content_hash'),
        ('idx_events_duplicate_of'),
        ('idx_event_correlations_updated_at'),
        ('idx_event_correlation_members_event_id'),
        ('idx_summaries_event_id_unique'),
        ('idx_events_source_url'),
        ('idx_events_block_time'),
        ('idx_ingestion_locks_expires_at')
)
SELECT
    '05_index_inventory' AS result_section,
    table_class.relname AS table_name,
    index_class.relname AS index_name,
    CASE
        WHEN expected.index_name IS NOT NULL THEN 'MIGRATION_DECLARED'
        WHEN constraint_info.oid IS NOT NULL THEN 'CONSTRAINT_BACKING'
        ELSE 'OTHER_INDEX_REVIEW'
    END AS classification,
    index_info.indisprimary AS is_primary,
    index_info.indisunique AS is_unique,
    index_info.indisvalid AS is_valid,
    index_info.indisready AS is_ready,
    index_info.indnatts AS total_attribute_count,
    index_info.indnkeyatts AS key_attribute_count,
    access_method.amname AS access_method,
    index_key_list.key_definitions,
    pg_catalog.pg_get_expr(index_info.indpred, index_info.indrelid) AS predicate,
    pg_catalog.pg_get_indexdef(index_class.oid) AS full_definition,
    constraint_info.conname AS backing_constraint
FROM pg_catalog.pg_namespace AS table_schema
JOIN pg_catalog.pg_class AS table_class
    ON table_class.relnamespace = table_schema.oid
JOIN pg_catalog.pg_index AS index_info
    ON index_info.indrelid = table_class.oid
JOIN pg_catalog.pg_class AS index_class
    ON index_class.oid = index_info.indexrelid
LEFT JOIN pg_catalog.pg_am AS access_method
    ON access_method.oid = index_class.relam
LEFT JOIN pg_catalog.pg_constraint AS constraint_info
    ON constraint_info.conindid = index_class.oid
LEFT JOIN expected
    ON expected.index_name = index_class.relname
LEFT JOIN LATERAL (
    SELECT array_agg(
        pg_catalog.pg_get_indexdef(index_info.indexrelid, key_position, true)
        ORDER BY key_position
    ) AS key_definitions
    FROM generate_series(1, index_info.indnkeyatts) AS key_positions(key_position)
) AS index_key_list ON true
WHERE table_schema.nspname = 'public'
  AND table_class.relname IN (
      'sources', 'events', 'summaries', 'ingestion_runs',
      'event_correlations', 'event_correlation_members', 'ingestion_locks'
  )
ORDER BY table_class.relname, index_class.relname;

-- 6. Expected migration constraints. Definition-text differences are reported
--    for review because PostgreSQL may normalize equivalent expressions.
WITH expected(migration, table_name, constraint_name, expected_type, expected_definition) AS (
    VALUES
        ('20261210000000', 'sources', 'sources_pkey', 'p', 'PRIMARY KEY (id)'),
        ('20261210000000', 'sources', 'sources_source_url_key', 'u', 'UNIQUE (source_url)'),
        ('20261210000000', 'events', 'events_pkey', 'p', 'PRIMARY KEY (id)'),
        ('20261210000000', 'events', 'events_transaction_signature_key', 'u', 'UNIQUE (transaction_signature)'),
        ('20261210000000', 'summaries', 'summaries_pkey', 'p', 'PRIMARY KEY (id)'),
        ('20261210000000', 'summaries', 'summaries_event_id_fkey', 'f', 'FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE'),
        ('20261210000000', 'ingestion_runs', 'ingestion_runs_pkey', 'p', 'PRIMARY KEY (id)'),
        ('20261212000000', 'events', 'events_duplicate_of_fkey', 'f', 'FOREIGN KEY (duplicate_of) REFERENCES events(id) ON DELETE SET NULL'),
        ('20261212000000', 'event_correlations', 'event_correlations_pkey', 'p', 'PRIMARY KEY (id)'),
        ('20261212000000', 'event_correlations', 'event_correlations_correlation_key_key', 'u', 'UNIQUE (correlation_key)'),
        ('20261212000000', 'event_correlations', 'event_correlations_relationship_check', 'c', 'CHECK ((relationship = ANY (ARRAY[''corroborates''::text, ''contextualizes''::text, ''contradicts''::text, ''related''::text])))'),
        ('20261212000000', 'event_correlation_members', 'event_correlation_members_pkey', 'p', 'PRIMARY KEY (correlation_id, event_id)'),
        ('20261212000000', 'event_correlation_members', 'event_correlation_members_correlation_id_fkey', 'f', 'FOREIGN KEY (correlation_id) REFERENCES event_correlations(id) ON DELETE CASCADE'),
        ('20261212000000', 'event_correlation_members', 'event_correlation_members_event_id_fkey', 'f', 'FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE'),
        ('20261214000000', 'ingestion_locks', 'ingestion_locks_pkey', 'p', 'PRIMARY KEY (lock_key)')
)
SELECT
    '06_expected_constraints' AS result_section,
    expected.migration,
    expected.table_name,
    expected.constraint_name,
    CASE
        WHEN k.oid IS NULL THEN 'ABSENT'
        WHEN k.contype::text <> expected.expected_type THEN 'WRONG_CONSTRAINT_TYPE'
        WHEN pg_catalog.pg_get_constraintdef(k.oid, true) IS DISTINCT FROM expected.expected_definition THEN 'DEFINITION_REVIEW'
        WHEN k.condeferrable OR k.condeferred THEN 'CONSTRAINT_OPTIONS_MISMATCH'
        WHEN NOT k.convalidated THEN 'UNVALIDATED'
        ELSE 'DEFINITION_MATCH'
    END AS status,
    expected.expected_type,
    k.contype AS constraint_type,
    k.convalidated,
    expected.expected_definition,
    pg_catalog.pg_get_constraintdef(k.oid, true) AS actual_definition,
    k.condeferrable,
    k.condeferred,
    k.connoinherit
FROM expected
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS t ON t.relnamespace = n.oid AND t.relname = expected.table_name
LEFT JOIN pg_catalog.pg_constraint AS k
    ON k.conrelid = t.oid
   AND k.conname = expected.constraint_name
ORDER BY expected.migration, expected.table_name, expected.constraint_name;

-- 6a. Inventory every primary key, foreign key, unique, and check constraint
--     on the application tables, including unexpected constraints.
SELECT
    '06_constraint_inventory' AS result_section,
    table_class.relname AS table_name,
    constraint_info.conname AS constraint_name,
    constraint_info.contype AS constraint_type,
    pg_catalog.pg_get_constraintdef(constraint_info.oid, true) AS definition,
    constraint_info.convalidated AS is_validated,
    constraint_info.condeferrable AS is_deferrable,
    constraint_info.condeferred AS is_initially_deferred,
    constraint_info.connoinherit AS no_inherit
FROM pg_catalog.pg_namespace AS table_schema
JOIN pg_catalog.pg_class AS table_class
    ON table_class.relnamespace = table_schema.oid
JOIN pg_catalog.pg_constraint AS constraint_info
    ON constraint_info.conrelid = table_class.oid
WHERE table_schema.nspname = 'public'
  AND table_class.relname IN (
      'sources', 'events', 'summaries', 'ingestion_runs',
      'event_correlations', 'event_correlation_members', 'ingestion_locks'
  )
  AND constraint_info.contype IN ('p', 'f', 'u', 'c')
ORDER BY table_class.relname, constraint_info.contype, constraint_info.conname;

-- 7. RLS state and all policies on affected tables. Migrations 120, 130, and
--    140 enable RLS but define no policies; any returned policy is unexpected.
WITH expected(migration, table_name) AS (
    VALUES
        ('20261212000000', 'event_correlations'),
        ('20261212000000', 'event_correlation_members'),
        ('20261213000000', 'events'),
        ('20261213000000', 'summaries'),
        ('20261213000000', 'ingestion_runs'),
        ('20261213000000', 'sources'),
        ('20261214000000', 'ingestion_locks')
)
SELECT
    '07_rls_and_policies' AS result_section,
    expected.migration,
    expected.table_name,
    CASE
        WHEN c.oid IS NULL THEN 'TABLE_ABSENT'
        WHEN c.relforcerowsecurity THEN 'RLS_FORCED_UNEXPECTEDLY'
        WHEN c.relrowsecurity THEN 'RLS_ENABLED'
        ELSE 'RLS_DISABLED'
    END AS rls_status,
    COALESCE(c.relrowsecurity, false) AS rls_enabled,
    COALESCE(c.relforcerowsecurity, false) AS rls_forced,
    CASE
        WHEN c.oid IS NULL THEN 'TABLE_ABSENT'
        WHEN EXISTS (
            SELECT 1
            FROM pg_catalog.pg_policy AS policy
            WHERE policy.polrelid = c.oid
        ) THEN 'UNEXPECTED_POLICY_PRESENT'
        ELSE 'NO_POLICIES_AS_EXPECTED'
    END AS policy_status,
    p.policyname,
    p.permissive,
    p.roles,
    p.cmd,
    p.qual,
    p.with_check
FROM expected
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS c
    ON c.relnamespace = n.oid
   AND c.relname = expected.table_name
LEFT JOIN pg_catalog.pg_policy AS catalog_policy ON catalog_policy.polrelid = c.oid
LEFT JOIN LATERAL (
    SELECT
        catalog_policy.polname AS policyname,
        CASE catalog_policy.polpermissive WHEN true THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END AS permissive,
        ARRAY(
            SELECT CASE WHEN role_oid = 0 THEN 'public' ELSE pg_catalog.pg_get_userbyid(role_oid) END
            FROM unnest(catalog_policy.polroles) AS role_oid
        ) AS roles,
        CASE catalog_policy.polcmd
            WHEN '*' THEN 'ALL'
            WHEN 'r' THEN 'SELECT'
            WHEN 'a' THEN 'INSERT'
            WHEN 'w' THEN 'UPDATE'
            WHEN 'd' THEN 'DELETE'
        END AS cmd,
        pg_catalog.pg_get_expr(catalog_policy.polqual, catalog_policy.polrelid) AS qual,
        pg_catalog.pg_get_expr(catalog_policy.polwithcheck, catalog_policy.polrelid) AS with_check
) AS p ON catalog_policy.oid IS NOT NULL
ORDER BY expected.migration, expected.table_name, p.policyname;

-- 8. Effective schema/table privileges for the roles used by these migrations.
--    Service-role privileges explicitly granted by migrations are asserted;
--    other role/object combinations are reported without inventing a baseline.
SELECT
    '08_privileges' AS result_section,
    'public schema' AS object_name,
    roles.role_name,
    privileges.privilege,
    CASE WHEN r.oid IS NULL OR n.oid IS NULL THEN NULL
         ELSE has_schema_privilege(r.oid, n.oid, privileges.privilege)
    END AS effective_privilege,
    CASE
        WHEN roles.role_name = 'service_role' AND privileges.privilege = 'USAGE'
            THEN CASE WHEN r.oid IS NOT NULL
                            AND n.oid IS NOT NULL
                            AND has_schema_privilege(r.oid, n.oid, privileges.privilege)
                      THEN 'MATCH' ELSE 'MISMATCH' END
        ELSE 'NOT_ASSERTED_BY_MIGRATIONS'
    END AS assertion_status,
    n.nspacl AS direct_acl
FROM (VALUES ('service_role'), ('anon'), ('authenticated')) AS roles(role_name)
CROSS JOIN (VALUES ('USAGE'), ('CREATE')) AS privileges(privilege)
LEFT JOIN pg_catalog.pg_roles AS r ON r.rolname = roles.role_name
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
UNION ALL
SELECT
    '08_privileges' AS result_section,
    format('public.%I', tables.table_name) AS object_name,
    roles.role_name,
    privileges.privilege,
    CASE WHEN r.oid IS NULL OR c.oid IS NULL THEN NULL
         ELSE has_table_privilege(r.oid, c.oid, privileges.privilege)
    END AS effective_privilege,
    CASE
        WHEN roles.role_name = 'service_role'
            AND privileges.privilege IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE')
            THEN CASE
                WHEN has_table_privilege(r.oid, c.oid, privileges.privilege) THEN 'MATCH'
                ELSE 'MISMATCH'
            END
        ELSE 'NOT_ASSERTED_BY_MIGRATIONS'
    END AS assertion_status,
    c.relacl AS direct_acl
FROM (VALUES
    ('sources'),
    ('events'),
    ('summaries'),
    ('ingestion_runs'),
    ('event_correlations'),
    ('event_correlation_members'),
    ('ingestion_locks')
) AS tables(table_name)
CROSS JOIN (VALUES ('service_role'), ('anon'), ('authenticated')) AS roles(role_name)
CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) AS privileges(privilege)
LEFT JOIN pg_catalog.pg_roles AS r ON r.rolname = roles.role_name
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relname = tables.table_name
ORDER BY 1, 2, 3;

-- 8a. Migration 110 contains exactly these three GRANT statements and no
--     REVOKE statements. Later migrations broaden table grants but preserve
--     these final effective privileges.
SELECT
    '08a_migration_110_statement_inventory' AS result_section,
    '20261211000000' AS migration,
    'GRANT' AS statement_type,
    3 AS statement_count,
    'USAGE ON SCHEMA public TO service_role; SELECT ON public.events TO service_role; SELECT ON public.summaries TO service_role' AS statement_summary
UNION ALL
SELECT
    '08a_migration_110_statement_inventory',
    '20261211000000',
    'REVOKE',
    0,
    'None in the local migration file';

WITH expected(migration, object_type, object_name, role_name, privilege) AS (
    VALUES
        ('20261211000000', 'SCHEMA', 'public', 'service_role', 'USAGE'),
        ('20261211000000', 'TABLE', 'events', 'service_role', 'SELECT'),
        ('20261211000000', 'TABLE', 'summaries', 'service_role', 'SELECT')
),
resolved AS (
    SELECT
        expected.*,
        role_info.oid AS role_oid,
        schema_info.oid AS schema_oid,
        schema_info.nspowner AS schema_owner,
        schema_info.nspacl AS schema_acl,
        table_info.oid AS table_oid,
        table_info.relowner AS table_owner,
        table_info.relacl AS table_acl
    FROM expected
    LEFT JOIN pg_catalog.pg_roles AS role_info
        ON role_info.rolname = expected.role_name
    LEFT JOIN pg_catalog.pg_namespace AS schema_info
        ON schema_info.nspname = expected.object_name
       AND expected.object_type = 'SCHEMA'
    LEFT JOIN pg_catalog.pg_class AS table_info
        ON table_info.relname = expected.object_name
       AND table_info.relnamespace = pg_catalog.to_regnamespace('public')
       AND expected.object_type = 'TABLE'
)
SELECT
    '08a_migration_110_grants' AS result_section,
    resolved.migration,
    'GRANT' AS migration_statement,
    resolved.role_name,
    resolved.object_type,
    resolved.object_name,
    resolved.privilege AS expected_privilege,
    CASE
        WHEN resolved.object_type = 'SCHEMA' AND resolved.schema_oid IS NOT NULL
            THEN has_schema_privilege(resolved.role_oid, resolved.schema_oid, resolved.privilege)
        WHEN resolved.object_type = 'TABLE' AND resolved.table_oid IS NOT NULL
            THEN has_table_privilege(resolved.role_oid, resolved.table_oid, resolved.privilege)
        ELSE false
    END AS effective_privilege,
    CASE
        WHEN resolved.object_type = 'SCHEMA' AND resolved.schema_oid IS NOT NULL
            THEN EXISTS (
                SELECT 1
                FROM pg_catalog.aclexplode(
                    COALESCE(
                        resolved.schema_acl,
                        pg_catalog.acldefault('n', resolved.schema_owner)
                    )
                ) AS acl_entry
                WHERE acl_entry.grantee = resolved.role_oid
                  AND acl_entry.privilege_type = resolved.privilege
            )
        WHEN resolved.object_type = 'TABLE' AND resolved.table_oid IS NOT NULL
            THEN EXISTS (
                SELECT 1
                FROM pg_catalog.aclexplode(
                    COALESCE(
                        resolved.table_acl,
                        pg_catalog.acldefault('r', resolved.table_owner)
                    )
                ) AS acl_entry
                WHERE acl_entry.grantee = resolved.role_oid
                  AND acl_entry.privilege_type = resolved.privilege
            )
        ELSE false
    END AS direct_grant_present,
    CASE
        WHEN resolved.role_oid IS NOT NULL
         AND (
             (resolved.object_type = 'SCHEMA' AND resolved.schema_oid IS NOT NULL
              AND has_schema_privilege(resolved.role_oid, resolved.schema_oid, resolved.privilege))
             OR
             (resolved.object_type = 'TABLE' AND resolved.table_oid IS NOT NULL
              AND has_table_privilege(resolved.role_oid, resolved.table_oid, resolved.privilege))
         )
         AND (
             (resolved.object_type = 'SCHEMA' AND EXISTS (
                 SELECT 1
                 FROM pg_catalog.aclexplode(
                     COALESCE(
                         resolved.schema_acl,
                         pg_catalog.acldefault('n', resolved.schema_owner)
                     )
                 ) AS acl_entry
                 WHERE acl_entry.grantee = resolved.role_oid
                   AND acl_entry.privilege_type = resolved.privilege
             ))
             OR
             (resolved.object_type = 'TABLE' AND EXISTS (
                 SELECT 1
                 FROM pg_catalog.aclexplode(
                     COALESCE(
                         resolved.table_acl,
                         pg_catalog.acldefault('r', resolved.table_owner)
                     )
                 ) AS acl_entry
                 WHERE acl_entry.grantee = resolved.role_oid
                   AND acl_entry.privilege_type = resolved.privilege
             ))
         )
            THEN 'MATCH'
        ELSE 'MISMATCH'
    END AS status,
    CASE
        WHEN resolved.object_type = 'SCHEMA' THEN resolved.schema_acl
        ELSE resolved.table_acl
    END AS direct_acl
FROM resolved
ORDER BY resolved.object_type, resolved.object_name;

-- 8b. Verify direct REVOKE ALL effects from migrations 120 and 140. This
--     checks ACL entries only; effective access is reported in 08_privileges.
WITH expected(migration, table_name, role_name) AS (
    VALUES
        ('20261212000000', 'event_correlations', 'anon'),
        ('20261212000000', 'event_correlations', 'authenticated'),
        ('20261212000000', 'event_correlation_members', 'anon'),
        ('20261212000000', 'event_correlation_members', 'authenticated'),
        ('20261214000000', 'ingestion_locks', 'anon'),
        ('20261214000000', 'ingestion_locks', 'authenticated')
),
resolved AS (
    SELECT
        expected.*,
        role_info.oid AS role_oid,
        table_info.oid AS table_oid,
        table_info.relowner AS table_owner,
        table_info.relacl AS table_acl,
        direct_acl.privileges AS actual_direct_privileges
    FROM expected
    LEFT JOIN pg_catalog.pg_roles AS role_info
        ON role_info.rolname = expected.role_name
    LEFT JOIN pg_catalog.pg_class AS table_info
        ON table_info.relname = expected.table_name
       AND table_info.relnamespace = pg_catalog.to_regnamespace('public')
    LEFT JOIN LATERAL (
        SELECT array_agg(DISTINCT acl_entry.privilege_type ORDER BY acl_entry.privilege_type) AS privileges
        FROM pg_catalog.aclexplode(table_info.relacl) AS acl_entry
        WHERE acl_entry.grantee = role_info.oid
    ) AS direct_acl ON true
)
SELECT
    '08b_direct_revokes' AS result_section,
    resolved.migration,
    'REVOKE ALL' AS migration_statement,
    resolved.role_name,
    resolved.table_name,
    resolved.actual_direct_privileges,
    CASE
        WHEN resolved.role_oid IS NULL OR resolved.table_oid IS NULL THEN 'MISMATCH'
        WHEN resolved.role_oid = resolved.table_owner THEN 'OWNER_PRIVILEGES_NOT_REVOKABLE'
        WHEN COALESCE(cardinality(resolved.actual_direct_privileges), 0) = 0 THEN 'MATCH'
        ELSE 'MISMATCH'
    END AS status,
    CASE
        WHEN resolved.table_oid IS NULL OR resolved.role_oid IS NULL THEN NULL
        ELSE has_table_privilege(resolved.role_oid, resolved.table_oid, 'SELECT')
    END AS effective_select
FROM resolved
ORDER BY resolved.migration, resolved.table_name, resolved.role_name;

-- 9. RPC signatures, argument names, return types, security settings, execute
--    privileges, and complete definitions. Compare actual_definition with the
--    matching CREATE OR REPLACE FUNCTION body in its migration file. The
--    source fingerprints were recomputed from the exact local function bodies.
--    Migration 150's NOTIFY is transient and leaves no catalog record to audit.
WITH expected(
    migration,
    signature,
    argument_names,
    expected_result,
    expected_search_path,
    expected_body_md5
) AS (
    VALUES
        (
            '20261214000000',
            'public.try_acquire_ingestion_lock(text)',
            ARRAY['p_lock_key']::text[],
            'text',
            ARRAY['search_path=public']::text[],
            '3bb71e6d94461d3bdd4536821d276331'
        ),
        (
            '20261214000000',
            'public.release_ingestion_lock(text)',
            ARRAY['p_lock_key']::text[],
            'void',
            ARRAY['search_path=public']::text[],
            '03dba58e22df0b4e0f2d9d373fc13be8'
        ),
        (
            '20261214000000',
            'public.insert_event_and_summary(text,text,text,text,text,text,jsonb,jsonb,text,text,bigint,text,timestamp with time zone,text,numeric,jsonb,jsonb)',
            ARRAY[
                'p_source_type', 'p_source_id', 'p_content_hash', 'p_event_type',
                'p_title', 'p_description', 'p_raw_data', 'p_normalized_data',
                'p_source_url', 'p_transaction_signature', 'p_slot', 'p_program_id',
                'p_block_time', 'p_verification_status', 'p_relevance_score',
                'p_ai_analysis', 'p_summary'
            ]::text[],
            'uuid',
            ARRAY['search_path=public']::text[],
            'ada9b4521d9099268578487f1b673505'
        ),
        (
            '20261215000000',
            'public.persist_correlation(text,text,text,text,text[],text[],jsonb,text,uuid[],uuid,uuid[])',
            ARRAY[
                'p_correlation_key', 'p_headline', 'p_summary', 'p_relationship',
                'p_relevant_entities', 'p_source_types', 'p_evidence', 'p_model_name',
                'p_event_ids', 'p_canonical_event_id', 'p_duplicate_event_ids'
            ]::text[],
            'jsonb',
            ARRAY['search_path=public']::text[],
            '26c57ae710c9b5ea539b96943e2a2c38'
        ),
        (
            '20261215000000',
            'public.verify_solpulse_schema()',
            ARRAY[]::text[],
            'jsonb',
            ARRAY['search_path=pg_catalog, public']::text[],
            '32dc5bb403ad4e828eaba1158840245d'
        )
),
resolved AS (
    SELECT
        expected.*,
        pg_catalog.to_regprocedure(expected.signature) AS function_oid
    FROM expected
)
SELECT
    '09_rpcs' AS result_section,
    resolved.migration,
    resolved.signature,
    CASE
        WHEN p.oid IS NULL THEN 'ABSENT'
        WHEN COALESCE(p.proargnames, ARRAY[]::text[]) IS DISTINCT FROM resolved.argument_names THEN 'ARGUMENT_NAME_MISMATCH'
        WHEN pg_catalog.pg_get_function_result(p.oid) IS DISTINCT FROM resolved.expected_result THEN 'RETURN_TYPE_MISMATCH'
        WHEN l.lanname <> 'plpgsql' THEN 'LANGUAGE_MISMATCH'
        WHEN NOT p.prosecdef THEN 'NOT_SECURITY_DEFINER'
        WHEN p.proconfig IS DISTINCT FROM resolved.expected_search_path THEN 'SEARCH_PATH_MISMATCH'
        WHEN pg_catalog.md5(p.prosrc) IS DISTINCT FROM resolved.expected_body_md5 THEN 'BODY_MISMATCH'
        ELSE 'DEFINITION_MATCH'
    END AS status,
    resolved.expected_result,
    resolved.expected_body_md5,
    pg_catalog.md5(p.prosrc) AS actual_body_md5,
    COALESCE(p.proargnames, ARRAY[]::text[]) AS actual_argument_names,
    resolved.argument_names AS expected_argument_names,
    pg_catalog.pg_get_function_result(p.oid) AS actual_return_type,
    l.lanname AS language,
    p.prosecdef AS security_definer,
    resolved.expected_search_path,
    p.proconfig AS function_settings,
    CASE WHEN p.oid IS NULL THEN NULL
         ELSE has_function_privilege('service_role', p.oid, 'EXECUTE')
    END AS service_role_can_execute,
    CASE WHEN p.oid IS NULL THEN NULL
         ELSE has_function_privilege('anon', p.oid, 'EXECUTE')
    END AS anon_can_execute,
    CASE WHEN p.oid IS NULL THEN NULL
         ELSE has_function_privilege('authenticated', p.oid, 'EXECUTE')
    END AS authenticated_can_execute,
    CASE
        WHEN p.oid IS NULL THEN 'ABSENT'
        WHEN has_function_privilege('service_role', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
         AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE')
            THEN 'ROLE_ACCESS_MATCH'
        ELSE 'ROLE_ACCESS_MISMATCH'
    END AS execute_privilege_status,
    p.proacl AS direct_acl,
    CASE WHEN p.oid IS NULL THEN NULL
         ELSE pg_catalog.pg_get_functiondef(p.oid)
    END AS actual_definition
FROM resolved
LEFT JOIN pg_catalog.pg_proc AS p ON p.oid = resolved.function_oid
LEFT JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
ORDER BY resolved.migration, resolved.signature;
