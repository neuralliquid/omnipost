import { beforeEach, describe, expect, jest, test } from '@jest/globals';

const mockGatewayText = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockPostAxios = jest.fn<(...args: unknown[]) => Promise<unknown>>();
const mockFetch = jest.fn<(...args: unknown[]) => Promise<unknown>>();
let mockSummarization: unknown = { enabled: true };
let mockGatewayEnabled = true;

jest.mock('axios', () => ({
  __esModule: true,
  default: { post: (...args: unknown[]) => mockPostAxios(...args) },
}));
jest.mock('../../lib/clients/sluice-gateway', () => ({
  gatewayText: (...args: unknown[]) => mockGatewayText(...args),
  isGatewayEnabled: () => mockGatewayEnabled,
}));
jest.mock('../../lib/featureFlags', () => ({
  __esModule: true,
  default: {
    get summarization() {
      return mockSummarization;
    },
    textParser: { enabled: true, implementation: 'openai' },
    trigger: { cron: { enabled: true }, rss: { enabled: true } },
    scraping: { enabled: true },
    storage: { notion: { enabled: true } },
    writing: { openai: { enabled: true } },
    distribution: { telegram: { enabled: true } },
  },
}));

jest.spyOn(console, 'error').mockImplementation(() => undefined);

// Required after jest.mock so the services see the mocked gateway, axios and flags.
const { requestSummary, summarizeText } =
  require('../../lib/services/summarize-service') as typeof import('../../lib/services/summarize-service');
const { parseText, requestParse } =
  require('../../lib/services/parse-service') as typeof import('../../lib/services/parse-service');

/** Old settings that used to send text straight to a provider. They must have no effect. */
const DIRECT_PROVIDER_SETTINGS = {
  SUMMARIZATION_API_URL: 'https://summaries.test',
  DEEPSEEK_API_ENDPOINT: 'https://deepseek.test',
  OPENAI_API_ENDPOINT: 'https://openai.test/parse',
  AZURE_CONTENT_API_ENDPOINT: 'https://azure.test',
};

function expectNoDirectCall() {
  expect(mockPostAxios).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
}

describe('summarize and parse go through Sluice only', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSummarization = { enabled: true };
    mockGatewayEnabled = true;
    Object.assign(process.env, DIRECT_PROVIDER_SETTINGS);
    globalThis.fetch = mockFetch as unknown as typeof fetch;
  });

  describe('summaries', () => {
    test('uses gatewayText with the AI assist model and returns { summary }', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: 'Short.' });
      const result = await summarizeText('long text');
      expect(result).toEqual({ success: true, data: { summary: 'Short.' } });
      expect(mockGatewayText).toHaveBeenCalledWith(
        { instructions: expect.any(String), input: 'long text' },
        { model: 'premium', operation: 'summarize-text' }
      );
      expectNoDirectCall();
    });

    test.each([
      [{ success: false, error: 'nope', statusCode: 429 }, /busy or its budget/, 429],
      [
        { success: false, error: 'nope', statusCode: 400, reason: 'budget_exceeded' },
        /busy or its budget/,
        429,
      ],
      [{ success: false, error: 'nope', statusCode: 503 }, /right now/, 502],
      [{ success: false, error: 'nope', statusCode: 500 }, /right now/, 502],
      [{ success: false }, /right now/, 502],
    ])("says why without the gateway's own words: %p", async (reply, error, statusCode) => {
      mockGatewayText.mockResolvedValueOnce(reply);
      expect(await requestSummary('t')).toEqual({
        success: false,
        error: expect.stringMatching(error),
        statusCode,
      });
      expectNoDirectCall();
    });

    test('says so when Sluice is not set up', async () => {
      mockGatewayEnabled = false;
      mockGatewayText.mockResolvedValueOnce({ success: false, error: 'nope', statusCode: 503 });
      expect(await requestSummary('t')).toEqual({
        success: false,
        error: 'AI is not set up yet',
        statusCode: 503,
      });
    });

    test('does not call Sluice when the feature is off', async () => {
      mockSummarization = { enabled: false };
      expect(await summarizeText('t')).toMatchObject({ success: false, statusCode: 403 });
      expect(mockGatewayText).not.toHaveBeenCalled();
      expectNoDirectCall();
    });
  });

  describe('parsing', () => {
    const input = JSON.stringify({ title: 'Hello' });

    test('returns parsed JSON when the reply is JSON', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: '{"title":"Hello","tags":[]}' });
      const result = await parseText(input);
      expect(result).toEqual({ success: true, data: { title: 'Hello', tags: [] } });
      expect(mockGatewayText).toHaveBeenCalledWith(
        { instructions: expect.any(String), input },
        { model: 'premium', operation: 'parse-text' }
      );
      expectNoDirectCall();
    });

    test('needs no direct provider address to be set', async () => {
      for (const name of Object.keys(DIRECT_PROVIDER_SETTINGS)) delete process.env[name];
      mockGatewayText.mockResolvedValueOnce({ success: true, data: '{"a":1}' });
      expect(await parseText(input)).toEqual({ success: true, data: { a: 1 } });
    });

    test.each(['plain words', 'null', '42', '"hello"'])(
      'wraps a reply that is not extracted content as { text }: %s',
      async reply => {
        mockGatewayText.mockResolvedValueOnce({ success: true, data: reply });
        expect(await parseText(input)).toEqual({ success: true, data: { text: reply } });
      }
    );

    test('returns a JSON array reply parsed', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: true, data: '[1,2]' });
      expect(await parseText(input)).toEqual({ success: true, data: [1, 2] });
    });

    test('returns the gateway error and calls nobody else', async () => {
      mockGatewayText.mockResolvedValueOnce({ success: false, statusCode: 502 });
      expect(await requestParse({ title: 'Hello' })).toEqual({
        success: false,
        error: 'The AI service could not do this right now',
        statusCode: 502,
      });
      expectNoDirectCall();
    });

    test('rejects input that is not JSON without calling Sluice', async () => {
      expect(await parseText('not json')).toMatchObject({ success: false, statusCode: 400 });
      expect(mockGatewayText).not.toHaveBeenCalled();
    });
  });
});
