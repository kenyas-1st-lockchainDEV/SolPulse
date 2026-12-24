import { NextRequest, NextResponse } from 'next/server';

const RATE_LIMIT_WINDOW_MS = 60_000;
const buckets = new Map<string, { count: number; resetAt: number }>();

export function securityHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      "font-src 'self'",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
      'upgrade-insecure-requests',
    ].join('; '),
  };
  if (process.env.NODE_ENV === 'production') {
    headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  }
  return headers;
}

export function applySecurityHeaders(response: NextResponse): NextResponse {
  for (const [name, value] of Object.entries(securityHeaders())) {
    response.headers.set(name, value);
  }
  return response;
}

export function safeJsonError(
  message: string,
  status: number,
  title = 'Request could not be completed'
): NextResponse {
  return applySecurityHeaders(NextResponse.json({
    error: { title, message },
  }, { status }));
}

export function rejectCrossOrigin(req: NextRequest): NextResponse | null {
  const origin = req.headers.get('origin');
  if (!origin) return null;
  const requestUrl = new URL(req.url);
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return safeJsonError('Cross-origin API requests are not allowed.', 403, 'Forbidden');
  }
  if (originUrl.origin === requestUrl.origin) return null;
  return safeJsonError('Cross-origin API requests are not allowed.', 403, 'Forbidden');
}

export function enforceRateLimit(
  req: NextRequest,
  route: string,
  limit: number
): NextResponse | null {
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const key = `${route}:${forwarded || 'unknown'}`;
  const now = Date.now();
  for (const [bucketKey, bucket] of buckets) {
    if (bucket.resetAt <= now) buckets.delete(bucketKey);
  }
  const current = buckets.get(key);

  if (!current || current.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return null;
  }
  if (current.count >= limit) {
    const response = safeJsonError(
      'Too many requests. Please wait before trying again.',
      429,
      'Rate limit reached'
    );
    response.headers.set('Retry-After', String(Math.max(1, Math.ceil((current.resetAt - now) / 1000))));
    return response;
  }
  current.count++;
  return null;
}
