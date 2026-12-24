export interface SolPulseConfig {
  heliusEnabled: boolean;
  xEnabled: boolean;
  blueskyEnabled: boolean;
  rssEnabled: boolean;
  geminiEnabled: boolean;
  mockMode: boolean;
  xMaxResults: number;
  heliusLimit: number;
  retries: number;
  retryBaseMs: number;
  ingestionIntervalMinutes: number;
}

export interface ServerEnvironmentValidation {
  ok: boolean;
  missing: string[];
}

export function validateServerEnvironment(
  env: Record<string, string | undefined> = process.env
): ServerEnvironmentValidation {
  if (env.NODE_ENV !== 'production' || env.SOLPULSE_MOCK_MODE === 'true') {
    return { ok: true, missing: [] };
  }

  const configured = (value: string | undefined) => Boolean(
    value?.trim() &&
    !/^(?:your(?:[_ -]|$)|placeholder|example(?:[_ -]|$)|change[_ -]?me)/i.test(value.trim())
  );
  const missing: string[] = [];
  if (!configured(env.NEXT_PUBLIC_SUPABASE_URL)) missing.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!configured(env.SUPABASE_SERVICE_ROLE_KEY)) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!configured(env.INGESTION_SECRET) && !configured(env.CRON_SECRET)) {
    missing.push('INGESTION_SECRET or CRON_SECRET');
  }
  if (env.GEMINI_ENABLED !== 'false' && !configured(env.GEMINI_API_KEY)) {
    missing.push('GEMINI_API_KEY');
  }
  if (env.HELIUS_ENABLED !== 'false' && !configured(env.HELIUS_API_KEY)) {
    missing.push('HELIUS_API_KEY');
  }
  if (env.X_ENABLED !== 'false' && !configured(env.X_BEARER_TOKEN)) {
    missing.push('X_BEARER_TOKEN');
  }
  return { ok: missing.length === 0, missing };
}

function booleanSetting(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value.toLowerCase() === 'true';
}

function integerSetting(value: string | undefined, fallback: number, minimum: number, maximum: number): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) return fallback;
  return parsed;
}

export function getSolPulseConfig(env: Record<string, string | undefined> = process.env): SolPulseConfig {
  return {
    heliusEnabled: booleanSetting(env.HELIUS_ENABLED, true),
    xEnabled: booleanSetting(env.X_ENABLED, true),
    blueskyEnabled: booleanSetting(env.BLUESKY_ENABLED, true),
    rssEnabled: booleanSetting(env.RSS_ENABLED, true),
    geminiEnabled: booleanSetting(env.GEMINI_ENABLED, true),
    mockMode: booleanSetting(env.SOLPULSE_MOCK_MODE, false),
    xMaxResults: integerSetting(env.X_MAX_RESULTS, 25, 10, 100),
    heliusLimit: integerSetting(env.HELIUS_LIMIT, 5, 1, 100),
    retries: integerSetting(env.PROVIDER_RETRIES, 2, 0, 5),
    retryBaseMs: integerSetting(env.PROVIDER_RETRY_BASE_MS, 500, 100, 10000),
    ingestionIntervalMinutes: integerSetting(env.INGESTION_INTERVAL_MINUTES, 30, 1, 1440),
  };
}
