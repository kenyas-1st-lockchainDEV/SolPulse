import type { AISummary } from '@/types';

export const MIN_RELEVANCE_SCORE = 0.55;

export function isEventRelevant(
  assessment: Pick<AISummary, 'is_relevant' | 'relevance_score'>,
  minimumScore = MIN_RELEVANCE_SCORE
): boolean {
  return assessment.is_relevant && assessment.relevance_score >= minimumScore;
}
