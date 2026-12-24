'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import FeedCard from '@/components/feed/FeedCard';
import FeedStatusCard from '@/components/feed/FeedStatusCard';
import VibeSwitcher from '@/components/feed/VibeSwitcher';
import DisclaimerBanner from '@/components/feed/DisclaimerBanner';
import { FeedProblem, getFeedResponseProblem } from '@/lib/feed/errors';

interface FeedEvent {
  id: string;
  source_type?: 'helius' | 'rss' | 'x' | 'bluesky';
  event_type: string;
  block_time: string | null;
  source_url?: string | null;
  transaction_signature?: string | null;
  slot?: number | null;
  program_id?: string | null;
  relevance_score?: number | null;
  ai_analysis?: Record<string, unknown> | null;
  duplicate_of?: string | null;
  event_correlation_members?: Array<{
    event_correlations?: {
      headline?: string;
      relationship?: string;
      source_types?: string[];
    } | null;
  }> | null;
  title?: string | null;
  description?: string | null;
  summaries?: {
    headline: string;
    best_friend: string;
    hard_data: string;
    eli5: string;
  }[] | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isFeedEvent(value: unknown): value is FeedEvent {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || typeof value.event_type !== 'string') return false;
  if (value.source_type !== undefined &&
    value.source_type !== null &&
    !['helius', 'rss', 'x', 'bluesky'].includes(String(value.source_type))) return false;
  if (value.block_time !== null && typeof value.block_time !== 'string') return false;
  if (value.title !== undefined && value.title !== null && typeof value.title !== 'string') return false;
  if (value.description !== undefined && value.description !== null && typeof value.description !== 'string') return false;

  if (value.summaries === undefined || value.summaries === null) return true;
  return Array.isArray(value.summaries) && value.summaries.every((summary) =>
    isRecord(summary) &&
    typeof summary.headline === 'string' &&
    typeof summary.best_friend === 'string' &&
    typeof summary.hard_data === 'string' &&
    typeof summary.eli5 === 'string'
  );
}

function isFeedResponse(value: unknown): value is {
  data: FeedEvent[];
  pagination?: { total_pages?: number };
} {
  return isRecord(value) && Array.isArray(value.data) && value.data.every(isFeedEvent);
}

