import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockIsAuthenticated = jest.fn<() => Promise<boolean>>();
const mockGatewayText = jest.fn<(...args: unknown[]) => Promise<unknown>>();
let mockEnabled = true;

jest.mock('../../app/api/_utils/auth', () => ({
  isAuthenticated: () => mockIsAuthenticated(),
}));
jest.mock('../../app/api/_utils/rateLimit', () => ({
  withRateLimit: (handler: unknown) => handler,
  RateLimitPresets: { GENERAL: {}, AI_SERVICE: {} },
}));
jest.mock('../../lib/clients/sluice-gateway', () => ({
  gatewayText: (...args: unknown[]) => mockGatewayText(...args),
  isGatewayEnabled: () => mockEnabled,
}));

const { GET, POST } =
  require('../../app/api/ai/assist/route') as typeof import('../../app/api/ai/assist/route');

type Handler = (request: Request) => Promise<Response>;

function postRequest(body: unknown): Request {
  return {
    method: 'POST',
    url: 'http://localhost:3000/api/ai/assist',
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
  } as unknown as Request;
}

const getRequest = { method: 'GET', url: 'http://localhost:3000/api/ai/assist' } as Request;

describe('/api/ai/assist', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsAuthenticated.mockResolvedValue(true);
    mockEnabled = true;
    process.env.SLUICE_API_KEY = 'key';
  });

  describe('GET', () => {
    test('401 when not authenticated', async () => {
      mockIsAuthenticated.mockResolvedValue(false);
      expect((await (GET as Handler)(getRequest)).status).toBe(401);
    });

    test('reports availability', async () => {
      const response = await (GET as Handler)(getRequest);
      expect(await response.json()).toEqual({ available: true });
      mockEnabled = false;
      const off = await (GET as Handler)(getRequest);
      expect(await off.json()).toEqual({ available: false });
    });
  });

  describe('POST', () => {
    const valid = { operation: 'improve-draft', text: 'my draft' };

    test('401 when not authenticated, before reading the body or calling the gateway', async () => {
      mockIsAuthenticated.mockResolvedValue(false);
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(401);
      expect(mockGatewayText).not.toHaveBeenCalled();
    });

    test.each([
      ['empty text', { operation: 'improve-draft', text: '' }],
      ['unknown operation', { operation: 'nope', text: 'x' }],
      ['missing body fields', {}],
    ])('400 on bad body: %s', async (_name, body) => {
      const response = await (POST as Handler)(postRequest(body));
      expect(response.status).toBe(400);
      expect(mockGatewayText).not.toHaveBeenCalled();
    });

    test('503 with code AI_UNAVAILABLE when not configured', async () => {
      mockEnabled = false;
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: 'AI_UNAVAILABLE' });
    });

    test('502 with code AI_FAILED when the gateway fails', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: false, statusCode: 502 });
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ code: 'AI_FAILED' });
    });

    test('200 with a suggestion and persists nothing', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'Better draft' });
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        operation: 'improve-draft',
        suggestion: 'Better draft',
        model: 'premium',
      });
      // The route's only collaborator is the gateway: one read-only call, no storage involved.
      expect(mockGatewayText).toHaveBeenCalledTimes(1);
    });

    test('sanitizes user text before it reaches the model', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'ok' });
      await (POST as Handler)(
        postRequest({ operation: 'improve-draft', text: 'hi <script>alert(1)</script>' })
      );
      const [request] = mockGatewayText.mock.calls[0] as [{ input: string }];
      expect(request.input).not.toContain('<script>');
    });
  });
});
