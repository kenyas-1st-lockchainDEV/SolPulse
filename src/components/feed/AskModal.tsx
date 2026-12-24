import React, { useCallback, useEffect, useRef, useState } from 'react';

interface AskModalProps {
  eventId: string;
  isOpen: boolean;
  onClose: () => void;
}

export default function AskModal({ eventId, isOpen, onClose }: AskModalProps) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const handleClose = useCallback(() => {
    setQuestion('');
    setAnswer('');
    setError('');
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.requestAnimationFrame(() => textareaRef.current?.focus());
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, handleClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setAnswer('');
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eventId, question }),
      });
      const data: unknown = await res.json();
      if (!res.ok) {
        const message = typeof data === 'object' && data !== null && 'error' in data
          ? typeof data.error === 'string' ? data.error : 'The AI answer could not be generated.'
          : 'The AI answer could not be generated.';
        setError(message);
        return;
      }
      if (typeof data === 'object' && data !== null && 'answer' in data && typeof data.answer === 'string') {
        setAnswer(data.answer);
      } else {
        setError('The AI response was incomplete.');
      }
    } catch {
      setError('Failed to reach Ask AI.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-6"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ask-ai-title"
        className="max-h-[min(88dvh,650px)] w-full overflow-y-auto rounded-t-3xl border border-b-0 border-white/10 bg-zinc-950 p-5 shadow-2xl sm:max-w-lg sm:rounded-3xl sm:border-b sm:p-6"
      >
        <div className="mb-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-300">Ask AI</p>
            <h2 id="ask-ai-title" className="mt-1 text-xl font-semibold">What do you want to know?</h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={handleClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-white/10 text-xl text-white/60 hover:bg-white/10 hover:text-white"
            aria-label="Close Ask AI"
          >
            ×
          </button>
        </div>
        <form onSubmit={handleSubmit} className="space-y-3">
          <label htmlFor="ask-ai-question" className="sr-only">Question about this feed item</label>
          <textarea
            ref={textareaRef}
            id="ask-ai-question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="What happened and why does it matter?"
            maxLength={2000}
            rows={3}
            className="w-full resize-none rounded-xl border border-white/10 bg-white/[0.05] px-3 py-3 text-base leading-relaxed outline-none placeholder:text-white/35 focus:border-white/30"
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] tabular-nums text-white/35">{question.length}/2000</span>
            <button
              type="submit"
              disabled={loading || question.trim().length === 0}
              className="min-h-11 rounded-full bg-white px-5 text-sm font-bold text-black disabled:cursor-not-allowed disabled:opacity-40"
            >
              {loading ? 'Thinking…' : 'Ask'}
            </button>
          </div>
        </form>
        {answer && (
          <div className="mt-5 rounded-xl border border-emerald-400/15 bg-emerald-400/[0.05] p-4">
            <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-emerald-300">Response</p>
            <p className="whitespace-pre-wrap break-words text-sm leading-[1.65] text-white/85">{answer}</p>
          </div>
        )}
        {error && (
          <p className="mt-4 rounded-xl border border-red-400/20 bg-red-400/[0.07] px-4 py-3 text-sm text-red-200" role="alert">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}