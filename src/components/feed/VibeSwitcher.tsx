import React from 'react';

interface VibeSwitcherProps {
  activeVibe: 'best_friend' | 'hard_data' | 'eli5';
  onChange: (vibe: 'best_friend' | 'hard_data' | 'eli5') => void;
}

export default function VibeSwitcher({ activeVibe, onChange }: VibeSwitcherProps) {
  const vibes = [
    { id: 'best_friend', label: 'Best Friend' },
    { id: 'hard_data', label: 'Hard Data' },
    { id: 'eli5', label: 'ELI5' },
  ] as const;

  return (
    <div
      className="fixed right-3 top-3 z-[60] flex max-w-[calc(100%-7.5rem)] rounded-full border border-white/10 bg-black/75 p-1 backdrop-blur-md sm:right-6 sm:top-5"
      role="radiogroup"
      aria-label="Presentation mode"
    >
      {vibes.map((vibe) => (
        <button
          key={vibe.id}
          type="button"
          role="radio"
          aria-checked={activeVibe === vibe.id}
          onClick={() => onChange(vibe.id)}
          className={`min-h-9 shrink-0 px-2.5 text-[11px] font-medium rounded-full sm:px-3.5 sm:text-xs ${
            activeVibe === vibe.id ? 'bg-white text-black' : 'text-white/70 hover:text-white'
          }`}
        >
          {vibe.label}
        </button>
      ))}
    </div>
  );
}