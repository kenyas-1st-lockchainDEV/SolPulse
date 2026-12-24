/** @jest-environment jsdom */

import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import FeedCard from '../src/components/feed/FeedCard';
import VibeSwitcher from '../src/components/feed/VibeSwitcher';
import FeedStatusCard from '../src/components/feed/FeedStatusCard';

const event = {
  id: 'event-1',
  source_type: 'helius' as const,
  event_type: 'DEX_SWAP',
  block_time: '2026-12-23T10:30:00.000Z',
  transaction_signature: '5abc123signature',
  slot: 123456,
  program_id: 'JUP6LkbZbjS1jKKwapdHNytd3',
  relevance_score: 0.92,
  source_url: 'https://example.com/evidence',
  title: 'Fallback headline',
  description: 'Fallback description',
  summaries: [{
    headline: 'Jupiter routed a Solana swap',
    best_friend: 'A Solana swap was executed.',
    hard_data: 'Signature 5abc123signature completed in slot 123456.',
    eli5: 'Someone traded tokens on Solana.',
  }],
};

describe('frontend feed components', () => {
  it('renders evidence, AI interpretation, and changes presentation modes', async () => {
    const user = userEvent.setup();
    function Harness() {
      const [vibe, setVibe] = React.useState<'best_friend' | 'hard_data' | 'eli5'>('best_friend');
      return (
        <>
          <VibeSwitcher activeVibe={vibe} onChange={setVibe} />
          <FeedCard event={event} vibe={vibe} />
        </>
      );
    }

    render(<Harness />);
    expect(screen.getByRole('heading', { name: 'Jupiter routed a Solana swap' })).toBeInTheDocument();
    expect(screen.getByText('A Solana swap was executed.')).toBeInTheDocument();

    await user.click(screen.getByRole('radio', { name: 'Hard Data' }));
    expect(screen.getByText('Signature 5abc123signature completed in slot 123456.')).toBeInTheDocument();
  });

  it('opens the Ask AI dialog and submits the selected event question', async () => {
    const user = userEvent.setup();
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ answer: 'The event shows a completed swap.' }),
    }) as jest.Mock;

    try {
      render(<FeedCard event={event} vibe="eli5" />);
      await user.click(screen.getByRole('button', { name: /ask ai about/i }));
      const question = screen.getByRole('textbox', { name: 'Question about this feed item' });
      await user.type(question, 'Why did this matter?');
      await user.click(screen.getByRole('button', { name: 'Ask' }));

      await waitFor(() => expect(global.fetch).toHaveBeenCalledWith('/api/ask', expect.objectContaining({
        method: 'POST',
      })));
      expect(screen.getByText('The event shows a completed swap.')).toBeInTheDocument();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('opens the receipt drawer with copyable evidence', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
    });

    render(<FeedCard event={event} vibe="best_friend" />);
    await user.click(screen.getByRole('button', { name: /view receipt/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('5abc123signature')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Copy transaction signature' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('5abc123signature');
  });

  it('supports Escape dismissal for the receipt drawer', () => {
    render(<FeedCard event={event} vibe="hard_data" />);
    fireEvent.click(screen.getByRole('button', { name: /view receipt/i }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('renders loading and error feed states with retry actions', () => {
    const retry = jest.fn();
    const { rerender } = render(
      <FeedStatusCard kind="loading" title="Loading" message="Checking updates." />,
    );
    expect(screen.getByRole('status')).toBeInTheDocument();

    rerender(
      <FeedStatusCard kind="error" title="Feed unavailable" message="Try again." onRetry={retry} />,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
