import dotenv from 'dotenv';
import path from 'node:path';
import { getSolPulseConfig } from '@/lib/config';
import { getConfiguredSecret } from '@/lib/security/secrets';
import { FileCursorStore, runBlueskyJetstreamWorker } from '@/lib/ingestion/bluesky-worker';
import { getGeminiModelName, verifyGeminiGenerationAccess } from '@/lib/ingestion/gemini';

async function main(): Promise<void> {
  dotenv.config({ path: path.resolve(process.cwd(), '.env.local'), override: false });
  const config = getSolPulseConfig();
  if (!config.blueskyEnabled) {
    throw new Error('Bluesky worker is disabled. Set BLUESKY_ENABLED=true to start it.');
  }
  if (config.mockMode) {
    throw new Error('The Bluesky worker cannot run while SOLPULSE_MOCK_MODE=true.');
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !getConfiguredSecret(process.env.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and a valid SUPABASE_SERVICE_ROLE_KEY before starting the Bluesky worker.');
  }
  try {
    new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
  } catch {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL must be a valid URL.');
  }
  if (!getConfiguredSecret(process.env.GEMINI_API_KEY)) {
    throw new Error('Set a valid GEMINI_API_KEY for the existing analysis pipeline; Bluesky itself does not require an API key.');
  }

  const geminiModel = getGeminiModelName();
  console.info(`Checking Gemini generation access for ${geminiModel}.`);
  await verifyGeminiGenerationAccess();
  console.info(`Gemini generation access verified for ${geminiModel}.`);

  const cursorPath = path.resolve(
    process.cwd(),
    process.env.BLUESKY_CURSOR_FILE || '.data/bluesky-jetstream-cursor.json'
  );
  const cursor = new FileCursorStore(cursorPath);
  const controller = new AbortController();
  const shutdown = (signal: NodeJS.Signals) => {
    console.info(`Received ${signal}; finishing the active Bluesky post and stopping.`);
    controller.abort();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  console.info(`Starting Bluesky Jetstream v2 worker; cursor file: ${cursorPath}`);

  await runBlueskyJetstreamWorker({ cursor, signal: controller.signal });
  console.info('Bluesky Jetstream worker stopped.');
}

main().catch((error: unknown) => {
  console.error('Could not start the Bluesky Jetstream worker:', error);
  process.exitCode = 1;
});
