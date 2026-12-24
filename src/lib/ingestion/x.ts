import 'server-only';

import type { NormalizedEvent } from '@/types';
import type { CollectionResult, SourceProvider } from '@/lib/providers/types';
import { isRetryableResponseError, withRetry } from '@/lib/providers/retry';

const X_SEARCH_ENDPOINT = 'https://api.x.com/2/tweets/search/recent';
const DEFAULT_QUERY = 'solana -is:retweet lang:en';

export interface XPost {
  id: string;
  text: string;
  author_id?: string;
  created_at?: string;
  lang?: string;
  entities?: Record<string, unknown>;
  public_metrics?: Record<string, number>;
}

interface XUser {
  id: string;
  username?: string;
  name?: string;
  verified?: boolean;
}

interface XSearchResponse {
  data?: XPost[];
  includes?: { users?: XUser[] };
  meta?: { next_token?: string; result_count?: number };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getBearerToken(): string {
  const token = process.env.X_BEARER_TOKEN?.trim();
  if (!token || token.toLowerCase().startsWith('your_')) {
    throw new Error('X_BEARER_TOKEN is missing or still a placeholder.');
  }
  return token;
}

function toIsoDate(value?: string): string | undefined {
  if (!value) return undefined;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : undefined;
}

export function normalizeXPost(post: XPost, user?: XUser): NormalizedEvent {
  const username = user?.username;
  const sourceUrl = username
    ? `https://x.com/${encodeURIComponent(username)}/status/${encodeURIComponent(post.id)}`
    : `https://x.com/i/web/status/${encodeURIComponent(post.id)}`;
  const title = post.text.replace(/\s+/g, ' ').trim();

  return {
    source_type: 'x',
    source_id: post.id,
    event_type: 'ECOSYSTEM_NEWS',
    title: title.length > 120 ? `${title.slice(0, 117)}...` : title,
    description: post.text,
    raw_data: { post, author: user },
    normalized_data: {
      author_id: post.author_id,
      author_name: user?.name,
      username,
      verified_author: user?.verified,
      lang: post.lang,
      entities: post.entities,
      public_metrics: post.public_metrics,
    },
    source_url: sourceUrl,
    block_time: toIsoDate(post.created_at),
    verification_status: 'unverified',
  };
}

export async function fetchRecentXPosts(maxResults = 25): Promise<NormalizedEvent[]> {
  if (!Number.isSafeInteger(maxResults) || maxResults < 10 || maxResults > 100) {
    throw new Error('X search result limit must be between 10 and 100.');
  }

  const bearerToken = getBearerToken();
  const query = process.env.X_SEARCH_QUERY?.trim() || DEFAULT_QUERY;
  const posts: XPost[] = [];
  const users = new Map<string, XUser>();
  let nextToken: string | undefined;
  const seenTokens = new Set<string>();
  do {
    const url = new URL(X_SEARCH_ENDPOINT);
    url.searchParams.set('query', query);
    const remaining = maxResults - posts.length;
    url.searchParams.set('max_results', String(Math.max(10, Math.min(100, remaining))));
    url.searchParams.set('tweet.fields', 'author_id,created_at,entities,lang,public_metrics');
    url.searchParams.set('expansions', 'author_id');
    url.searchParams.set('user.fields', 'name,username,verified');
    if (nextToken) url.searchParams.set('pagination_token', nextToken);

    let response: Response;
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${bearerToken}` },
        signal: AbortSignal.timeout(15000),
      });
    } catch {
      throw new Error('Could not reach the X recent search API.');
    }
    if (!response.ok) {
      const remaining = response.headers.get('x-rate-limit-remaining');
      const reset = response.headers.get('x-rate-limit-reset');
      const detail = response.status === 429
        ? ` X rate limit remaining=${remaining || 'unknown'}, reset=${reset || 'unknown'}.`
        : '';
      throw new Error(`X recent search failed with HTTP ${response.status}.${detail}`);
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new Error('X recent search returned invalid JSON.');
    }
    if (!isRecord(payload)) throw new Error('X recent search returned an unexpected response.');
    const searchResponse = payload as XSearchResponse;
    if (searchResponse.data !== undefined && !Array.isArray(searchResponse.data)) {
      throw new Error('X recent search returned an invalid post list.');
    }
    for (const user of searchResponse.includes?.users || []) users.set(user.id, user);
    posts.push(...(searchResponse.data || []));
    const responseToken = searchResponse.meta?.next_token;
    if (posts.length < maxResults && typeof responseToken === 'string' && responseToken.length > 0) {
      if (seenTokens.has(responseToken)) {
        throw new Error('X recent search returned a repeated pagination token.');
      }
      seenTokens.add(responseToken);
      nextToken = responseToken;
    } else {
      nextToken = undefined;
    }
  } while (nextToken && posts.length < maxResults);

  return posts
    .slice(0, maxResults)
    .filter((post) => typeof post.id === 'string' && typeof post.text === 'string' && post.text.trim().length > 0)
    .map((post) => normalizeXPost(post, post.author_id ? users.get(post.author_id) : undefined));
}

export class XSourceProvider implements SourceProvider {
  readonly name = 'X';
  readonly sourceType = 'x' as const;

  constructor(
    readonly enabled = true,
    private readonly maxResults = 25
  ) {}

  async collect(): Promise<CollectionResult> {
    const started = Date.now();
    try {
      const events = await withRetry(
        () => fetchRecentXPosts(this.maxResults),
        {
          timeout_ms: 15000,
          retries: 2,
          retry_base_ms: 500,
          isRetryable: isRetryableResponseError,
        }
      );
      return {
        provider: this.name,
        source_type: 'x',
        events,
        collected_count: events.length,
        duration_ms: Date.now() - started,
      };
    } catch (cause) {
      return {
        provider: this.name,
        source_type: 'x',
        events: [],
        collected_count: 0,
        error: {
          provider: this.name,
          message: cause instanceof Error ? cause.message : 'X collection failed.',
          retryable: isRetryableResponseError(cause),
        },
        duration_ms: Date.now() - started,
      };
    }
  }
}
