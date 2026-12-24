# SolPulse Security Hardening Report

## Final verdict

**SECURITY HARDENED — EXTERNAL ACTIONS REQUIRED**

The repository implementation and local regression checks were hardened, but live Supabase privileges, deployment secrets, cron authentication, monitoring, and account-level dependency remediation require external verification or account access.

## Summary

- Jest: 17 suites passed, 96 tests passed.
- TypeScript: `npx tsc --noEmit` passed.
- ESLint: passed.
- Production build: passed, including all Next.js routes.
- Browser static bundles: no private variable names or private environment values found.
- Git-history common-secret scan: no matching `.env` credential files or common credential patterns found in this repository's recorded history.
- Production dependency audit: 15 findings (4 moderate, 11 high).
- Full dependency audit: 36 findings (21 moderate, 15 high).
- Local `.env.local` and `.env.local.bak` permissions: restrictive where supported (`0600`).

## Files changed

Primary hardening changes:

- [`.gitignore`](/home/jeff/solpulse/.gitignore): protects environment backups, cursor state, private key material, credential JSON, and local data while allowing `.env.example`.
- [`next.config.ts`](/home/jeff/solpulse/next.config.ts): adds CSP, frame protection, referrer, permissions, opener, and production HSTS headers.
- [`src/lib/security/http.ts`](/home/jeff/solpulse/src/lib/security/http.ts): adds CSP/HSTS headers and expired in-memory rate-limit bucket cleanup.
- [`src/lib/security/secrets.ts`](/home/jeff/solpulse/src/lib/security/secrets.ts): rejects placeholders and adds a server-only module boundary.
- [`src/lib/supabase/client.ts`](/home/jeff/solpulse/src/lib/supabase/client.ts): adds a server-only module boundary.
- [`src/lib/config.ts`](/home/jeff/solpulse/src/lib/config.ts): adds production server environment validation.
- [`src/app/api/ask/route.ts`](/home/jeff/solpulse/src/app/api/ask/route.ts): adds strict Zod input validation, 64 KB request guard, prompt/source isolation, and safe AI errors.
- [`src/lib/ingestion/rss.ts`](/home/jeff/solpulse/src/lib/ingestion/rss.ts): replaces direct parser URL fetching with HTTPS-only, allowlisted-host, bounded-size, bounded-redirect fetching.
- [`src/lib/ingestion/gemini.ts`](/home/jeff/solpulse/src/lib/ingestion/gemini.ts): adds a server-only boundary.
- [`src/lib/ingestion/helius.ts`](/home/jeff/solpulse/src/lib/ingestion/helius.ts): adds a server-only boundary.
- [`src/lib/ingestion/x.ts`](/home/jeff/solpulse/src/lib/ingestion/x.ts): adds a server-only boundary.
- [`src/lib/ingestion/pipeline.ts`](/home/jeff/solpulse/src/lib/ingestion/pipeline.ts): fails live ingestion safely when production server configuration is incomplete.
- [`jest.setup.ts`](/home/jeff/solpulse/jest.setup.ts): provides a local Jest boundary for the server-only package.
- [`package.json`](/home/jeff/solpulse/package.json) and [`package-lock.json`](/home/jeff/solpulse/package-lock.json): add `server-only`.
- Security tests: updated under [`__tests__/`](/home/jeff/solpulse/__tests__/).

## 30-threat status

