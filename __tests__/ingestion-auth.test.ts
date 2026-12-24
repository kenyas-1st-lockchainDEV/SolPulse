import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/ingest/route';
import { createMemoryPipelineDependencies, runIngestionPipeline } from '../src/lib/ingestion/pipeline';

jest.mock('../src/lib/ingestion/pipeline', () => ({
  createMemoryPipelineDependencies: jest.fn(() => ({})),
  runIngestionPipeline: jest.fn().mockResolvedValue({
    status: 'success',
    errors: [],
  }),
}));

describe('/api/ingest authentication', () => {
  const previousSecret = process.env.INGESTION_SECRET;
  const previousCronSecret = process.env.CRON_SECRET;
  const previousMock = process.env.SOLPULSE_MOCK_MODE;

  beforeEach(() => {
    jest.mocked(createMemoryPipelineDependencies).mockClear();
    jest.mocked(runIngestionPipeline).mockClear();
  });

  afterEach(() => {
    if (previousSecret === undefined) delete process.env.INGESTION_SECRET;
    else process.env.INGESTION_SECRET = previousSecret;
    if (previousCronSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = previousCronSecret;
    if (previousMock === undefined) delete process.env.SOLPULSE_MOCK_MODE;
    else process.env.SOLPULSE_MOCK_MODE = previousMock;
  });

  it('rejects an invalid live bearer secret', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    process.env.INGESTION_SECRET = 'test-ingestion-secret';
    delete process.env.CRON_SECRET;
    const response = await POST(new NextRequest('http://localhost/api/ingest', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-secret' },
    }));
    expect(response.status).toBe(401);
    expect(runIngestionPipeline).not.toHaveBeenCalled();
  });

  it('uses memory dependencies only when server mock mode is enabled', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'true';
    const response = await POST(new NextRequest('http://localhost/api/ingest', {
      method: 'POST',
      headers: { 'x-solpulse-mock-mode': 'false' },
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: 'mock' });
    expect(createMemoryPipelineDependencies).toHaveBeenCalledTimes(1);
    expect(runIngestionPipeline).toHaveBeenCalledWith({ runKey: 'mock-ingestion' });
  });

  it('does not activate mock mode through a client header', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    process.env.INGESTION_SECRET = 'test-ingestion-secret';
    delete process.env.CRON_SECRET;
    const response = await POST(new NextRequest('http://localhost/api/ingest', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wrong-secret',
        'x-solpulse-mock-mode': 'true',
      },
    }));
    expect(response.status).toBe(401);
    expect(runIngestionPipeline).not.toHaveBeenCalled();
  });

  it('authenticates production cron requests with CRON_SECRET', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    process.env.CRON_SECRET = 'test-cron-secret';
    process.env.INGESTION_SECRET = 'other-ingestion-secret';

    const response = await POST(new NextRequest('http://localhost/api/ingest', {
      method: 'POST',
      headers: { Authorization: 'Bearer test-cron-secret' },
    }));

    expect(response.status).toBe(200);
    expect(runIngestionPipeline).toHaveBeenCalledTimes(1);
  });

  it('does not accept missing or placeholder secrets as cron credentials', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    process.env.CRON_SECRET = 'your_vercel_cron_secret';
    process.env.INGESTION_SECRET = 'placeholder';

    const response = await POST(new NextRequest('http://localhost/api/ingest', {
      method: 'POST',
      headers: { Authorization: 'Bearer your_vercel_cron_secret' },
    }));

    expect(response.status).toBe(503);
    expect(runIngestionPipeline).not.toHaveBeenCalled();
  });

  it('reports missing live credentials as server configuration errors', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    delete process.env.CRON_SECRET;
    delete process.env.INGESTION_SECRET;

    const response = await POST(new NextRequest('http://localhost/api/ingest', {
      method: 'POST',
    }));

    expect(response.status).toBe(503);
    expect(runIngestionPipeline).not.toHaveBeenCalled();
  });

  it('rejects same-length incorrect bearer secrets without throwing', async () => {
    process.env.SOLPULSE_MOCK_MODE = 'false';
    process.env.INGESTION_SECRET = 'test-secret-123';
    delete process.env.CRON_SECRET;

    const response = await POST(new NextRequest('http://localhost/api/ingest', {
      method: 'POST',
      headers: { Authorization: 'Bearer xxxx-secret-123' },
    }));

    expect(response.status).toBe(401);
    expect(runIngestionPipeline).not.toHaveBeenCalled();
  });
});
