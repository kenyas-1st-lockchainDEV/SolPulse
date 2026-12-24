import React, { useCallback, useEffect, useRef, useState } from 'react';

interface ReceiptDrawerProps {
  event: {
    id: string;
    source_type?: 'helius' | 'rss' | 'x' | 'bluesky';
    event_type: string;
    block_time: string | null;
    source_url?: string | null;
    title?: string | null;
    description?: string | null;
    ai_analysis?: Record<string, unknown> | null;
    duplicate_of?: string | null;
    transaction_signature?: string | null;
    slot?: number | null;
    program_id?: string | null;
    summaries?: {
      headline: string;
      best_friend: string;
      hard_data: string;
      eli5: string;
    }[] | null;
  };
  isOpen: boolean;
  onClose: () => void;
}

export default function ReceiptDrawer({ event, isOpen, onClose }: ReceiptDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const [copyLabel, setCopyLabel] = useState('Copy');
  const handleClose = useCallback(() => {
    setCopyLabel('Copy');
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.requestAnimationFrame(() => closeRef.current?.focus());
    const handleKeyDown = (keyboardEvent: KeyboardEvent) => {
      if (keyboardEvent.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, handleClose]);

  if (!isOpen) return null;
  const isHelius = event.source_type === 'helius';
  const sourceLabel = event.source_type === 'x' || event.source_type === 'bluesky'
    ? `Original ${event.source_type === 'bluesky' ? 'Bluesky' : 'X'} Post`
    : event.source_type === 'rss'
      ? 'Original Article'
      : 'On-Chain Receipt';
  const sourceUrl = isHelius && event.transaction_signature
    ? `https://explorer.solana.com/tx/${event.transaction_signature}`
    : event.source_url;
  const safeSourceUrl = sourceUrl && /^https?:\/\//i.test(sourceUrl) ? sourceUrl : null;

  const copySignature = async () => {
    if (!event.transaction_signature) return;
    try {
      await navigator.clipboard.writeText(event.transaction_signature);
      setCopyLabel('Copied');
    } catch {
      setCopyLabel('Copy unavailable');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/80 backdrop-blur-sm"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="receipt-title"
        className="max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl border border-b-0 border-white/10 bg-zinc-950 p-5 shadow-2xl sm:ml-auto sm:h-[100dvh] sm:max-h-none sm:max-w-md sm:rounded-none sm:border-y-0 sm:border-r-0 sm:p-6"
      >
        <div className="mb-6 flex items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/45">Evidence</p>
            <h2 id="receipt-title" className="mt-1 text-xl font-semibold">{sourceLabel}</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={handleClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 text-xl text-white/60 hover:bg-white/10 hover:text-white"
            aria-label="Close receipt"
          >
            ×
          </button>
        </div>
        {isHelius ? (
          <dl className="divide-y divide-white/10 rounded-xl border border-white/10 text-sm">
            <div className="p-3">
              <dt className="mb-2 text-[10px] font-bold uppercase tracking-wider text-white/45">Signature</dt>
              <dd className="flex items-start gap-2">
                <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed text-white/85">
                  {event.transaction_signature || 'Not provided'}
                </code>
                {event.transaction_signature && (
                  <button
                    type="button"
                    onClick={() => void copySignature()}
                    className="min-h-9 shrink-0 rounded-lg border border-white/10 px-2.5 text-xs text-white/70 hover:bg-white/10"
                    aria-label="Copy transaction signature"
                  >
                    {copyLabel}
                  </button>
                )}
              </dd>
            </div>
            <div className="grid grid-cols-[5.5rem_1fr] gap-3 p-3">
              <dt className="text-white/45">Slot</dt>
              <dd className="break-words font-mono text-xs text-white/85">{event.slot !== null && event.slot !== undefined ? event.slot : 'Not provided'}</dd>
            </div>
            <div className="grid grid-cols-[5.5rem_1fr] gap-3 p-3">
              <dt className="text-white/45">Program</dt>
              <dd className="break-all font-mono text-xs text-white/85">{event.program_id || 'Not provided'}</dd>
            </div>
          </dl>
        ) : (
          <dl className="divide-y divide-white/10 rounded-xl border border-white/10 text-sm">
            <div className="grid grid-cols-[5.5rem_1fr] gap-3 p-3">
              <dt className="text-white/45">Source</dt>
              <dd className="text-white/85">{event.source_type ? event.source_type.toUpperCase() : 'Unknown'}</dd>
            </div>
            <div className="grid grid-cols-[5.5rem_1fr] gap-3 p-3">
              <dt className="text-white/45">Evidence</dt>
              <dd className="break-words text-xs leading-relaxed text-white/70">
                {safeSourceUrl ? 'An original source URL is available.' : 'No original source URL was provided.'}
              </dd>
            </div>
          </dl>
        )}
        {event.block_time && (
          <div className="mt-3 rounded-xl border border-white/10 p-3 text-sm">
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/45">Observed at</p>
            <time className="mt-1 block text-xs text-white/75" dateTime={event.block_time}>
              {new Date(event.block_time).toLocaleString()}
            </time>
          </div>
        )}
        {event.duplicate_of && (
          <p className="mt-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-3 text-xs leading-relaxed text-amber-200">
            Collapsed duplicate of canonical event <code className="break-all">{event.duplicate_of}</code>
          </p>
        )}
        {event.ai_analysis && (
          <div className="mt-4 rounded-xl border border-white/10 p-3 text-xs text-white/70">
            <p className="font-bold text-white/85">AI interpretation</p>
            <p className="mt-2 break-words leading-relaxed">
              {typeof event.ai_analysis.relevance_reason === 'string'
                ? event.ai_analysis.relevance_reason
                : 'Evidence-grounded interpretation'}
            </p>
          </div>
        )}
        {safeSourceUrl && (
          <a
            href={safeSourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 flex min-h-12 w-full items-center justify-center rounded-full bg-white px-5 text-sm font-bold text-black"
          >
            {isHelius ? 'View on Explorer' : 'Open Original Source'}
          </a>
        )}
      </aside>
    </div>
  );
}