| # | Threat | Original finding | Fix implemented | Security test | Result | Remaining limitations | Status |
|---|---|---|---|---|---|---|---|
| A1 | API key and secret exposure | Private credentials were used only in server modules, but explicit server-only boundaries were incomplete. | Added server-only boundaries to Supabase, secrets, Gemini, Helius, X, and RSS modules; placeholder rejection remains enforced. | Private-value build scan and suite auth tests. | Private values absent from browser/static build output. | Live deployment secret-manager configuration must be verified externally. | PARTIAL |
| A2 | Git history secret leakage | No baseline Git secret finding was reported, but repository history needed verification. | `.gitignore` strengthened; no code was added to history or rewritten. | Common credential pattern and environment filename scan. | No matching credentials or environment files found in recorded history. | Historical scanning cannot prove secrets absent from every possible secret format. | PASS |
| A3 | Environment misconfiguration | Production startup validation was incomplete and placeholder values could be configured. | Added production environment validation and placeholder rejection. | Config startup-validation test. | Missing live secrets fail safely. | Deployment environment variables must be set in Vercel. | PARTIAL |
| A4 | Authentication failures | Ingestion had bearer and cron authentication, but the campaign required independent verification. | Preserved timing-safe bearer comparisons and strict placeholder rejection. | Invalid, missing, placeholder, and valid bearer tests. | Unauthorized requests rejected. | Live cron identity should be verified in Vercel logs. | PARTIAL |
| A5 | Broken function-level authorization | Privileged ingestion was bearer-protected; RPC functions were restricted. | Preserved route restrictions and service-role-only RPC execution. | Ingestion auth suite. | PASS. | Live role grants should be reviewed in Supabase. | PARTIAL |
| A6 | Broken object-level authorization / IDOR | Feed events are public feed objects; no user-owned object mutation was found. | Kept event and summary access parameterized and restricted database writes to the service role. | Feed and repository tests. | PASS. | No live RLS policy proof. | PARTIAL |
| A7 | Excessive database privileges | Existing migrations grant service-role table access but no unnecessary application role usage was identified. | Preserved service-role-only writes and RPC grants; no migration history was altered. | Migration verification script and source review. | Repository migration verification available. | Live grants require Supabase account verification. | PARTIAL |
| A8 | Incorrect or missing Supabase RLS | RLS is enabled on application tables, but public policies were not demonstrated. | Preserved RLS enablement and service-role-only privileges; no new public policies were introduced. | Migration source review and Supabase migration verification. | PARTIAL: migration evidence exists. | Live policy and role behavior requires external validation. | PARTIAL |
| B1 | SQL injection | Supabase query methods and RPC parameters are parameterized. | No raw SQL interpolation was added; existing parameterized patterns remain. | Repository/feed tests and build checks. | PASS. | Live SQLi testing was intentionally not performed. | PASS |
| B2 | XSS | React text rendering is naturally escaped; no `dangerouslySetInnerHTML` or unsafe HTML rendering was found. | Preserved React-safe rendering and added CSP. | Source search and frontend tests. | PASS. | External source URLs remain untrusted and are separately scheme-validated. | PASS |
| B3 | CSRF | Cross-origin mutation requests lacked a stronger framework CSRF mechanism. | Added malformed/same-origin Origin rejection and retained strict bearer authentication for ingestion. | Origin and ingestion auth tests. | Cross-origin requests are rejected. | No cookie-based authenticated sessions require CSRF state. | PASS |
| B4 | SSRF | RSS parser fetched fixed source URLs but redirect destinations were not independently constrained. | Added HTTPS-only fixed-host redirects, redirect count bounds, timeout, and 2 MB response limit. | RSS cross-host redirect test. | PASS. | DNS rebinding can only be fully excluded with egress controls. | PARTIAL |
| B5 | Denial-of-service | API and provider operations had partial bounds but in-process rate limiting is instance-local. | Added bucket cleanup, strict input/schema limits, response limits, provider timeouts, and pagination bounds. | Jest rate-limit and 64 KB payload tests. | PASS for local controls. | Distributed rate limiting requires a shared Redis/KV deployment. | PARTIAL |
| B6 | Paid API abuse / cost exhaustion | Provider calls were unbounded by request-level global quotas. | Existing provider result bounds and retry controls remain; ingestion lock and route rate limits are in place. | Rate-limit and resilience tests. | PASS for repository controls. | Gemini/Helius/X quotas and alerts require provider account limits. | PARTIAL |
| B7 | Oversized requests/payloads | Ask had character limits but no explicit transport-level body size guard. | Added a 64 KB `Content-Length` guard and strict 2,000-character question limit. | Oversized Ask test. | Oversized body returns 413. | Chunked bodies without `Content-Length` still require proxy/platform limits. | PARTIAL |
| B8 | Brute-force / automated abuse | In-process route limits existed. | Preserved route limits and added bucket cleanup. | Retry-after test. | PASS locally. | Distributed abuse protection remains deployment-dependent. | PARTIAL |
| B9 | CORS misconfiguration | Origin checks were present but needed malformed/header verification. | Preserved same-origin enforcement and malformed-Origin rejection. | Malformed origin test. | PASS. | No explicit allowlist is used because same-origin behavior is intended. | PASS |
| B10 | Weak HTTP security headers | Headers lacked CSP and HSTS. | Added CSP, HSTS in production, frame, MIME, referrer, permissions, and opener headers. | Header test and production build. | PASS. | CSP uses `unsafe-inline` for Next.js compatibility; nonce CSP would be stronger. | PARTIAL |
| B11 | Insecure sessions/cookies | No authentication cookies or user sessions were found. | Not applicable; no cookie/session state was introduced. | Source review. | PASS. | External auth is not part of the current architecture. | N/A |
| B12 | Sensitive error disclosure | Routes generally returned generic messages, but provider errors could appear in reports. | Preserved generic API responses and secret-safe health output. | Auth/configuration/error tests. | PASS. | Provider diagnostic logs should be reviewed externally. | PARTIAL |
| C1 | Sensitive logging / diagnostics | Tests and diagnostics referenced secret variable names but did not print values. | Improved `.gitignore`; retained generic diagnostic errors and health dependency states. | Secret scan and source review. | No secret values found in build output. | Live logs and external diagnostic systems need review. | PARTIAL |
| C2 | Vulnerable dependencies / supply chain | Dependency audit reports high and moderate findings. | No forced major upgrades or `npm audit fix --force` were performed. | `npm audit --omit=dev` and full audit. | 15 production findings remain. | Package owners must assess compatible upgrades; the finding names include Jetstream/Atproto, minimatch, ts-morph, and Zod. | PARTIAL |
| C3 | Unsafe parsing / deserialization | RSS and provider JSON parsing existed; malformed responses needed bounded handling. | RSS uses UTF-8 fatal decoding and size bounds; provider JSON validation remains in source-specific parsers. | RSS/X/pipeline tests. | PASS. | Deserialization outside known source paths requires further fuzzing. | PARTIAL |
| C4 | Malicious RSS / third-party content | RSS and social content were stored and passed to AI as evidence. | Added RSS size/redirect limits and source data isolation, with React escaping. | RSS redirect test and frontend tests. | PASS. | HTML sanitization can be stricter if rich HTML is rendered in future. | PARTIAL |
| C5 | Prompt injection | Ask AI interpolated event and question text in the same prompt; ingestion and correlation prompts already marked data untrusted. | Added explicit untrusted source/question envelopes and instruction-ignore rules to Ask AI. | Existing Gemini/prompt tests plus source review. | Controlled prompt tests pass. | AI behavior remains probabilistic; no live provider test used. | PARTIAL |
| C6 | AI context / sensitive-data leakage | Ask used database event context and could receive instructions to disclose secrets. | Added untrusted evidence isolation and no-secret disclosure instructions. | Source review and Ask tests. | PASS locally. | Provider data-retention policies require account review. | PARTIAL |
| C7 | Replay, duplicate processing, acknowledgements | The ingestion pipeline and Bluesky worker had lock/deduplication behavior. | Preserved database dedupe, atomic persistence, cursor validation, and acknowledgement-after-processing behavior. | Pipeline/Bluesky replay tests. | 96-test suite passes. | Live cursor storage durability and lock expiry need deployment verification. | PARTIAL |
| C8 | Bluesky worker compromise/cursor tampering | Cursor file was JSON/version/seq validated and stored with atomic rename and `0600` temporary mode. | Preserved validation and atomic file replacement; removed `.data` from Git and ignored cursor JSON. | Bluesky suite. | PASS. | Persistent worker filesystem and cursor permissions need host verification. | PARTIAL |
| D1 | Deployment / infrastructure misconfiguration | Headers, `.env`, cron, and build configuration needed complete verification. | Added security headers and startup validation; preserved mock-mode separation and strong cron/ingestion secrets. | Build, config, auth, and health tests. | PASS repository checks. | Vercel secret manager, cron, production/debug, HTTPS, and HSTS require external verification. | PARTIAL |
| D2 | Missing monitoring / alerting / incident response | No application security alerting configuration was found. | Health endpoint retains dependency status without secrets or infrastructure details. | Health and build checks. | PASS for safe health output. | Account/deployment monitoring, alert routing, and incident runbooks require external setup. | PARTIAL |

