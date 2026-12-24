import { getSolPulseConfig, validateServerEnvironment } from '../src/lib/config';

describe('SolPulse configuration', () => {
  it('uses validated defaults and independent source enablement', () => {
    const config = getSolPulseConfig({
      HELIUS_ENABLED: 'false',
      X_ENABLED: 'true',
      BLUESKY_ENABLED: 'false',
      RSS_ENABLED: 'false',
      X_MAX_RESULTS: 'not-a-number',
      HELIUS_LIMIT: '999',
    });
    expect(config.heliusEnabled).toBe(false);
    expect(config.xEnabled).toBe(true);
    expect(config.blueskyEnabled).toBe(false);
    expect(config.rssEnabled).toBe(false);
    expect(config.xMaxResults).toBe(25);
    expect(config.heliusLimit).toBe(5);
  });

  it('fails production startup validation for missing live secrets', () => {
    const result = validateServerEnvironment({
      NODE_ENV: 'production',
      SOLPULSE_MOCK_MODE: 'false',
      NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'your_supabase_secret_key',
      INGESTION_SECRET: 'placeholder',
      CRON_SECRET: '',
      GEMINI_ENABLED: 'true',
      GEMINI_API_KEY: '',
      HELIUS_ENABLED: 'false',
      X_ENABLED: 'false',
    });
    expect(result.ok).toBe(false);
    expect(result.missing).toContain('SUPABASE_SERVICE_ROLE_KEY');
    expect(result.missing).toContain('INGESTION_SECRET or CRON_SECRET');
    expect(result.missing).toContain('GEMINI_API_KEY');
  });
});
