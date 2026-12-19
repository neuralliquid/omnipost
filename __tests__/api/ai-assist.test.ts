import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockIsAuthenticated = jest.fn<() => Promise<boolean>>();
const mockGetCurrentUserId = jest.fn<() => Promise<string | null>>();
const mockGatewayText = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockCount = jest.fn<(userId: string) => Promise<number | null>>();
const mockRecord = jest.fn<(userId: string, evidence: unknown) => Promise<void>>();
let mockLimit = 50;
let mockEnabled = true;

jest.mock('../../app/api/_utils/auth', () => ({
  isAuthenticated: () => mockIsAuthenticated(),
  getCurrentUserId: () => mockGetCurrentUserId(),
}));
// No database: the cap and the audit write are collaborators the route tests drive directly.
jest.mock('../../lib/ai/usage', () => ({
  ...jest.requireActual<object>('../../lib/ai/usage'),
  dailyAssistLimit: () => mockLimit,
  countAssistsToday: (userId: string) => mockCount(userId),
  recordAssist: (userId: string, evidence: unknown) => mockRecord(userId, evidence),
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
    mockGetCurrentUserId.mockResolvedValue('user-1');
    mockCount.mockResolvedValue(0);
    mockRecord.mockResolvedValue(undefined);
    mockLimit = 50;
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

    test('401 when authenticated but no user id, without calling the gateway', async () => {
      mockGetCurrentUserId.mockResolvedValue(null);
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

    test('200 with a suggestion, remainingToday, and one audit row of hashes only', async () => {
      mockCount.mockResolvedValue(3);
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'Better draft' });
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        operation: 'improve-draft',
        suggestion: 'Better draft',
        model: 'premium',
        remainingToday: 46,
      });
      expect(mockGatewayText).toHaveBeenCalledTimes(1);
      expect(mockCount).toHaveBeenCalledWith('user-1');
      expect(mockRecord).toHaveBeenCalledTimes(1);
      const [userId, evidence] = mockRecord.mock.calls[0] as [string, Record<string, unknown>];
      expect(userId).toBe('user-1');
      expect(Object.keys(evidence).sort()).toEqual([
        'inputHash',
        'model',
        'operation',
        'outputHash',
      ]);
    });

    test('429 AI_DAILY_LIMIT at the cap, without calling the gateway or recording', async () => {
      mockLimit = 5;
      mockCount.mockResolvedValue(5);
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(429);
      const body = (await response.json()) as { code: string; message: string; error: string };
      expect(body.code).toBe('AI_DAILY_LIMIT');
      expect(body.message).toContain('5');
      expect(body.error).toBe(body.message);
      expect(mockGatewayText).not.toHaveBeenCalled();
      expect(mockRecord).not.toHaveBeenCalled();
    });

    test('one below the cap still runs and reports 0 remaining', async () => {
      mockLimit = 5;
      mockCount.mockResolvedValue(4);
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'ok' });
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(200);
      expect(((await response.json()) as { remainingToday: number }).remainingToday).toBe(0);
    });

    test('proceeds when the count is unknown, with remainingToday null', async () => {
      mockCount.mockResolvedValue(null);
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'ok' });
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(200);
      expect(((await response.json()) as { remainingToday: unknown }).remainingToday).toBeNull();
    });

    test('a failing audit write does not fail the request', async () => {
      mockRecord.mockRejectedValue(new Error('db down'));
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'ok' });
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(200);
    });

    test.each([
      ['budget_exceeded', 'AI_BUDGET_EXCEEDED'],
      ['rate_limited', 'AI_BUSY'],
    ])('429 with code %s -> %s, nothing recorded', async (reason, code) => {
      mockGatewayText.mockResolvedValueOnce({ success: false, statusCode: 400, reason });
      const response = await (POST as Handler)(postRequest(valid));
      expect(response.status).toBe(429);
      const body = (await response.json()) as { code: string; message: string; error: string };
      expect(body.code).toBe(code);
      expect(body.message).toBeTruthy();
      expect(body.error).toBe(body.message);
      expect(mockRecord).not.toHaveBeenCalled();
    });

    describe('in-flight requests count toward the daily cap', () => {
      // runAiAssist reaches the gateway on its first await chain; let microtasks drain until it does.
      async function untilGatewayCalls(n: number) {
        for (let i = 0; i < 50 && mockGatewayText.mock.calls.length < n; i++) {
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        expect(mockGatewayText).toHaveBeenCalledTimes(n);
      }

      test('a second request is refused while the first is still running, then released', async () => {
        mockCount.mockResolvedValue(49);
        let finishA!: (value: unknown) => void;
        mockGatewayText.mockImplementationOnce(() => new Promise(resolve => (finishA = resolve)));

        const a = (POST as Handler)(postRequest(valid));
        await untilGatewayCalls(1);

        const b = await (POST as Handler)(postRequest(valid));
        expect(b.status).toBe(429);
        expect(await b.json()).toMatchObject({ code: 'AI_DAILY_LIMIT' });
        expect(mockGatewayText).toHaveBeenCalledTimes(1);

        finishA({ success: true, data: 'ok' });
        expect((await a).status).toBe(200);

        // A settled, so the slot is free again once the count is below the cap.
        mockCount.mockResolvedValue(48);
        mockGatewayText.mockResolvedValueOnce({ success: true, data: 'ok' });
        expect((await (POST as Handler)(postRequest(valid))).status).toBe(200);
      });

      test('overlapping requests each reserve a slot, so both report 0 remaining at 48 used', async () => {
        mockCount.mockResolvedValue(48);
        const finish: Array<(value: unknown) => void> = [];
        mockGatewayText.mockImplementation(() => new Promise(resolve => finish.push(resolve)));

        const a = (POST as Handler)(postRequest(valid));
        await untilGatewayCalls(1);
        const b = (POST as Handler)(postRequest(valid));
        await untilGatewayCalls(2);

        finish[0]({ success: true, data: 'a' });
        finish[1]({ success: true, data: 'b' });
        const bodies = await Promise.all(
          [await a, await b].map(r => r.json() as Promise<{ remainingToday: number }>)
        );
        expect(bodies.map(body => body.remainingToday)).toEqual([0, 0]);
        mockGatewayText.mockReset();
      });

      test('a single request at 48 used reports 1 remaining', async () => {
        mockCount.mockResolvedValue(48);
        mockGatewayText.mockResolvedValueOnce({ success: true, data: 'ok' });
        const response = await (POST as Handler)(postRequest(valid));
        expect(((await response.json()) as { remainingToday: number }).remainingToday).toBe(1);
      });

      test('a request that throws releases its slot', async () => {
        mockCount.mockResolvedValue(49);
        mockGatewayText.mockRejectedValueOnce(new Error('boom'));
        expect((await (POST as Handler)(postRequest(valid))).status).toBeGreaterThanOrEqual(500);

        mockGatewayText.mockResolvedValueOnce({ success: true, data: 'ok' });
        expect((await (POST as Handler)(postRequest(valid))).status).toBe(200);
      });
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