## Secret exposure findings

- No private environment values were found in browser static bundles or production build files.
- Private variable names appear only in server-side build chunks, which is not a secret value disclosure.
- No common credential patterns or `.env` credential files were found in recorded Git history.
- Existing `.env.local` and backup files were not printed or copied into the report.
- Supabase publishable/service-role privilege distinctions must be confirmed in the Supabase dashboard. This campaign did not treat a public key as a service secret.

## Supabase findings

- RLS is enabled on application tables in migrations.
- The service role is granted direct table access and specific trusted RPC execution.
- Anonymous/authenticated execution of privileged ingestion/correlation RPC functions is revoked.
- No migration history was changed or production migration applied.
- Live policy behavior and actual role grants require dashboard verification.

## API findings

- `/api/feed`, `/api/ask`, `/api/ingest`, and `/api/health` retain separate headers and safe responses.
- `/api/ingest` rejects unauthorized, invalid, and placeholder bearer credentials.
- `/api/ask` enforces strict schemas and size limits.
- `/api/feed` bounds page and page size.
- `/api/health` reports only dependency configuration state and mode.

## Worker findings

- Bluesky cursor files use versioned JSON, safe integer sequence validation, atomic rename, and restrictive temporary-file mode.
- Worker acknowledgements occur after successful processing or intentional duplicate filtering.
- Retryable Gemini failures remain retryable; permanent failures are not acknowledged.

