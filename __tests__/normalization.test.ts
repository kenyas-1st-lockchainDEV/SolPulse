import { normalizeHeliusEvent, HeliusParsedTransaction } from '../src/lib/ingestion/helius';

describe('Helius Normalization', () => {
  const mockTx: HeliusParsedTransaction = {
    description: 'User swapped 1 SOL for 100 USDC',
    type: 'SWAP',
    source: 'JUPITER',
    fee: 5000,
    feePayer: 'wallet123',
    signature: 'sig123',
    slot: 123456,
    timestamp: 1639123456,
    tokenTransfers: [],
    nativeTransfers: [],
  };

  it('should correctly map SWAP type to DEX_SWAP category', () => {
    const normalized = normalizeHeliusEvent(mockTx);
    expect(normalized.event_type).toBe('DEX_SWAP');
  });

  it('should preserve the original signature and slot', () => {
    const normalized = normalizeHeliusEvent(mockTx);
    expect(normalized.transaction_signature).toBe('sig123');
    expect(normalized.slot).toBe(123456);
  });

  it('should format the block time as an ISO string', () => {
    const normalized = normalizeHeliusEvent(mockTx);
    expect(normalized.block_time).toBe(new Date(mockTx.timestamp * 1000).toISOString());
  });
});