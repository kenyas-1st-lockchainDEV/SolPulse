import { NormalizedEventSchema, type NormalizedEvent } from '@/types';
import type { CollectionResult, SourceProvider } from '@/lib/providers/types';

export const BLUESKY_POST_COLLECTION = 'app.bsky.feed.post';

interface BlueskyCommitEvent {
  kind: 'commit';
  did: string;
  seq: number;
  time?: string;
  commit: {
    operation: 'create' | 'update' | 'delete';
    collection: string;
    rkey: string;
    rev: string;
    cid: string;
    record?: unknown;
  };
}

const SOLANA_CONTENT = /\bsolana\b|\$sol\b|\b(?:solscan|phantom|jupiter|raydium|orca|jito|marinade|kamino|drift protocol|tensor|metaplex|helius|firedancer|spl token|pump\.fun|bonk|solflare|backpack exchange|sanctum|wormhole|pyth network|switchboard|magic eden|debridge|meteora|openbook|marginfi|solana foundation|anchor framework)\b/i;
const TEXT_KEYS = new Set(['text', 'alt', 'title', 'description', 'name', 'tag']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectContextText(value: unknown, depth = 0, budget = { remaining: 100 }): string[] {
  if (depth > 5 || budget.remaining <= 0) return [];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectContextText(item, depth + 1, budget));
  }
  if (!isRecord(value)) return [];

  const text: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    budget.remaining--;
    if (TEXT_KEYS.has(key) && typeof child === 'string') {
      text.push(child);
    } else if (isRecord(child) || Array.isArray(child)) {
      text.push(...collectContextText(child, depth + 1, budget));
    }
    if (budget.remaining <= 0) break;
  }
  return text;
}

function validIsoDate(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : undefined;
}

export function normalizeBlueskyPost(input: unknown): NormalizedEvent | null {
  if (!isRecord(input) || input.kind !== 'commit' || !isRecord(input.commit)) return null;
  const event = input as unknown as BlueskyCommitEvent;
  const commit = event.commit;
  if (
    typeof event.did !== 'string' ||
    !/^did:[a-z0-9]+:[A-Za-z0-9._:%-]+$/.test(event.did) ||
    typeof event.seq !== 'number' ||
    !Number.isSafeInteger(event.seq) ||
    commit.collection !== BLUESKY_POST_COLLECTION ||
    (commit.operation !== 'create' && commit.operation !== 'update') ||
    typeof commit.rkey !== 'string' ||
    commit.rkey.length === 0 ||
    commit.rkey.includes('/')
  ) {
    return null;
  }

  const record = commit.record;
  if (
    !isRecord(record) ||
    record.$type !== BLUESKY_POST_COLLECTION ||
    typeof record.text !== 'string'
  ) return null;
  const postText = record.text;
  const uri = `at://${event.did}/${BLUESKY_POST_COLLECTION}/${commit.rkey}`;
  const contextText = collectContextText(record).join(' ').slice(0, 10000);
  const searchableText = `${postText} ${contextText}`.trim();
  const title = postText.trim() || contextText.trim() || `Bluesky post by ${event.did}`;
  const createdAt = validIsoDate(record.createdAt) || validIsoDate(event.time);
  const sourceUrl = `https://bsky.app/profile/${encodeURIComponent(event.did)}/post/${encodeURIComponent(commit.rkey)}`;

  return NormalizedEventSchema.parse({
    source_type: 'bluesky',
    source_id: uri,
    event_type: 'ECOSYSTEM_NEWS',
    title: title.slice(0, 120),
    description: postText,
    raw_data: {
      uri,
      did: event.did,
      seq: event.seq,
      time: event.time,
      operation: commit.operation,
      collection: commit.collection,
      rkey: commit.rkey,
      rev: commit.rev,
      cid: commit.cid,
      record,
    },
    normalized_data: {
      uri,
      author_did: event.did,
      record_key: commit.rkey,
      cid: commit.cid,
      rev: commit.rev,
      operation: commit.operation,
      created_at: createdAt,
      langs: Array.isArray(record.langs) ? record.langs : [],
      tags: Array.isArray(record.tags) ? record.tags : [],
      facets: record.facets,
      embed: record.embed,
      context_text: searchableText,
    },
    source_url: sourceUrl,
    block_time: createdAt,
    timestamp: validIsoDate(event.time),
    verification_status: 'unverified',
  });
}

export function isPotentiallySolanaRelated(event: NormalizedEvent): boolean {
  const context = event.normalized_data.context_text;
  return SOLANA_CONTENT.test(
    `${event.title || ''} ${event.description || ''} ${typeof context === 'string' ? context : ''}`
  );
}

export class BlueskyEventProvider implements SourceProvider {
  readonly name = 'Bluesky Jetstream';
  readonly sourceType = 'bluesky' as const;
  readonly enabled = true;

  constructor(private readonly event: NormalizedEvent) {}

  async collect(): Promise<CollectionResult> {
    return {
      provider: this.name,
      source_type: this.sourceType,
      events: [this.event],
      collected_count: 1,
      duration_ms: 0,
    };
  }
}
