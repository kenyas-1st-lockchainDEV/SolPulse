import { NextRequest, NextResponse } from 'next/server';
import { applySecurityHeaders, enforceRateLimit, rejectCrossOrigin } from '@/lib/security/http';
import { getConfiguredSecret } from '@/lib/security/secrets';

export function GET(req: NextRequest = new NextRequest('http://localhost/api/health')) {
  const originError = rejectCrossOrigin(req);
  if (originError) return originError;
  const rateLimitError = enforceRateLimit(req, 'health', 300);
  if (rateLimitError) return rateLimitError;
  const mockMode = process.env.SOLPULSE_MOCK_MODE === 'true';
  const supabaseUrl = getConfiguredSecret(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const supabaseKey = getConfiguredSecret(process.env.SUPABASE_SERVICE_ROLE_KEY);

  return applySecurityHeaders(NextResponse.json({
    status: 'ok',
    mode: mockMode ? 'mock' : 'live',
    dependencies: {
      supabase: supabaseUrl && supabaseKey ? 'configured' : 'missing',
      helius: getConfiguredSecret(process.env.HELIUS_API_KEY) ? 'configured' : 'missing',
      x: getConfiguredSecret(process.env.X_BEARER_TOKEN) ? 'configured' : 'missing',
      bluesky: process.env.BLUESKY_ENABLED === 'true' ? 'enabled' : 'disabled',
      rss: process.env.RSS_ENABLED !== 'false' ? 'enabled' : 'disabled',
      gemini: getConfiguredSecret(process.env.GEMINI_API_KEY) ? 'configured' : 'missing',
    },
  }));
}
