import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/client';
import { getFeedFailure } from '@/lib/feed/errors';
import { EventCategorySchema } from '@/types';
import { memoryRepositories } from '@/lib/repositories/memory-store';
import type { FeedFilters } from '@/lib/repositories/types';
import { applySecurityHeaders, enforceRateLimit, rejectCrossOrigin } from '@/lib/security/http';

function invalidRequest(message: string) {
  return applySecurityHeaders(NextResponse.json({
    error: {
      title: 'Check the feed filters',
      message,
    },
  }, { status: 400 }));
}

export async function GET(req: NextRequest) {
  const originError = rejectCrossOrigin(req);
  if (originError) return originError;
  const rateLimitError = enforceRateLimit(req, 'feed', 120);
  if (rateLimitError) return rateLimitError;
  const { searchParams } = new URL(req.url);
  const rawPage = searchParams.get('page');
  const rawLimit = searchParams.get('limit');
  const category = searchParams.get('category');
  const source = searchParams.get('source');
  const relevanceRaw = searchParams.get('relevance');
  const page = rawPage === null ? 1 : Number(rawPage);
  const limit = rawLimit === null ? 10 : Number(rawLimit);

  if (!Number.isSafeInteger(page) || page < 1) {
    return invalidRequest('Page must be a positive whole number.');
  }

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return invalidRequest('Page size must be a whole number between 1 and 100.');
  }

  const start = (page - 1) * limit;
  const end = start + limit - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    return invalidRequest('The requested page is too large.');
  }

  const parsedCategory = category === null ? null : EventCategorySchema.safeParse(category);
  if (parsedCategory && !parsedCategory.success) {
    return invalidRequest('Choose a valid event category.');
  }
  if (source !== null && !['helius', 'rss', 'x', 'bluesky'].includes(source)) {
    return invalidRequest('Choose a valid source: helius, rss, x, or bluesky.');
  }
  if (relevanceRaw !== null && !['all', 'relevant', 'high'].includes(relevanceRaw)) {
    return invalidRequest('Choose a valid relevance filter.');
  }

  try {
    if (process.env.SOLPULSE_MOCK_MODE === 'true') {
      const filters: FeedFilters = {
        page,
        limit,
        sourceType: source ? source as 'helius' | 'rss' | 'x' | 'bluesky' : undefined,
        eventCategory: parsedCategory?.success ? parsedCategory.data : undefined,
        relevance: relevanceRaw === 'relevant' || relevanceRaw === 'high' ? relevanceRaw : 'all',
      };
      const result = await memoryRepositories.events.queryFeed(filters);
      return applySecurityHeaders(NextResponse.json({
        data: result.data,
        pagination: {
          page,
          limit,
          total: result.count,
          total_pages: Math.ceil(result.count / limit),
        },
        mode: 'mock',
      }));
    }
    let query = supabaseAdmin
      .from('events')
      .select('*, summaries(best_friend, hard_data, eli5, headline), event_correlation_members(correlation_id, event_correlations(correlation_key, headline, relationship, relevant_entities, source_types))', { count: 'exact' })
      .is('duplicate_of', null)
      .order('block_time', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false });

    query = query.range(start, end);

    if (parsedCategory?.success) {
      query = query.eq('event_type', parsedCategory.data);
    }
    if (source !== null) {
      query = query.eq('source_type', source);
    }
    if (relevanceRaw === 'relevant') {
      query = query.gte('relevance_score', 0.55);
    } else if (relevanceRaw === 'high') {
      query = query.gte('relevance_score', 0.85);
    }

    const { data, error, count } = await query;

    if (error) {
      const failure = getFeedFailure(error);
      console.error('Feed database query failed:', { code: error.code, message: error.message });
      return applySecurityHeaders(NextResponse.json({ error: failure.error }, { status: failure.status }));
    }

    return applySecurityHeaders(NextResponse.json({
      data,
      pagination: {
        page,
        limit,
        total: count || 0,
        total_pages: Math.ceil((count || 0) / limit),
      },
    }));
  } catch (error: unknown) {
    const failure = getFeedFailure(error);
    const message = error instanceof Error ? error.message : 'Non-error value thrown';
    console.error('Unexpected error in /api/feed:', message);
    return applySecurityHeaders(NextResponse.json({ error: failure.error }, { status: failure.status }));
  }
}