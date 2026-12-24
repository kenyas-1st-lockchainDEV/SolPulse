import type { CollectionResult, SourceProvider } from './types';
import type { NormalizedEvent } from '@/types';

export const mockEvents: NormalizedEvent[] = [
  {
    source_type: 'helius',
    source_id: 'mock-helius-signature',
    event_type: 'DEX_SWAP',
    title: 'Jupiter mock swap',
    description: 'A deterministic fixture reports a SOL to USDC swap in the Jupiter program.',
    raw_data: { fixture: true },
    normalized_data: { program: 'Jupiter', in_asset: 'SOL', out_asset: 'USDC' },
    source_url: 'https://explorer.solana.com/tx/mock-helius-signature',
    transaction_signature: 'mock-helius-signature',
    slot: 123456,
    program_id: 'JUP6LkbZbjS1jKKccwgwsS1iUCsz3vyuCnyScyS88P',
    block_time: '2026-12-14T12:00:00.000Z',
    verification_status: 'verified',
  },
  {
    source_type: 'x',
    source_id: 'mock-x-post',
    event_type: 'ECOSYSTEM_NEWS',
    title: 'Jupiter ecosystem update',
    description: 'A deterministic social fixture discusses the Jupiter exchange ecosystem update.',
    raw_data: { fixture: true },
    normalized_data: { username: 'mock_builder', public_metrics: { like_count: 42 } },
    source_url: 'https://x.com/mock_builder/status/mock-x-post',
    block_time: '2026-12-14T12:05:00.000Z',
    verification_status: 'unverified',
  },
  {
    source_type: 'rss',
    source_id: 'mock-rss-item',
    event_type: 'ECOSYSTEM_NEWS',
    title: 'Jupiter announces a protocol update',
    description: 'A deterministic RSS fixture announces an update to the Jupiter protocol.',
    raw_data: { fixture: true },
    normalized_data: { publisher: 'Jupiter Blog' },
    source_url: 'https://station.jup.ag/blog/mock-update',
    block_time: '2026-12-14T12:10:00.000Z',
    verification_status: 'verified',
  },
];

export class MockSourceProvider implements SourceProvider {
  constructor(
    readonly name: string,
    readonly sourceType: 'helius' | 'x' | 'rss',
    readonly enabled = true,
    private readonly events: NormalizedEvent[] = mockEvents.filter((event) => event.source_type === sourceType)
  ) {}

  async collect(): Promise<CollectionResult> {
    const started = Date.now();
    await Promise.resolve();
    return {
      provider: this.name,
      source_type: this.sourceType,
      events: this.events.map((event) => ({ ...event, raw_data: { ...event.raw_data }, normalized_data: { ...event.normalized_data } })),
      collected_count: this.events.length,
      duration_ms: Date.now() - started,
    };
  }
}
