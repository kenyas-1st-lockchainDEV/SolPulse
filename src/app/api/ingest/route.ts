import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { createMemoryPipelineDependencies, runIngestionPipeline } from '@/lib/ingestion/pipeline';
import { getConfiguredSecret } from '@/lib/security/secrets';
import { applySecurityHeaders, enforceRateLimit, rejectCrossOrigin } from '@/lib/security/http';

function matchesSecret(supplied: string, expected: string): boolean {
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expected);
  return suppliedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(suppliedBuffer, expectedBuffer);
}

export async function POST(req: NextRequest) {
  const originError = rejectCrossOrigin(req);
  if (originError) return originError;
  const rateLimitError = enforceRateLimit(req, 'ingest', 10);
  if (rateLimitError) return rateLimitError;
  const mockMode = process.env.SOLPULSE_MOCK_MODE === 'true';
  if (mockMode) {
    const dependencies = createMemoryPipelineDependencies();
    const report = await runIngestionPipeline({
      ...dependencies,
      runKey: 'mock-ingestion',
    });
    return applySecurityHeaders(NextResponse.json({ ...report, mode: 'mock' }));
  }
  const secret = getConfiguredSecret(process.env.INGESTION_SECRET);
  const cronSecret = getConfiguredSecret(process.env.CRON_SECRET);
  const authorization = req.headers.get('authorization') || '';
  const suppliedSecret = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : '';

  if (cronSecret && matchesSecret(suppliedSecret, cronSecret)) {
    try {
      const report = await runIngestionPipeline();
      return applySecurityHeaders(NextResponse.json(report, { status: report.status === 'failed' ? 503 : 200 }));
    } catch (error) {
      console.error('Scheduled ingestion failed:', error instanceof Error ? error.message : 'unknown');
      return NextResponse.json({ error: 'Scheduled ingestion failed.' }, { status: 500 });
    }
  }

  if (!secret && !cronSecret) {
    return applySecurityHeaders(NextResponse.json({
      error: 'Ingestion is not configured. Please contact the project administrator.',
    }, { status: 503 }));
  }

  if (!secret || !matchesSecret(suppliedSecret, secret)) {
    return applySecurityHeaders(NextResponse.json({
      error: 'This request is not authorized to start ingestion.',
    }, { status: 401 }));
  }

  try {
    const report = await runIngestionPipeline();
    return applySecurityHeaders(NextResponse.json(report, {
      status: report.status === 'failed' ? 503 : 200,
    }));
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Non-error value thrown';
    console.error('Ingestion request failed:', message);
    return NextResponse.json({
      error: 'The ingestion run could not be completed. Please try again later.',
    }, { status: 500 });
  }
}
