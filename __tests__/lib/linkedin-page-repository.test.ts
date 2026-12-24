import { afterEach, beforeAll, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { decryptSecret, encryptSecret } from '../../lib/platforms/x/crypto';

interface Row {
  id: string;
  providerAccountId: string;
  providerUsername: string;
  status: string;
  updatedAt: Date;
  expiresAt: Date | null;
  encryptedAccessToken: string;
  scopes: string;
  connectedAt: Date;
}
interface Write {
  where?: Record<string, unknown>;
  data: Record<string, unknown>;
}

const mockFindUnique = jest.fn<(args: unknown) => Promise<Row | null>>();
const mockCreate = jest.fn<(args: Write) => Promise<unknown>>();
const mockUpdateMany = jest.fn<(args: Write) => Promise<{ count: number }>>();
const mockCount = jest.fn<(args: unknown) => Promise<number>>();
const mockListPages = jest.fn<(token: string) => Promise<{ id: string; name: string }[]>>();
const mockRevoke = jest.fn<(token: string, config: unknown) => Promise<void>>();

const originalEnvironment = { ...process.env };
let repository: typeof import('../../lib/platforms/linkedin/page-repository');
let LinkedInRequestError: typeof import('../../lib/platforms/linkedin/oauth').LinkedInRequestError;

const tokens = { access_token: 'new-token', expires_in: 5_184_000, scope: 'w_organization_social' };
const acme = { id: '20', name: 'Acme' };
const beta = { id: '10', name: 'Beta' };
const updatedAt = new Date('2026-12-01T00:00:00.000Z');

function row(overrides: Partial<Row> = {}): Row {
  return {
    id: 'account-1',
    providerAccountId: '20',
    providerUsername: 'Acme',
    status: 'connected',
    updatedAt,
    expiresAt: new Date(Date.now() + 86_400_000),
    encryptedAccessToken: encryptSecret('page-token', 'linkedin-page-access-token'),
    scopes: 'w_organization_social',
    connectedAt: updatedAt,
    ...overrides,
  };
}

describe('LinkedIn Page connection', () => {
  beforeAll(async () => {
    const platformAccount = {
      findUnique: mockFindUnique,
      findUniqueOrThrow: async () => ({ id: 'account-1' }),
      create: mockCreate,
      updateMany: mockUpdateMany,
      count: mockCount,
    };
    jest.doMock('@/lib/db/prisma', () => ({
      __esModule: true,
      default: {
        platformAccount,
        $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({ platformAccount }),
      },
    }));
    jest.doMock('../../lib/platforms/linkedin/oauth', () => ({
      ...(jest.requireActual('../../lib/platforms/linkedin/oauth') as Record<string, unknown>),
      revokeLinkedInToken: mockRevoke,
    }));
    jest.doMock('../../lib/platforms/linkedin/pages', () => ({
      ...(jest.requireActual('../../lib/platforms/linkedin/pages') as Record<string, unknown>),
      listLinkedInPages: mockListPages,
    }));
    repository = await import('../../lib/platforms/linkedin/page-repository');
    ({ LinkedInRequestError } = await import('../../lib/platforms/linkedin/oauth'));
  });

  beforeEach(() => {
    process.env.PLATFORM_TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
    process.env.LINKEDIN_PAGES_CLIENT_ID = 'pages-client';
    process.env.LINKEDIN_PAGES_CLIENT_SECRET = 'pages-secret';
    process.env.LINKEDIN_PAGES_OAUTH_REDIRECT_URI =
      'https://omnipost.example/api/platforms/linkedin-page/callback';
    mockFindUnique.mockReset().mockResolvedValue(null);
    mockCreate.mockReset().mockResolvedValue({ id: 'account-1' });
    mockUpdateMany.mockReset().mockResolvedValue({ count: 1 });
    mockCount.mockReset().mockResolvedValue(0);
    mockListPages.mockReset().mockResolvedValue([acme, beta]);
    mockRevoke.mockReset().mockResolvedValue();
  });

  afterEach(() => {
    process.env = { ...originalEnvironment };
  });

  test('takes the only Page straight away, stored apart from the profile', async () => {
    await expect(repository.saveLinkedInPageLogin('user-1', tokens, [acme], null)).resolves.toBe(
      'connected'
    );
    const { data } = mockCreate.mock.calls[0][0];
    expect(data).toMatchObject({
      platform: 'linkedin-page',
      providerAccountId: '20',
      providerUsername: 'Acme',
      status: 'connected',
    });
    expect(decryptSecret(String(data.encryptedAccessToken), 'linkedin-page-access-token')).toBe(
      'new-token'
    );
  });

  test('guesses nothing among several Pages', async () => {
    await expect(
      repository.saveLinkedInPageLogin('user-1', tokens, [acme, beta], null)
    ).resolves.toBe('choose_page');
    expect(mockCreate.mock.calls[0][0].data).toMatchObject({
      providerAccountId: 'none:user-1',
      status: 'needs_page',
    });
  });

  test('keeps the chosen Page through a reconnect', async () => {
    mockFindUnique.mockResolvedValue(row({ providerAccountId: '10', status: 'expired' }));
    await expect(
      repository.saveLinkedInPageLogin('user-1', tokens, [acme, beta], updatedAt.toISOString())
    ).resolves.toBe('connected');
    expect(mockUpdateMany.mock.calls[0][0].data).toMatchObject({
      providerAccountId: '10',
      status: 'connected',
    });
  });

  test('does not take a Page that another OmniPost user has connected', async () => {
    mockCount.mockResolvedValue(1);
    await expect(repository.saveLinkedInPageLogin('user-1', tokens, [acme], null)).resolves.toBe(
      'page_in_use'
    );
    expect(mockCreate.mock.calls[0][0].data).toMatchObject({ status: 'needs_page' });
  });

  test('saves a choice only for a Page LinkedIn lists', async () => {
    mockFindUnique.mockResolvedValue(
      row({ providerAccountId: 'none:user-1', status: 'needs_page' })
    );
    await expect(repository.selectLinkedInPage('user-1', '99')).resolves.toEqual({
      state: 'not_allowed',
    });
    expect(mockUpdateMany).not.toHaveBeenCalled();

    await expect(repository.selectLinkedInPage('user-1', '10')).resolves.toEqual({
      state: 'selected',
      page: beta,
    });
    expect(mockListPages).toHaveBeenCalledWith('page-token');
    expect(mockUpdateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'account-1', updatedAt },
      data: { providerAccountId: '10', providerUsername: 'Beta', status: 'connected' },
    });
  });

  test('reports the Page chosen now with the choices', async () => {
    mockFindUnique.mockResolvedValue(row());
    await expect(repository.getLinkedInPageChoices('user-1')).resolves.toEqual({
      state: 'ready',
      pages: [acme, beta],
      selectedId: '20',
    });
  });

  test('asks for a reconnect when LinkedIn no longer accepts the login', async () => {
    mockFindUnique.mockResolvedValue(row());
    mockListPages.mockRejectedValue(new LinkedInRequestError(401));
    await expect(repository.getLinkedInPageChoices('user-1')).resolves.toEqual({
      state: 'disconnected',
    });
    expect(mockUpdateMany.mock.calls[0][0].data).toEqual({ status: 'expired' });
  });

  test('is not ready to post until a Page is chosen', async () => {
    mockFindUnique.mockResolvedValue(row({ status: 'needs_page', providerUsername: '' }));
    await expect(repository.getLinkedInPageConnectionStatus('user-1')).resolves.toMatchObject({
      connected: false,
      status: 'needs_page',
    });
    await expect(repository.getLinkedInPagePublishingAccount('user-1')).rejects.toThrow(
      'not connected'
    );
  });

  test('frees the Page for someone else on disconnect', async () => {
    mockFindUnique.mockResolvedValue(row());
    await expect(repository.disconnectLinkedInPage('user-1')).resolves.toBe(true);
    expect(mockUpdateMany.mock.calls[0][0].data).toMatchObject({
      providerAccountId: 'none:user-1',
      encryptedAccessToken: '',
      status: 'revoked',
    });
    expect(mockRevoke).toHaveBeenCalledWith(
      'page-token',
      expect.objectContaining({ clientId: 'pages-client' })
    );
  });
});
