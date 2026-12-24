import fs from 'node:fs';
import path from 'node:path';
import { loadEnvConfig } from '@next/env';
import { createClient } from '@supabase/supabase-js';

loadEnvConfig(process.cwd());
const migrationDirectory = path.join(process.cwd(), 'supabase', 'migrations');
const migrations = fs.readdirSync(migrationDirectory)
  .filter((name) => /^\d+.*\.sql$/.test(name))
  .sort();

console.log(`Migrations found: ${migrations.length}`);
migrations.forEach((name) => console.log(`- ${name}`));

const configuredUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const configuredKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
function configuredSecret(value: string | undefined): string | null {
  const secret = value?.trim();
  if (
    !secret ||
    /^(?:your(?:[_ -]|$)|placeholder|example(?:[_ -]|$)|change[_ -]?me)/i.test(secret)
  ) {
    return null;
  }
  return secret;
}

const url = configuredSecret(configuredUrl);
const key = configuredSecret(configuredKey);

if (!url || !key) {
  console.log('Remote Supabase verification NOT RUN: valid URL and service-role credentials are required.');
  process.exit(0);
}

try {
  new URL(url);
} catch {
  console.error('Remote Supabase verification NOT RUN: NEXT_PUBLIC_SUPABASE_URL is invalid.');
  process.exit(1);
}

const supabase = createClient(url, key, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function verify(): Promise<void> {
  const { data, error } = await supabase.rpc('verify_solpulse_schema');
  if (error) {
    console.error(
      'Remote Supabase verification FAILED; no successful schema verification was completed.',
      `${error.code || ''} ${error.message}`.trim()
    );
    if (error.code === 'PGRST202') {
      console.error(
        'Confirm migration 20261215000000 is applied. If the function exists in PostgreSQL, refresh the PostgREST schema cache with NOTIFY pgrst, \'reload schema\'; then retry.'
      );
    }
    process.exit(1);
  }

  console.log('Remote Supabase connection succeeded.');
  if (typeof data !== 'object' || data === null || !('ok' in data) || !('missing' in data)) {
    console.error('Schema verification RPC returned an invalid response.');
    process.exit(1);
  }
  const result = data as { ok: unknown; missing: unknown };
  if (!Array.isArray(result.missing) || typeof result.ok !== 'boolean') {
    console.error('Schema verification RPC returned an invalid response.');
    process.exit(1);
  }
  if (result.ok && result.missing.length === 0) {
    console.log('Remote schema verification PASSED: required tables, columns, RPC signatures, permissions, indexes and constraints exist.');
    process.exit(0);
  }
  console.error('Remote schema verification FAILED. Missing or misconfigured database objects:');
  result.missing.forEach((item) => console.error(`- ${String(item)}`));
  process.exit(1);
}
verify().catch((error: unknown) => {
  console.error(
    'Remote Supabase verification FAILED; no successful schema verification was completed.',
    error instanceof Error ? error.message : 'Unknown verification error.'
  );
  process.exit(1);
});
