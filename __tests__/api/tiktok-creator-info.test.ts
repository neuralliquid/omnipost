import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { TikTokRequestError } from '../../lib/platforms/tiktok/oauth';
import '../setup';

const mockAccountId = jest.fn<(userId: string, platform: string) => Promise<string | null>>();
const mockToken = jest.fn<(userId: string) => Promise<string>>();
const mockSummary = jest.fn<(token: string) => Promise<unknown>>();
const mockIdentity = jest.fn<(token: string) => Promise<{ id: string; name: string }>>();

jest.mock('../../app/api/_utils/auth', () => ({
  isAuthenticated: jest.fn(() => Promise.resolve(true)),
  getCurrentUserId: jest.fn(() => Promise.resolve('user-1')),
}));
jest.mock('../../lib/platforms/account-status', () => ({
  getConnectedProviderAccountId: mockAccountId,
}));
jest.mock('../../lib/platforms/tiktok/repository', () => ({
  getValidTikTokAccessToken: mockToken,
}));
jest.mock('../../lib/platforms/tiktok/oauth', () => ({
  ...jest.requireActual<typeof import('../../lib/platforms/tiktok/oauth')>(
    '../../lib/platforms/tiktok/oauth'
  ),
  fetchTikTokIdentity: mockIdentity,
}));
jest.mock('../../lib/platforms/tiktok/publish', () => ({
  fetchTikTokCreatorSummary: mockSummary,
}));

const summary = {
  nickname: 'Yolandi',
  privacyLevelOptions: ['SELF_ONLY'],
  commentDisabled: false,
  duetDisabled: false,
  stitchDisabled: false,
};

function request() {
  return {
    method: 'GET',
    url: 'http://localhost:3000/api/platforms/tiktok/creator-info',
    headers: {
      get: (name: string) => (name === 'x-forwarded-for' ? '10.1.2.3' : null),
    },
  } as unknown as Parameters<
    typeof import('../../app/api/platforms/tiktok/creator-info/route').GET
  >[0];
}

async function callRoute() {
  const { GET } = await import('../../app/api/platforms/tiktok/creator-info/route');
  return GET(request());
}

describe('GET /api/platforms/tiktok/creator-info', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockToken.mockResolvedValue('token');
    mockSummary.mockResolvedValue(summary);
    mockIdentity.mockResolvedValue({ id: 'open-id-1', name: 'Yolandi' });
  });

  test('returns the account it read, with its id and the audit flag', async () => {
    mockAccountId.mockResolvedValue('open-id-1');
    const response = await callRoute();
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      creator: summary,
      accountId: 'open-id-1',
      audited: false,
    });
  });

  test('asks for a retry when the token belongs to another account than the stored one', async () => {
    // An A→B→A reconnect can leave a token for B while the stored id reads A.
    mockAccountId.mockResolvedValue('open-id-1');
    mockIdentity.mockResolvedValueOnce({ id: 'open-id-2', name: 'Someone else' });
    const response = await callRoute();
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: 'tiktok_account_changed' });
  });

  test('says when TikTok won’t let the account post right now', async () => {
    mockAccountId.mockResolvedValue('open-id-1');
    mockSummary.mockRejectedValueOnce(
      new TikTokRequestError(400, 'spam_risk_too_many_posts', 'Too many posts')
    );
    const response = await callRoute();
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: 'tiktok_cannot_post_now' });
  });

  test('says when TikTok isn’t connected', async () => {
    mockAccountId.mockResolvedValue(null);
    mockToken.mockRejectedValueOnce(new Error('TikTok account is not connected'));
    const response = await callRoute();
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ error: 'tiktok_not_connected' });
  });
});
