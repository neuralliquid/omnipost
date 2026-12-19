import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockGatewayText = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPostAxios = jest.fn<(...args: unknown[]) => Promise<unknown>>();
let mockGatewayOn = true;
let mockFallback = true;

jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockPostAxios(...args) },
}));
jest.mock('../../lib/clients/sluice-gateway', () => ({
  gatewayText: (...args: unknown[]) => mockGatewayText(...args),
  isGatewayEnabled: () => mockGatewayOn,
  shouldFallbackToDirectCalls: () => mockFallback,
}));
jest.mock('../../lib/featureFlags', () => ({
  __esModule: true,
  default: {
    summarization: { enabled: true },
    textParser: { enabled: true, implementation: 'openai' },
    trigger: { cron: { enabled: true }, rss: { enabled: true } },
    scraping: { enabled: true },
    storage: { notion: { enabled: true } },
    writing: { openai: { enabled: true } },
    distribution: { telegram: { enabled: true } },
  },
}));

// Required after jest.mock so the services see the mocked gateway, axios and flags.
const { summarizeText } =
  require('../../lib/services/summarize-service') as typeof import('../../lib/services/summarize-service');
const { parseText } =
  require('../../lib/services/parse-service') as typeof import('../../lib/services/parse-service');

describe('gateway path of summarize and parse', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockGatewayOn = true;
    mockFallback = true;
    process.env.DEEPSEEK_API_ENDPOINT = 'https://deepseek.test';
    process.env.OPENAI_API_ENDPOINT = 'https://openai.test/parse';
    process.env.AZURE_CONTENT_API_ENDPOINT = 'https://azure.test';
  });

  describe('summarizeText', () => {
    test('uses gatewayText with the cheap-fast model and returns { summary }', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'Short.' });
      const result = await summarizeText('long text');
      expect(result).toEqual({ success: true, data: { summary: 'Short.' } });
      expect(mockGatewayText).toHaveBeenCalledWith(
        { instructions: expect.any(String), input: 'long text' },
        { model: 'cheap-fast', operation: 'summarize_text' }
      );
      expect(mockPostAxios).not.toHaveBeenCalled();
    });

    test('falls back to the direct service when the gateway fails and fallback is on', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: false, statusCode: 502 });
      mockPostAxios.mockResolvedValueOnce({ data: { summary: 'direct' } });
      expect(await summarizeText('t')).toEqual({ success: true, data: { summary: 'direct' } });
    });

    test('returns the gateway error when fallback is off', async () => {
      mockFallback = false;
      mockGatewayText.mockResolvedValueOnce({ success: false, error: 'nope', statusCode: 429 });
      expect(await summarizeText('t')).toEqual({ success: false, error: 'nope', statusCode: 429 });
      expect(mockPostAxios).not.toHaveBeenCalled();
    });

    test('skips the gateway when it is disabled', async () => {
      mockGatewayOn = false;
      mockPostAxios.mockResolvedValueOnce({ data: { summary: 'direct' } });
      await summarizeText('t');
      expect(mockGatewayText).not.toHaveBeenCalled();
    });
  });

  describe('parseText', () => {
    const input = JSON.stringify({ title: 'Hello' });

    test('returns parsed JSON when the reply is JSON', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: '{"title":"Hello","tags":[]}' });
      const result = await parseText(input);
      expect(result).toEqual({ success: true, data: { title: 'Hello', tags: [] } });
      expect(mockGatewayText).toHaveBeenCalledWith(
        { instructions: expect.any(String), input: JSON.stringify({ title: 'Hello' }) },
        { model: 'cheap-fast', operation: 'parse_text' }
      );
      expect(mockPostAxios).not.toHaveBeenCalled();
    });

    test('wraps a non-JSON reply as { text }', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'plain words' });
      expect(await parseText(input)).toEqual({ success: true, data: { text: 'plain words' } });
    });

    test('wraps a reply that parses to null as { text: "null" }, not data null', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'null' });
      expect(await parseText(input)).toEqual({ success: true, data: { text: 'null' } });
    });

    test.each(['42', '"hello"'])('wraps a scalar reply %s as { text }', async reply => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: reply });
      expect(await parseText(input)).toEqual({ success: true, data: { text: reply } });
    });

    test('returns a JSON object reply parsed', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: '{"a":{"b":1}}' });
      expect(await parseText(input)).toEqual({ success: true, data: { a: { b: 1 } } });
    });

    test('returns a JSON array reply parsed', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: '[1,2]' });
      expect(await parseText(input)).toEqual({ success: true, data: [1, 2] });
    });

    test('falls back to the direct endpoint when the gateway fails', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: false, statusCode: 502 });
      mockPostAxios.mockResolvedValueOnce({ data: { ok: 1 } });
      expect(await parseText(input)).toEqual({ success: true, data: { ok: 1 } });
    });

    test('returns the gateway error when fallback is off', async () => {
      mockFallback = false;
      mockGatewayText.mockResolvedValueOnce({ success: false, statusCode: 429 });
      expect(await parseText(input)).toEqual({
        success: false,
        error: 'Gateway request failed',
        statusCode: 429,
      });
    });
  });
});
