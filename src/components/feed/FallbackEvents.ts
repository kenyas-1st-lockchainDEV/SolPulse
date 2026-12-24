/**
 * DEVELOPMENT/DEMO FALLBACK EVENTS
 *
 * These events are NOT used in production feed.
 * They exist solely for:
 * - Local development when database is empty
 * - UI component testing and storybook
 * - Demo/staging environments without live data
 *
 * DO NOT wire these into the production /api/feed endpoint.
 * Production feed must always reflect real database state.
 *
 * IDs are prefixed with 'demo-' to prevent collision with real UUIDs.
 */
export const fallbackEvents = [
  {
    id: 'demo-1',
    source_type: 'helius',
    event_type: 'DEX_SWAP',
    title: 'Jupiter Aggregator Swap',
    description: 'Jupiter aggregates liquidity across multiple DEXs for optimal swap rates',
    raw_data: JSON.stringify({
      signature: 'demo-signature-123',
      slot: 12345678,
      program_id: 'JUPITER',
      block_time: '2026-12-10T22:00:00Z',
    }),
    normalized_data: {
      event_type: 'DEX_SWAP',
      token_in: 'SOL',
      token_out: 'USDC',
      amount_in: 10.5,
      amount_out: 2500,
    },
    source_url: 'https://jup.ag',
    verification_status: 'verified',
    created_at: '2026-12-10T22:00:00Z',
  },
  {
    id: 'demo-2',
    source_type: 'rss',
    event_type: 'NEWS',
    title: 'Solana Ecosystem Growth',
    description: 'Official Solana blog announces increased network usage',
    source_url: 'https://solana.com/blog',
    verification_status: 'verified',
    created_at: '2026-12-10T21:30:00Z',
  },
];
