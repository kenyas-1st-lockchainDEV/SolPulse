import React, { useCallback, useState } from 'react';
import ReceiptDrawer from './ReceiptDrawer';
import AskModal from './AskModal';

interface FeedCardProps {
  event: {
    id: string;
    source_type?: 'helius' | 'rss' | 'x' | 'bluesky';
    event_type: string;
    block_time: string | null;
    source_url?: string | null;
    transaction_signature?: string | null;
    slot?: number | null;
    program_id?: string | null;
    relevance_score?: number | null;
    title?: string | null;
    description?: string | null;
    ai_analysis?: Record<string, unknown> | null;
    duplicate_of?: string | null;
    event_correlation_members?: Array<{
      event_correlations?: {
        headline?: string;
        relationship?: string;
        source_types?: string[];
      } | null;
    }> | null;
    summaries?: {
      headline: string;
      best_friend: string;
      hard_data: string;
      eli5: string;
    }[] | null;
  };
  vibe: 'best_friend' | 'hard_data' | 'eli5';
}

export default function FeedCard({ event, vibe }: FeedCardProps) {
  const [isReceiptOpen, setIsReceiptOpen] = useState(false);
  const [isAskOpen, setIsAskOpen] = useState(false);
  const closeReceipt = useCallback(() => setIsReceiptOpen(false), []);
  const closeAsk = useCallback(() => setIsAskOpen(false), []);
  const summary = event.summaries?.[0];
  const parsedDate = event.block_time ? new Date(event.block_time) : null;
  const eventDate = parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null;
  const modeLabels = {
    best_friend: 'Best Friend',
    hard_data: 'Hard Data',
    eli5: 'ELI5',
  };
  const relevanceScore = typeof event.relevance_score === 'number'
    ? event.relevance_score
    : typeof event.ai_analysis?.relevance_score === 'number'
    ? event.ai_analysis.relevance_score
    : typeof event.ai_analysis?.relevanceScore === 'number'
      ? event.ai_analysis.relevanceScore
      : null;
  const relevancePercent = relevanceScore !== null ? Math.round(relevanceScore * 100) : null;
  const headline = summary?.headline || event.title || 'Untitled Solana event';
  const interpretation = summary?.[vibe] || event.description || 'No interpretation was provided for this update.';

  return (
    <article className="flex min-h-[100dvh] w-full flex-col px-4 pb-28 pt-28 sm:px-6 sm:pb-24 lg:px-8">
      <ReceiptDrawer event={event} isOpen={isReceiptOpen} onClose={closeReceipt} />
      <AskModal eventId={event.id} isOpen={isAskOpen} onClose={closeAsk} />
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col">
        <header>
          <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] font-medium uppercase tracking-[0.14em] text-white/55">
            {event.source_type && (
              <span className="rounded-full border border-white/10 px-2 py-1">
                {event.source_type === 'helius' ? 'On-chain' : event.source_type.toUpperCase()}
              </span>
            )}
            <span>{event.event_type.replaceAll('_', ' ')}</span>
            {eventDate && (
              <>
                <span aria-hidden="true">·</span>
                <time dateTime={eventDate.toISOString()} title={eventDate.toLocaleString()}>
                  {eventDate.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}
                </time>
              </>
            )}
            {relevancePercent !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className={relevancePercent >= 85 ? 'text-emerald-300' : 'text-white/70'}>
                  {relevancePercent}% relevant
                </span>
              </>
            )}
          </div>
          {event.event_correlation_members?.map((member, index) => {
            const correlation = member.event_correlations;
            return correlation ? (
              <div key={`${correlation.headline || correlation.relationship || 'correlation'}-${index}`} className="mb-3 rounded-xl border border-cyan-400/20 bg-cyan-400/[0.07] px-3 py-2.5 text-xs leading-relaxed text-cyan-100">
                <span className="mr-1 font-bold text-cyan-300">Correlated</span>
                {correlation.relationship || 'related'}
                {correlation.headline ? ` · ${correlation.headline}` : ''}
              </div>
            ) : null;
          })}
          <h1 className="max-w-[18ch] text-balance text-[clamp(2rem,8vw,4.25rem)] font-semibold leading-[0.98] tracking-[-0.035em]">
            {headline}
          </h1>
        </header>

        <div className="flex flex-1 flex-col justify-center py-7 sm:py-10">
          <section className="rounded-2xl border border-white/10 bg-white/[0.035] p-5 sm:p-7" aria-label={`${modeLabels[vibe]} interpretation`}>
            <div className="mb-3 flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/45">AI interpretation</span>
              <span className="text-[10px] uppercase tracking-wider text-white/45">{modeLabels[vibe]}</span>
            </div>
            <p className="text-[clamp(1.05rem,3.8vw,1.35rem)] leading-[1.55] text-white/88">
              {interpretation}
            </p>
          </section>
        </div>

        <footer className="flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={() => setIsAskOpen(true)}
          className="min-h-12 flex-1 rounded-full bg-white px-5 text-sm font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          aria-label={`Ask AI about ${headline}`}
        >
          Ask AI
        </button>
        <button
          type="button"
          onClick={() => setIsReceiptOpen(true)}
          className="min-h-12 flex-1 rounded-full border border-white/20 px-5 text-sm font-semibold text-white hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          aria-label={`View receipt for ${headline}`}
        >
          View Receipt
        </button>
        </footer>
      </div>
    </article>
  );
}