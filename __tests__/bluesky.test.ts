import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { EventBatch, RawEvent, SeqEvent } from '@bsky/jetstream';
import { BlueskyEventProvider, isPotentiallySolanaRelated, normalizeBlueskyPost } from '@/lib/ingestion/bluesky';
import {
  createBlueskyJetstreamConsumer,
  FileCursorStore,
  PermanentBlueskyProcessingError,
  RetryableGeminiProcessingError,
  runBlueskyJetstreamWorker,
} from '@/lib/ingestion/bluesky-worker';
import { runIngestionPipeline } from '@/lib/ingestion/pipeline';
import { MockIntelligenceProvider } from '@/lib/intelligence/mock';
import {
  MemoryCorrelationMemberRepository,
  MemoryCorrelationRepository,
  MemoryEventRepository,
  MemoryIngestionRunRepository,
} from '@/lib/repositories/memory';

type TestPostEvent = Extract<RawEvent, { kind: 'commit' }>;

function postEvent(
  seq: number,
  rkey = `post-${seq}`,
  text = 'Solana validator client update',
  extraRecord: Record<string, unknown> = {}
): TestPostEvent {
  return {
    kind: 'commit',
    did: 'did:plc:exampleauthor',
    seq,
    time: '2026-12-23T10:00:00.000Z',
    commit: {
      operation: 'create',
      collection: 'app.bsky.feed.post',
      rkey,
      rev: '3mabc',
      cid: 'bafyreiexample',
      record: {
        $type: 'app.bsky.feed.post',
        text,
        createdAt: '2026-12-23T09:59:00.000Z',
        ...extraRecord,
      },
    },
  } as TestPostEvent;
}

async function* batches(events: RawEvent[]): AsyncGenerator<EventBatch<RawEvent>> {
  for (const event of events) yield { events: [event], lastCursor: event.seq };
}

