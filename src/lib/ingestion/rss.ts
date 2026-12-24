import 'server-only';

import Parser, { type Item } from 'rss-parser';
import type { NormalizedEvent } from '@/types';
import type { CollectionResult, ProviderError, SourceProvider } from '@/lib/providers/types';
import { withRetry } from '@/lib/providers/retry';

const parser = new Parser({ timeout: 15000 });
const MAX_RSS_BYTES = 2 * 1024 * 1024;
const MAX_RSS_REDIRECTS = 3;

export interface RSSSource {
  name: string;
  url: string;
}

export const VERIFIED_RSS_SOURCES: RSSSource[] = [
  { name: 'Solana Blog', url: 'https://solana.com/blog/rss.xml' },
  { name: 'Helius Blog', url: 'https://www.helius.dev/blog/rss.xml' },
  { name: 'Jito Blog', url: 'https://www.jito.network/blog/rss.xml' },
  { name: 'Jupiter Blog', url: 'https://station.jup.ag/blog/rss.xml' },
  { name: 'Metaplex Blog', url: 'https://www.metaplex.com/blog/rss.xml' },
];

function toIsoDate(value?: string): string | undefined {
  if (!value) return undefined;
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : undefined;
}

export function normalizeRSSItem(item: Item, source: RSSSource): NormalizedEvent {
  const description = item.contentSnippet ||
    (typeof item.content === 'string' ? item.content : undefined);

  return {
    source_type: 'rss',
    source_id: item.guid || item.link || undefined,
    event_type: 'ECOSYSTEM_NEWS',
    title: item.title || `Update from ${source.name}`,
    description,
    raw_data: { ...item },
    normalized_data: {
      publisher: source.name,
      author: item.creator,
      link: item.link,
      guid: item.guid,
      pubDate: item.pubDate,
      categories: item.categories || [],
    },
    source_url: item.link || undefined,
    block_time: toIsoDate(item.isoDate || item.pubDate),
    verification_status: 'verified',
  };
}

export async function fetchRSSFeed(source: RSSSource): Promise<NormalizedEvent[]> {
  let feed: Awaited<ReturnType<typeof parser.parseString>> | undefined;
  let currentUrl: URL;
  try {
    currentUrl = new URL(source.url);
  } catch {
    throw new Error(`The RSS source URL for ${source.name} is invalid.`);
  }

  const allowedHost = currentUrl.hostname.toLowerCase();
  try {
    for (let redirects = 0; redirects <= MAX_RSS_REDIRECTS; redirects++) {
      if (currentUrl.protocol !== 'https:' || currentUrl.hostname.toLowerCase() !== allowedHost) {
        throw new Error(`The RSS redirect for ${source.name} is not allowed.`);
      }
      const response = await fetch(currentUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
        headers: { accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.1' },
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new Error(`The RSS feed for ${source.name} returned an invalid redirect.`);
        if (redirects === MAX_RSS_REDIRECTS) {
          throw new Error(`The RSS feed for ${source.name} exceeded the redirect limit.`);
        }
        currentUrl = new URL(location, currentUrl);
        continue;
      }
      if (!response.ok) throw new Error(`The RSS feed for ${source.name} returned HTTP ${response.status}.`);
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (Number.isSafeInteger(contentLength) && contentLength > MAX_RSS_BYTES) {
        throw new Error(`The RSS feed for ${source.name} exceeded the size limit.`);
      }
      const bytes = await response.arrayBuffer();
      if (bytes.byteLength > MAX_RSS_BYTES) {
        throw new Error(`The RSS feed for ${source.name} exceeded the size limit.`);
      }
      feed = await parser.parseString(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      break;
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('The RSS')) throw error;
    throw new Error(`Could not fetch the RSS feed for ${source.name}.`);
  }

  if (!feed) throw new Error(`Could not parse the RSS feed for ${source.name}.`);
  return feed.items.map((item) => normalizeRSSItem(item, source));
}

export class RSSSourceProvider implements SourceProvider {
  readonly name = 'RSS';
  readonly sourceType = 'rss' as const;

  constructor(
    readonly enabled = true,
    private readonly sources: RSSSource[] = VERIFIED_RSS_SOURCES
  ) {}

  async collect(): Promise<CollectionResult> {
    const started = Date.now();
    const events: NormalizedEvent[] = [];
    let error: CollectionResult['error'];
    const errors: ProviderError[] = [];
    for (const source of this.sources) {
      try {
        const items = await withRetry(
          () => fetchRSSFeed(source),
          {
            timeout_ms: 15000,
            retries: 2,
            retry_base_ms: 500,
          }
        );
        events.push(...items.slice(0, 3));
      } catch (cause) {
        const providerError: ProviderError = {
          provider: this.name,
          message: cause instanceof Error ? cause.message : 'RSS collection failed.',
          code: `feed:${source.name}`,
          retryable: true,
        };
        errors.push(providerError);
        error = providerError;
      }
    }
    return {
      provider: this.name,
      source_type: 'rss',
      events,
      collected_count: events.length,
      error,
      errors,
      duration_ms: Date.now() - started,
    };
  }
}
