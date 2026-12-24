import type { AISummary, Correlation, NormalizedEvent } from '@/types';
import type { CorrelationEvidence } from '@/lib/ingestion/gemini';

export interface IntelligenceProvider {
  readonly name: string;
  analyzeAndSummarize(event: NormalizedEvent): Promise<AISummary>;
  correlateEvidence(evidence: CorrelationEvidence[]): Promise<Correlation>;
}