## Frontend findings

- No unsafe HTML rendering or secret-bearing client imports were found.
- External source links require `http` or `https` and use `noopener noreferrer`.
- Browser static bundles contain no private environment values.
- CSP, frame protection, HSTS in production, Referrer-Policy, Permissions-Policy, and opener policy are configured.

## Dependency findings

Production audit:

- 15 findings: 4 moderate, 11 high.
- Direct production findings include `@bsky/jetstream`, `@atproto/lex`, and transitive `zod`.

Full audit:

- 36 findings: 21 moderate, 15 high.

No major dependency upgrades or forced audit fixes were applied. Existing lockfile and compatibility were preserved.

## Regression test results

- `npm run test:ci`: 17 suites passed, 96 tests passed.
- `npx tsc --noEmit`: passed.
- `npm run lint`: passed.
- `npm run build`: passed.
- Security-specific tests added for:
  - oversized Ask payload rejection;
  - malformed origins;
  - rate-limit retry headers;
  - browser security headers;
  - production startup secret validation;
  - RSS cross-host redirect rejection;
  - ingestion bearer and cron authentication.

## External actions required

1. Confirm live Supabase RLS, role grants, and RPC execution privileges in the Supabase dashboard.
2. Confirm production secrets exist in Vercel and no placeholder credentials are active.
3. Confirm Vercel Cron sends `CRON_SECRET` and that ingestion rejects all other requests.
4. Add shared distributed rate limiting (Redis/KV) if instance-local limits are insufficient.
5. Add provider account quotas and alerting for Gemini, Helius, X, and RSS collection.
6. Configure production log alerting and an incident-response route.
7. Apply compatible dependency upgrades after compatibility testing; do not use forced upgrades.
8. Confirm persistent writable Bluesky cursor storage and backups.
9. If credentials were historically exposed, rotate them outside this repository only with authorization.

## Remaining risks and recommended next actions

- Instance-local rate limits do not protect all serverless instances equally.
- CSP remains compatible rather than nonce-based.
- Public AI output is probabilistic and cannot be treated as independently verified on-chain evidence.
- RSS redirects are restricted at the application layer; stronger DNS/egress controls should protect network infrastructure.
- Live dependency advisory details require package-owner-specific upgrade planning.
- Live provider and database behavior could not be validated without external credentials or authorized live infrastructure access.
