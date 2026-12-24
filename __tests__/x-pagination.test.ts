import { fetchRecentXPosts } from '../src/lib/ingestion/x';

describe('X recent search pagination', () => {
  const previousToken = process.env.X_BEARER_TOKEN;
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    process.env.X_BEARER_TOKEN = 'test-x-token';
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
    if (previousToken === undefined) delete process.env.X_BEARER_TOKEN;
    else process.env.X_BEARER_TOKEN = previousToken;
  });

  it.each(Array.from({ length: 14 }, (_, index) => index + 11))(
    'requests valid page sizes and returns exactly %i results',
    async (maxResults) => {
      fetchMock.mockImplementation(async (input) => {
        const requestUrl = new URL(String(input));
        const pageNumber = Number(requestUrl.searchParams.get('pagination_token')?.replace('page-', '') || 1);
        const hasNext = pageNumber * 10 < maxResults;
        const posts = Array.from({ length: 10 }, (_, index) => ({
          id: `${pageNumber}-${index}`,
          text: `Post ${pageNumber}-${index}`,
        }));
        return new Response(JSON.stringify({
          data: posts,
          meta: hasNext ? { next_token: `page-${pageNumber + 1}` } : {},
        }), { status: 200 });
      });

      const posts = await fetchRecentXPosts(maxResults);

      expect(posts).toHaveLength(maxResults);
      expect(fetchMock).toHaveBeenCalledTimes(Math.ceil(maxResults / 10));
      for (let page = 0; page < fetchMock.mock.calls.length; page++) {
        const requestUrl = new URL(String(fetchMock.mock.calls[page][0]));
        const expectedRemaining = maxResults - page * 10;
        const requestedResults = Number(requestUrl.searchParams.get('max_results'));
        expect(requestedResults).toBe(Math.max(10, Math.min(100, expectedRemaining)));
        expect(requestedResults).toBeGreaterThanOrEqual(10);
        expect(requestedResults).toBeLessThanOrEqual(100);
      }
    }
  );

  it('stops cleanly when the response has no next-page token', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      data: [{ id: 'one', text: 'Post one' }],
      meta: {},
    }), { status: 200 }));

    await expect(fetchRecentXPosts(24)).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rejects repeated pagination tokens instead of looping', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ id: 'one', text: 'Post one' }],
        meta: { next_token: 'same-token' },
      }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        data: [{ id: 'two', text: 'Post two' }],
        meta: { next_token: 'same-token' },
      }), { status: 200 }));

    await expect(fetchRecentXPosts(25)).rejects.toThrow('repeated pagination token');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