describe('Bluesky Jetstream ingestion', () => {
  it('normalizes post identity, provenance, and social metadata', () => {
    const event = normalizeBlueskyPost(postEvent(101));

    expect(event).toMatchObject({
      source_type: 'bluesky',
      source_id: 'at://did:plc:exampleauthor/app.bsky.feed.post/post-101',
      source_url: 'https://bsky.app/profile/did%3Aplc%3Aexampleauthor/post/post-101',
      block_time: '2026-12-23T09:59:00.000Z',
      verification_status: 'unverified',
    });
    expect(event?.raw_data).toMatchObject({
      did: 'did:plc:exampleauthor',
      seq: 101,
      record: { text: 'Solana validator client update' },
    });
  });

  it('keeps posts whose Solana context appears in embed text', () => {
    const post = postEvent(102, 'embed-post', '', {
      embed: { external: { title: 'Jupiter announces a Solana integration' } },
    });
    const event = normalizeBlueskyPost(post);

    expect(event).not.toBeNull();
    expect(isPotentiallySolanaRelated(event!)).toBe(true);
  });

  it('rejects malformed post commit shapes', () => {
    expect(normalizeBlueskyPost({ ...postEvent(103), commit: { operation: 'create' } })).toBeNull();
    expect(normalizeBlueskyPost(postEvent(104, undefined, '', { text: 23 }))).toBeNull();
  });

  it('recovers a saved v2 cursor and rejects corrupted cursor data', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'solpulse-bluesky-cursor-'));
    const cursorPath = path.join(directory, 'cursor.json');
    try {
      const cursor = new FileCursorStore(cursorPath);
      await expect(cursor.load()).resolves.toBeUndefined();
      await cursor.save(987654);
      await expect(new FileCursorStore(cursorPath).load()).resolves.toBe(987654);
      await expect(readFile(cursorPath, 'utf8')).resolves.toContain('"version":2');
      await writeFile(cursorPath, '{"version":1,"seq":10}');
      await expect(cursor.load()).rejects.toThrow('invalid v2 cursor');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('reconnects after a connection failure and resumes from the durable cursor', async () => {
    const controller = new AbortController();
    const cursor = {
      load: jest.fn().mockResolvedValue(500),
      save: jest.fn(),
    };
    const onError = jest.fn();
    const wait = jest.fn().mockResolvedValue(undefined);
    const connect = jest.fn()
      .mockRejectedValueOnce(new Error('socket refused'))
      .mockImplementationOnce(async (_consumer, store, signal, onReconnect) => {
        await expect(store.load()).resolves.toBe(500);
        onReconnect(new Error('socket closed'), 1);
        controller.abort();
        expect(signal.aborted).toBe(true);
      });

    await runBlueskyJetstreamWorker({
      cursor,
      signal: controller.signal,
      connect,
      onError,
      wait,
      retryBaseMs: 5,
    });

    expect(connect).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(5, controller.signal);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'socket refused' }),
      expect.objectContaining({ phase: 'connection', retryable: true })
    );
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'socket closed' }),
      expect.objectContaining({ phase: 'reconnect', retryable: true })
    );
  });

  it('deduplicates delivered AT URIs and acknowledges each commit once processed', async () => {
    const processEvent = jest.fn().mockResolvedValue(undefined);
    const consumer = createBlueskyJetstreamConsumer(processEvent);
    const ack = jest.fn();
    const duplicate = postEvent(200, 'same-rkey');

    await consumer.run(batches([duplicate, { ...duplicate, seq: 201 }]), {
      ack,
      signal: new AbortController().signal,
    });

    expect(processEvent).toHaveBeenCalledTimes(1);
    expect(ack).toHaveBeenCalledTimes(2);
  });

  it('does not acknowledge malformed posts that cannot be ingested', async () => {
    const onError = jest.fn();
    const processEvent = jest.fn();
    const consumer = createBlueskyJetstreamConsumer(processEvent, onError);
    const ack = jest.fn();
    const malformed = postEvent(300, undefined, '', { text: 42 });

    await expect(consumer.run(batches([malformed]), {
      ack,
      signal: new AbortController().signal,
    })).rejects.toThrow('Jetstream delivered a malformed Bluesky post commit.');

    expect(processEvent).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Jetstream delivered a malformed Bluesky post commit.' }),
      expect.objectContaining({ phase: 'post', seq: 300, retryable: false })
    );
    expect(ack).not.toHaveBeenCalled();
  });

  it('does not acknowledge a post when persistence fails so Jetstream can replay it', async () => {
    const persistenceError = new Error('Supabase temporarily unavailable');
    const onError = jest.fn();
    const processEvent = jest.fn().mockRejectedValue(persistenceError);
    const consumer = createBlueskyJetstreamConsumer(processEvent, onError);
    const ack = jest.fn();
    const event = postEvent(350);

    await expect(consumer.run(batches([event]), {
      ack,
      signal: new AbortController().signal,
    })).rejects.toBe(persistenceError);

    expect(processEvent).toHaveBeenCalledTimes(1);
    expect(ack).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      persistenceError,
      expect.objectContaining({
        phase: 'post',
        seq: 350,
        uri: 'at://did:plc:exampleauthor/app.bsky.feed.post/post-350',
        retryable: true,
      })
    );
  });

  it('keeps a failed post below the acknowledged cursor watermark', async () => {
    const consumer = createBlueskyJetstreamConsumer(
      jest.fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('Supabase temporarily unavailable')),
      jest.fn()
    );
    let durableCursor = 350;
    const ack = jest.fn((event: SeqEvent) => {
      durableCursor = event.seq;
    });

    await expect(consumer.run(batches([postEvent(351), postEvent(352)]), {
      ack,
      signal: new AbortController().signal,
    })).rejects.toThrow('Supabase temporarily unavailable');

    expect(ack).toHaveBeenCalledTimes(1);
    expect(durableCursor).toBe(351);
  });

  it('retries transient Gemini failures on the same stream without reconnecting Jetstream', async () => {
    const controller = new AbortController();
    const onError = jest.fn();
    const wait = jest.fn().mockResolvedValue(undefined);
    const processEvent = jest.fn()
      .mockRejectedValueOnce(new RetryableGeminiProcessingError('Gemini generation failed (HTTP 503).'))
      .mockResolvedValueOnce(undefined);
    const ack = jest.fn();
    const connect = jest.fn(async (consumer) => {
      await consumer.run(batches([postEvent(360)]), {
        ack,
        signal: controller.signal,
      });
      controller.abort();
    });

    await runBlueskyJetstreamWorker({
      cursor: { load: jest.fn(), save: jest.fn() },
      signal: controller.signal,
      connect,
      onError,
      processEvent,
      wait,
      retryBaseMs: 100,
      retryMaxMs: 1000,
    });

    expect(connect).toHaveBeenCalledTimes(1);
    expect(processEvent).toHaveBeenCalledTimes(2);
    expect(ack).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith(expect.any(Number), controller.signal);
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Gemini generation failed (HTTP 503).' }),
      expect.objectContaining({ phase: 'post', retryable: true })
    );
  });

  it('stops on a permanent Gemini configuration error without acknowledging the post', async () => {
    const controller = new AbortController();
    const cursor = { load: jest.fn(), save: jest.fn() };
    const ack = jest.fn();
    const wait = jest.fn().mockResolvedValue(undefined);
    const connect = jest.fn(async (consumer) => {
      await consumer.run(batches([postEvent(375)]), {
        ack,
        signal: controller.signal,
      });
    });
    const onError = jest.fn();

    await expect(runBlueskyJetstreamWorker({
      cursor,
      signal: controller.signal,
      connect,
      wait,
      onError,
      processEvent: async () => {
        throw new PermanentBlueskyProcessingError('Gemini generation failed (HTTP 404).');
      },
    })).rejects.toThrow('Gemini generation failed (HTTP 404).');

    expect(connect).toHaveBeenCalledTimes(1);
    expect(wait).not.toHaveBeenCalled();
    expect(ack).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Gemini generation failed (HTTP 404).' }),
      expect.objectContaining({ phase: 'post', retryable: false })
    );
  });

  it('persists Bluesky posts through the existing ingestion pipeline and repository contract', async () => {
    const event = normalizeBlueskyPost(postEvent(400));
    expect(event).not.toBeNull();
    const events = new MemoryEventRepository();
    const runs = new MemoryIngestionRunRepository();
    const members = new MemoryCorrelationMemberRepository();
    const correlations = new MemoryCorrelationRepository(events, members);

    const report = await runIngestionPipeline({
      providers: [new BlueskyEventProvider(event!)],
      intelligence: new MockIntelligenceProvider(),
      events,
      runs,
      correlations,
      correlationMembers: members,
      runKey: 'bluesky-persistence-test',
    });

    expect(report.status).toBe('success');
    expect(report.processing_counts.bluesky).toBe(1);
    expect(report.x_posts_processed).toBe(0);
    expect([...events.events.values()][0]).toMatchObject({
      source_type: 'bluesky',
      source_id: 'at://did:plc:exampleauthor/app.bsky.feed.post/post-400',
    });
  });
});