export default function Home() {
  const [events, setEvents] = useState<FeedEvent[]>([]);
  const [vibe, setVibe] = useState<'best_friend' | 'hard_data' | 'eli5'>('best_friend');
  const [source, setSource] = useState<'all' | 'helius' | 'rss' | 'x' | 'bluesky'>('all');
  const [category, setCategory] = useState('all');
  const [relevance, setRelevance] = useState<'all' | 'relevant' | 'high'>('all');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [feedError, setFeedError] = useState<FeedProblem | null>(null);
  const requestId = useRef(0);
  const activeRequest = useRef<AbortController | null>(null);

  const loadFeed = useCallback(async () => {
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    const currentRequestId = ++requestId.current;
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 60000);

    setLoading(true);
    setFeedError(null);

    try {
      const params = new URLSearchParams();
      if (source !== 'all') params.set('source', source);
      if (category !== 'all') params.set('category', category);
      if (relevance !== 'all') params.set('relevance', relevance);
      params.set('page', String(page));
      params.set('limit', '10');
      const query = params.size > 0 ? `?${params.toString()}` : '';
      const response = await fetch(`/api/feed${query}`, { signal: controller.signal });
      const payload: unknown = await response.json().catch(() => null);

      if (currentRequestId !== requestId.current) return;

      if (!response.ok) {
        setFeedError(getFeedResponseProblem(payload, response.status));
        return;
      }

      if (!isFeedResponse(payload)) {
        setFeedError({
          title: 'The feed response was incomplete',
          message: 'The feed service returned data in an unexpected format. Please try again.',
        });
        return;
      }

      setEvents(payload.data);
      if (isRecord(payload) && isRecord(payload.pagination) &&
        typeof payload.pagination.total_pages === 'number') {
        setTotalPages(payload.pagination.total_pages);
      }
    } catch {
      if (currentRequestId !== requestId.current) return;
      setFeedError(timedOut
        ? {
          title: 'Loading is taking too long',
          message: 'The feed has not responded yet. Please try again in a moment.',
        }
        : {
          title: 'Can’t reach the feed',
          message: 'Check your internet connection and try again.',
        });
    } finally {
      window.clearTimeout(timeoutId);
      if (currentRequestId === requestId.current) setLoading(false);
    }
  }, [source, category, relevance, page]);

  useEffect(() => {
    const initialLoad = window.setTimeout(() => {
      void loadFeed();
    }, 0);

    return () => {
      window.clearTimeout(initialLoad);
      requestId.current += 1;
      activeRequest.current?.abort();
    };
  }, [loadFeed]);

  return (
    <main className="h-[100dvh] overflow-x-hidden overflow-y-auto overscroll-y-contain">
      <div className="fixed left-3 top-3 z-[60] flex h-11 items-center rounded-full border border-white/10 bg-black/75 px-3 backdrop-blur-md sm:left-6 sm:top-5">
        <span className="text-sm font-bold tracking-tight">SolPulse</span>
        <span className="ml-2 h-1.5 w-1.5 rounded-full bg-emerald-400" aria-label="Live feed" />
      </div>
      <VibeSwitcher activeVibe={vibe} onChange={setVibe} />
      {process.env.NEXT_PUBLIC_SOLPULSE_MOCK_MODE === 'true' && (
        <div className="fixed left-3 top-[4.25rem] z-50 rounded-full bg-amber-400 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-black">
          MOCK / DEMO MODE
        </div>
      )}
      <div className="fixed left-0 right-0 top-[3.75rem] z-50 border-b border-white/10 bg-black/80 px-3 pb-2 pt-1 backdrop-blur-md sm:left-1/2 sm:right-auto sm:w-[min(680px,calc(100%-12rem))] sm:-translate-x-1/2 sm:px-2">
        <div className="scrollbar-none flex gap-1 overflow-x-auto" role="toolbar" aria-label="Source filter">
          {(['all', 'helius', 'rss', 'x', 'bluesky'] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => { setSource(option); setPage(1); }}
              aria-pressed={source === option}
              className={`min-h-9 shrink-0 rounded-full px-3 text-xs font-medium capitalize ${
                source === option ? 'bg-white text-black' : 'text-white/65 hover:bg-white/10 hover:text-white'
              }`}
            >
              {option === 'all' ? 'All sources' : option === 'helius' ? 'On-chain' : option}
            </button>
          ))}
        </div>
      </div>
      <div className="fixed bottom-3 left-3 right-3 z-50 flex gap-2 sm:left-1/2 sm:right-auto sm:w-auto sm:-translate-x-1/2">
        <label className="min-w-0 flex-1 rounded-full border border-white/10 bg-black/85 px-3 backdrop-blur-md sm:flex-none">
          <span className="sr-only">Filter by event category</span>
          <select
            value={category}
            onChange={(event) => { setCategory(event.target.value); setPage(1); }}
            className="h-11 w-full min-w-0 bg-transparent text-xs text-white outline-none sm:w-36"
            aria-label="Filter by event category"
          >
            <option value="all">All categories</option>
            <option value="DEX_SWAP">DEX Swap</option>
            <option value="DEFI_ACTIVITY">DeFi</option>
            <option value="TOKEN_MINT">Token Mint</option>
            <option value="PROTOCOL_INTERACTION">Protocol</option>
            <option value="MAJOR_TRANSFER">Major Transfer</option>
            <option value="PROGRAM_DEPLOYMENT">Deployment</option>
            <option value="INFRASTRUCTURE">Infrastructure</option>
            <option value="ECOSYSTEM_NEWS">Ecosystem News</option>
          </select>
        </label>
        <label className="shrink-0 rounded-full border border-white/10 bg-black/85 px-3 backdrop-blur-md">
          <span className="sr-only">Filter by relevance</span>
          <select
            value={relevance}
            onChange={(event) => {
              setRelevance(event.target.value as 'all' | 'relevant' | 'high');
              setPage(1);
            }}
            className="h-11 bg-transparent text-xs text-white outline-none sm:w-32"
            aria-label="Filter by relevance"
          >
            <option value="all">All relevance</option>
            <option value="relevant">Relevant</option>
            <option value="high">High relevance</option>
          </select>
        </label>
      </div>
      <div className="fixed bottom-[4.25rem] left-1/2 z-50 -translate-x-1/2">
        <DisclaimerBanner />
      </div>
      {totalPages > 1 && (
        <div className="fixed bottom-[7.25rem] left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/10 bg-black/85 p-1 backdrop-blur-md">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            className="min-h-9 rounded-full px-3 text-xs text-white disabled:opacity-35"
            aria-label="Previous page"
          >
            Prev
          </button>
          <span className="min-w-12 text-center text-xs tabular-nums text-white/70">{page}/{totalPages}</span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            className="min-h-9 rounded-full px-3 text-xs text-white disabled:opacity-35"
            aria-label="Next page"
          >
            Next
          </button>
        </div>
      )}
      {loading && (
        <FeedStatusCard
          kind="loading"
          title="Loading Solana updates"
          message="We’re checking for the latest activity and ecosystem news."
        />
      )}
      {!loading && feedError && (
        <FeedStatusCard
          kind="error"
          title={feedError.title}
          message={feedError.message}
          onRetry={() => void loadFeed()}
        />
      )}
      {!loading && !feedError && events.length === 0 && (
        <FeedStatusCard
          kind="empty"
          title="No updates yet"
          message="There are no feed items to show right now. Check back after new activity has been collected."
          onRetry={() => void loadFeed()}
        />
      )}
      {!loading && !feedError && events.map((event) => <FeedCard key={event.id} event={event} vibe={vibe} />)}
    </main>
  );
}
