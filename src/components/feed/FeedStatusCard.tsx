interface FeedStatusCardProps {
  kind: 'loading' | 'empty' | 'error';
  title: string;
  message: string;
  onRetry?: () => void;
}

export default function FeedStatusCard({ kind, title, message, onRetry }: FeedStatusCardProps) {
  const isError = kind === 'error';

  return (
    <section
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className="flex min-h-[100dvh] w-full items-center justify-center px-4 pb-28 pt-28"
    >
      <div className="w-full max-w-xl rounded-3xl border border-white/10 bg-white/[0.04] p-8 text-center shadow-2xl">
        {kind === 'loading' ? (
          <div
            aria-hidden="true"
            className="mx-auto mb-6 h-10 w-10 animate-spin rounded-full border-2 border-white/20 border-t-white"
          />
        ) : (
          <div
            aria-hidden="true"
            className={`mx-auto mb-6 flex h-10 w-10 items-center justify-center rounded-full text-sm font-bold ${
              isError ? 'bg-amber-400/10 text-amber-200' : 'bg-white/10 text-white/70'
            }`}
          >
            {isError ? '!' : '•'}
          </div>
        )}
        <h1 className="text-2xl font-semibold">{title}</h1>
        <p className="mx-auto mt-3 max-w-md leading-relaxed text-white/65">{message}</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-6 rounded-full bg-white px-5 py-2.5 font-medium text-black transition-colors hover:bg-white/85 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white"
          >
            {isError ? 'Try again' : 'Refresh feed'}
          </button>
        )}
      </div>
    </section>
  );
}
