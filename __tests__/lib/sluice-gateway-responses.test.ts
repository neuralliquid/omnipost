import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockFetch = jest.fn<(url: string, init?: RequestInit) => Promise<Response>>();
global.fetch = mockFetch as unknown as typeof fetch;

let mockFeatureFlags: Record<string, unknown> = { aiGateway: { enabled: true } };
jest.mock('../../lib/featureFlags', () => ({
  __esModule: true,
  get default() {
    return mockFeatureFlags;
  },
}));

// Required after jest.mock so the mocked feature flags are what the client sees.
const { extractResponsesText, gatewayCompletion, gatewayText } =
  require('../../lib/clients/sluice-gateway') as typeof import('../../lib/clients/sluice-gateway');

function okResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: new Headers(),
    json: async () => payload,
    text: async () => JSON.stringify(payload),
  } as unknown as Response;
}

function lastRequestBody(): Record<string, unknown> {
  const init = mockFetch.mock.calls.at(-1)?.[1];
  return JSON.parse(String(init?.body)) as Record<string, unknown>;
}

describe('extractResponsesText', () => {
  test('prefers a non-blank output_text', () => {
    expect(extractResponsesText({ output_text: 'Hello' })).toBe('Hello');
  });

  test('reads nested output content of type output_text or text and joins it', () => {
    expect(
      extractResponsesText({
        output: [
          { type: 'message', content: [{ type: 'output_text', text: 'Hello ' }] },
          { type: 'message', content: [{ type: 'text', text: 'world' }, { type: 'image' }] },
        ],
      })
    ).toBe('Hello world');
  });

  test('falls back to nested content when output_text is blank', () => {
    expect(
      extractResponsesText({
        output_text: '   ',
        output: [{ content: [{ type: 'output_text', text: 'nested' }] }],
      })
    ).toBe('nested');
  });

  test.each([null, undefined, 'text', 42, {}, { output: 'nope' as unknown }])(
    'returns empty string for junk input %p',
    junk => {
      // `output: 'nope'` is not iterable as items with content; it must not throw either.
      expect(() => extractResponsesText(junk)).not.toThrow();
      expect(extractResponsesText(junk)).toBe('');
    }
  );
});

describe('gatewayText / gatewayCompletion', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFeatureFlags = { aiGateway: { enabled: true } };
    process.env.SLUICE_GATEWAY_URL = 'https://sluice.test';
    process.env.SLUICE_API_KEY = 'key';
  });

  test('posts instructions and input to /v1/responses, never messages', async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ output_text: ' a suggestion ' }));
    const result = await gatewayText({ instructions: 'be brief', input: 'draft' });

    expect(mockFetch.mock.calls[0][0]).toBe('https://sluice.test/v1/responses');
    const body = lastRequestBody();
    expect(body).toMatchObject({ instructions: 'be brief', input: 'draft' });
    expect(body).not.toHaveProperty('messages');
    expect(result).toMatchObject({ success: true, data: 'a suggestion' });
  });

  test('gatewayCompletion turns system messages into instructions and the rest into input', async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ output_text: 'ok' }));
    await gatewayCompletion([
      { role: 'system', content: 'rule one' },
      { role: 'user', content: 'question' },
      { role: 'system', content: 'rule two' },
    ]);
    const body = lastRequestBody();
    expect(body.instructions).toBe('rule one\n\nrule two');
    expect(body.input).toBe('question');
    expect(body).not.toHaveProperty('messages');
  });

  test('an empty reply is success:false', async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ output: [] }));
    const result = await gatewayText({ instructions: 'x', input: 'y' });
    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.statusCode).toBe(502);
  });

  test('an unconfigured gateway returns 503 without calling fetch', async () => {
    delete process.env.SLUICE_GATEWAY_URL;
    const result = await gatewayText({ instructions: 'x', input: 'y' });
    expect(result).toMatchObject({ success: false, statusCode: 503 });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  test('a disabled feature flag returns 503', async () => {
    mockFeatureFlags = { aiGateway: { enabled: false } };
    const result = await gatewayCompletion([{ role: 'user', content: 'hi' }]);
    expect(result).toMatchObject({ success: false, statusCode: 503 });
  });
});
