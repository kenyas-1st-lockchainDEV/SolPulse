import { NextRequest } from 'next/server';
import { enforceRateLimit, rejectCrossOrigin, securityHeaders } from '@/lib/security/http';

describe('HTTP security helpers', () => {
  it('rejects malformed origin headers safely', () => {
    const response = rejectCrossOrigin(new NextRequest('http://localhost/api/feed', {
      headers: { origin: 'not a URL' },
    }));
    expect(response?.status).toBe(403);
  });

  it('allows same-origin requests', () => {
    const response = rejectCrossOrigin(new NextRequest('http://localhost/api/feed', {
      headers: { origin: 'http://localhost' },
    }));
    expect(response).toBeNull();
  });

  it('returns a retry-after header when a route is rate limited', () => {
    const req = new NextRequest('http://localhost/api/test', {
      headers: { 'x-forwarded-for': '203.0.113.44' },
    });
    expect(enforceRateLimit(req, 'test-retry-header', 1)).toBeNull();
    const response = enforceRateLimit(req, 'test-retry-header', 1);
    expect(response?.status).toBe(429);
    expect(response?.headers.get('Retry-After')).toBeTruthy();
  });

  it('includes browser hardening and CSP headers', () => {
    const headers = securityHeaders();
    expect(headers['Content-Security-Policy']).toContain("default-src 'self'");
    expect(headers['Content-Security-Policy']).toContain("frame-ancestors 'none'");
    expect(headers['X-Frame-Options']).toBe('DENY');
  });
});
