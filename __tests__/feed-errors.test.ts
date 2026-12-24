import { getFeedFailure, getFeedResponseProblem } from '../src/lib/feed/errors';

describe('feed error messages', () => {
  it('explains missing database read permission without exposing the database code', () => {
    const failure = getFeedFailure({ code: '42501', message: 'permission denied for table events' });

    expect(failure.status).toBe(503);
    expect(failure.error.title).toBe('Feed access needs attention');
    expect(failure.error.message).not.toContain('42501');
    expect(failure.error.message).not.toContain('permission denied');
  });

  it('explains missing Supabase configuration in user-friendly language', () => {
    const failure = getFeedFailure(new Error('Supabase credentials missing'));

    expect(failure.status).toBe(503);
    expect(failure.error.title).toBe('Feed service is not configured');
  });

  it('explains when a database migration has not added a required column', () => {
    const failure = getFeedFailure({
      code: '42703',
      message: 'column events.duplicate_of does not exist',
    });

    expect(failure.status).toBe(503);
    expect(failure.error.title).toBe('Feed setup is incomplete');
    expect(failure.error.message).not.toContain('42703');
    expect(failure.error.message).not.toContain('duplicate_of');
  });

  it('does not expose unexpected server error details', () => {
    const failure = getFeedFailure(new Error('internal host and token details'));

    expect(failure.status).toBe(500);
    expect(failure.error.message).not.toContain('internal host');
  });

  it('uses the public error message from the API response', () => {
    const problem = getFeedResponseProblem({
      error: { title: 'Feed is unavailable', message: 'Please retry shortly.' },
    }, 503);

    expect(problem).toEqual({ title: 'Feed is unavailable', message: 'Please retry shortly.' });
  });

  it('provides a human-readable fallback for non-JSON server errors', () => {
    const problem = getFeedResponseProblem(null, 503);

    expect(problem.title).toBe('The feed is temporarily unavailable');
    expect(problem.message).not.toContain('503');
  });
});
