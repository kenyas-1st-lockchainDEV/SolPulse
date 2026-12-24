# SolPulse

SolPulse is a unified, evidence-grounded Solana ecosystem intelligence feed.

## Local development

```bash
npm install
npm run dev
```

Set environment variables from `.env.example`. Never commit `.env.local`.

## Mock mode

Mock mode requires no provider or database credentials:

```bash
SOLPULSE_MOCK_MODE=true npm run dev
```

Set `NEXT_PUBLIC_SOLPULSE_MOCK_MODE=true` to label mock data in the frontend.

Mock ingestion:

```bash
curl -X POST http://localhost:3000/api/ingest \
  -H 'Content-Type: application/json'
```

## Database

Check the recorded migration history before applying pending files from `supabase/migrations/`; local files alone do not show what is deployed. See [Supabase deployment preparation](./supabase/DEPLOYMENT.md) for the audit, history checks and guarded SQL Editor bundle. The migrations create:

- Sources, events, summaries and ingestion runs
- Unified source identity and content deduplication columns
- Cross-source correlation tables and indexes
- Processing statistics and transactional correlation persistence
- A schema verification RPC for required tables, columns, RPC signatures, permissions, indexes and constraints
- Service-role grants and RLS

Run `npm run verify:migrations` to verify the deployed schema. It reports remote verification as not run unless the configured Supabase credentials connect successfully and the verification RPC completes.
The verifier reads environment files using Next.js conventions and does not apply migrations.

## Architecture

- Source providers: Helius, X, Bluesky Jetstream and RSS adapters feed the same ingestion pipeline.
- Intelligence provider: Gemini implements analysis/correlation; a deterministic mock is available.
- Ingestion: collection, normalization, deduplication, filtering, persistence and correlation.
- Persistence: Supabase service-role repositories for events, summaries, runs and correlations.
- API: `/api/feed`, `/api/ingest`, `/api/ask` and `/api/health`.
- Frontend: mobile-first source-filtered feed with three stored summary tones.

## API

- `GET /api/feed?page=1&limit=10&source=helius&category=DEX_SWAP&relevance=high`
- `POST /api/ingest`
- `POST /api/ask`
- `GET /api/health`

## Provider configuration

- Helius: `HELIUS_API_KEY`; Jupiter, Orca and Raydium program IDs are configured in the provider.
- X: `X_BEARER_TOKEN` and optional `X_SEARCH_QUERY`; recent search is used.
- Bluesky: public Jetstream v2 is used without an API key. `BLUESKY_ENABLED` controls the worker and `BLUESKY_CURSOR_FILE` selects its durable cursor file.
- RSS: no credential required; Solana, Helius, Jito, Jupiter and Metaplex feeds are configured.
- Gemini: `GEMINI_API_KEY`; `GEMINI_MODEL` is optional and defaults to `gemini-3.5-flash-lite`.
- Ingestion: `INGESTION_SECRET` for live bearer authentication.

## Bluesky Jetstream worker

The continuous Bluesky consumer is a separate process; the Vercel cron endpoint remains a finite ingestion path and does not host the WebSocket. It requires Node.js 22.15 or newer, a persistent writable cursor directory, valid Supabase credentials, and the existing Gemini configuration for analysis:

```bash
npm run worker:bluesky
```

The worker subscribes to `app.bsky.feed.post` commit events on the public Jetstream v2 service, resumes its cursor after restart, and routes relevant posts through the existing ingestion pipeline. Run one worker per cursor file and mount that file on persistent storage in deployments. X remains independently configurable through `X_ENABLED`.

Before connecting to Jetstream, the worker sends one minimal generation request (one output token) to verify Gemini access. Gemini calls use bounded exponential backoff with jitter, honor `Retry-After`, share a concurrency limit, and open a circuit breaker after sustained transient failures. During an AI outage the worker pauses and retries the same post without reconnecting Jetstream. Failed or malformed posts are not acknowledged; Jetstream's contiguous durable cursor remains before any uncompleted post. Event and summary persistence is atomic, and source identity plus correlation keys prevent duplicates when posts are replayed. Operational logs report model/status and recovery state only, never the API key or request contents.

## Testing

```bash
npm test -- --runInBand
npx tsc --noEmit
npm run lint
npm run build
```

Tests use deterministic provider fixtures and do not require live API keys.

## Production deployment

Run the web application as a standard Next.js server or Vercel deployment:

```bash
npm install
npm run build
npm run start
```

Run the continuous Bluesky consumer as a separate persistent Node.js process:

```bash
npm run worker:bluesky
```

Use persistent writable storage for `BLUESKY_CURSOR_FILE`. Configure `CRON_SECRET` for Vercel cron
authentication or `INGESTION_SECRET` for manual authenticated ingestion. Do not enable mock mode in production.

Production readiness commands:

```bash
npm test -- --runInBand
npx tsc --noEmit
npm run lint
npm run build
npm run verify:migrations
```