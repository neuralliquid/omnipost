import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockIsAuthenticated = jest.fn<() => Promise<boolean>>();
const mockGatewayText = jest.fn<(...args: unknown[]) => Promise<unknown>>();
let mockGatewayEnabled = true;
const mockPostAxios = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockLogEntry = jest.fn<(action: string, body?: unknown) => Promise<unknown>>();

jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockPostAxios(...args) },
}));
jest.mock('../../app/api/_utils/auth', () => ({
  isAuthenticated: () => mockIsAuthenticated(),
}));
jest.mock('../../app/api/_utils/audit', () => ({
  createLogEntry: (action: string, body?: unknown) => mockLogEntry(action, body),
  logToAuditTrail: async () => true,
}));
jest.mock('../../app/api/_utils/rateLimit', () => ({
  withRateLimit: (handler: unknown) => handler,
  RateLimitPresets: { GENERAL: {}, AI_SERVICE: {} },
}));
jest.mock('../../lib/clients/sluice-gateway', () => ({
  gatewayText: (...args: unknown[]) => mockGatewayText(...args),
  isGatewayEnabled: () => mockGatewayEnabled,
}));
// The shape the deployed data/feature-flags.json has: summarization is a plain boolean there.
jest.mock('../../lib/featureFlags', () => ({
  __esModule: true,
  default: { summarization: true, textParser: { enabled: true, implementation: 'openai' } },
}));

const summarize =
  require('../../app/api/summarize/route') as typeof import('../../app/api/summarize/route');
const parse = require('../../app/api/parse/route') as typeof import('../../app/api/parse/route');

type Handler = (request: Request) => Promise<Response>;

function request(method: string, body: unknown): Request {
  return {
    method,
    url: 'http://localhost:3000/api/text',
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  } as unknown as Request;
}

const routes: Array<[string, Handler, unknown]> = [
  ['/api/summarize', summarize.POST as Handler, { rawText: 'long text' }],
  ['/api/parse', parse.POST as Handler, { rawInput: '{"title":"Hello"}' }],
];

describe('text AI routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGatewayEnabled = true;
    mockIsAuthenticated.mockResolvedValue(true);
    mockLogEntry.mockResolvedValue({});
    process.env.SUMMARIZATION_API_URL = 'https://summaries.test';
    process.env.OPENAI_API_ENDPOINT = 'https://openai.test';
    delete process.env.APPROVAL_API_URL;
  });

  test('summarize returns the summary from Sluice', async () => {
    mockGatewayText.mockResolvedValueOnce({ success: true, data: 'Short.' });
    const response = await (summarize.POST as Handler)(request('POST', { rawText: 'long text' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ summary: 'Short.' });
    expect(mockPostAxios).not.toHaveBeenCalled();
  });

  test('parse returns the content from Sluice', async () => {
    mockGatewayText.mockResolvedValueOnce({ success: true, data: '{"title":"Hello"}' });
    const response = await (parse.POST as Handler)(
      request('POST', { rawInput: '{"title":"Hello"}' })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ title: 'Hello' });
    expect(mockPostAxios).not.toHaveBeenCalled();
  });

  test.each(routes)(
    '%s refuses a signed-out caller before calling Sluice',
    async (_, post, body) => {
      mockIsAuthenticated.mockResolvedValue(false);
      expect((await post(request('POST', body))).status).toBe(401);
      expect(mockGatewayText).not.toHaveBeenCalled();
    }
  );

  test.each(
    routes.flatMap(([path, post, body]) =>
      [
        [429, 429],
        [503, 502],
        [500, 502],
        [401, 502],
      ].map(([gateway, expected]) => [path, gateway, expected, post, body] as const)
    )
  )(
    '%s: a %i from Sluice becomes %i, calls nobody else and hides the gateway error',
    async (_, gateway, expected, post, body) => {
      mockGatewayText.mockResolvedValueOnce({
        success: false,
        error: 'internal gateway detail',
        statusCode: gateway,
      });
      const response = await post(request('POST', body));
      expect(response.status).toBe(expected);
      expect(JSON.stringify(await response.json())).not.toContain('internal gateway detail');
      expect(mockPostAxios).not.toHaveBeenCalled();
    }
  );

  test.each(routes)('%s: answers 503 when Sluice is not set up', async (_, post, body) => {
    mockGatewayEnabled = false;
    mockGatewayText.mockResolvedValueOnce({ success: false, error: 'nope', statusCode: 503 });
    expect((await post(request('POST', body))).status).toBe(503);
  });

  test('approving a summary sends it nowhere unless an address is set', async () => {
    const response = await (summarize.PUT as Handler)(request('PUT', { summary: 'Short.' }));
    expect(response.status).toBe(500);
    expect(mockPostAxios).not.toHaveBeenCalled();
  });
});
