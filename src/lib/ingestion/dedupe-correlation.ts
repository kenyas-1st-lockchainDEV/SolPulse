import { createHash } from 'node:crypto';

const CORRELATION_WINDOW_MS = 72 * 60 * 60 * 1000;
const MAX_CORRELATION_GROUPS = 20;
const MAX_EVENTS_PER_GROUP = 8;
const GENERIC_ENTITIES = new Set([
  'crypto',
  'defi',
  'ecosystem',
  'network',
  'sol',
  'solana',
  'token',
]);

export interface StoredEventEvidence {
  event_id: string;
  source_type: string;
  event_type: string;
  title: string | null;
  description: string | null;
  source_reference: string | null;
  block_time: string | null;
  ai_analysis: unknown;
}

export interface CorrelationGroup {
  entity: string;
  events: (Omit<StoredEventEvidence, 'ai_analysis'> & { relevant_entities: string[] })[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeEntity(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

export function createContentHash(title?: string, description?: string): string | null {
  const content = `${title || ''} ${description || ''}`
    .normalize('NFKC')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  if (content.replace(/\s/g, '').length < 40) return null;
  return createHash('sha256').update(content).digest('hex');
}

export function buildCorrelationGroups(events: StoredEventEvidence[]): CorrelationGroup[] {
  const byEntity = new Map<string, StoredEventEvidence[]>();

  for (const event of events) {
    if (!event.block_time) continue;
    const time = Date.parse(event.block_time);
    if (!Number.isFinite(time)) continue;

    const analysis = isRecord(event.ai_analysis) ? event.ai_analysis : null;
    const entities = analysis?.relevant_entities;
    if (!Array.isArray(entities)) continue;

    for (const value of entities) {
      if (typeof value !== 'string') continue;
      const entity = normalizeEntity(value);
      if (!entity || entity.length < 3 || GENERIC_ENTITIES.has(entity)) continue;
      const group = byEntity.get(entity) || [];
      group.push(event);
      byEntity.set(entity, group);
    }
  }

  const groups: CorrelationGroup[] = [];
  for (const [entity, matchingEvents] of [...byEntity.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const sorted = matchingEvents
      .sort((a, b) => Date.parse(a.block_time || '') - Date.parse(b.block_time || ''))
      .filter((event, index, list) => list.findIndex((candidate) => candidate.event_id === event.event_id) === index);

    let window: StoredEventEvidence[] = [];
    for (const event of sorted) {
      const time = Date.parse(event.block_time || '');
      window = window.filter((candidate) => time - Date.parse(candidate.block_time || '') <= CORRELATION_WINDOW_MS);
      window.push(event);

      const uniqueSources = new Set(window.map((candidate) => candidate.source_type));
      if (uniqueSources.size < 2) continue;

      const selected = window.slice(-MAX_EVENTS_PER_GROUP);
      groups.push({
        entity,
        events: selected.map((event) => ({
          event_id: event.event_id,
          source_type: event.source_type,
          event_type: event.event_type,
          title: event.title,
          description: event.description,
          source_reference: event.source_reference,
          block_time: event.block_time,
          relevant_entities: [entity],
        })),
      });
      break;
    }

    if (groups.length >= MAX_CORRELATION_GROUPS) break;
  }

  return groups;
}

export function createCorrelationKey(entity: string, events: CorrelationGroup['events']): string {
  const earliestTimestamp = Math.min(...events.map((event) => Date.parse(event.block_time || '')));
  const windowBucket = Math.floor(earliestTimestamp / CORRELATION_WINDOW_MS);
  const normalizedEntity = normalizeEntity(entity);
  return createHash('sha256').update(`${normalizedEntity}:${windowBucket}`).digest('hex');
}
