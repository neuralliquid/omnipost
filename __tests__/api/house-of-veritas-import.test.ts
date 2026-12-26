/** @jest-environment node */

jest.mock('@/lib/campaigns/repository', () => {
  class CampaignPersistenceError extends Error {
    constructor(
      readonly code: string,
      message: string
    ) {
      super(message);
    }
  }
  return {
    CampaignPersistenceError,
    getCampaign: jest.fn(),
    getCampaignImportOrigin: jest.fn(),
    saveCampaignVersion: jest.fn(),
  };
});

jest.mock('@/app/api/_utils/auth', () => ({ getVerifiedCurrentUserId: jest.fn() }));
jest.mock('@/app/api/_utils/rateLimit', () => ({
  withRateLimit: (handler: unknown) => handler,
  RateLimitPresets: { GENERAL: {} },
}));

import { getVerifiedCurrentUserId } from '@/app/api/_utils/auth';
import { POST } from '@/app/api/campaigns/import/house-of-veritas/route';
import { campaignSnapshotSchema } from '@/lib/campaigns/contracts';
import {
  buildHouseOfVeritasDraft,
  houseOfVeritasSaleSchema,
  type HouseOfVeritasSale,
} from '@/lib/campaigns/house-of-veritas';
import {
  getCampaign,
  getCampaignImportOrigin,
  saveCampaignVersion,
  type PersistedCampaign,
} from '@/lib/campaigns/repository';

const sale: HouseOfVeritasSale = {
  schemaVersion: 1,
  source: 'house-of-veritas',
  assetId: 'asset_123',
  listingId: 'listing_456',
  saleVersion: 'a'.repeat(64),
  businessContextRef: 'hov',
  publicReference: 'S-0123456789ABCDEF',
  title: 'Used chair',
  description: 'Wooden chair in good condition.',
  priceCents: 12550,
  currency: 'ZAR',
  condition: 'good',
  publicCta: 'https://wa.me/message/ABCD1234',
  mediaRefs: ['approved-front-photo'],
  allowedDestinations: ['whatsapp', 'facebook-marketplace', 'gumtree', 'facebook'],
};

const post = POST as (request: Request) => Promise<Response>;
function request(body: unknown): Request {
  return {
    url: 'http://localhost/api/campaigns/import/house-of-veritas',
    method: 'POST',
    text: async () => JSON.stringify(body),
  } as unknown as Request;
}

function persisted(input: HouseOfVeritasSale, version = 1): PersistedCampaign {
  return {
    campaign: buildHouseOfVeritasDraft(input),
    version,
    versionId: 'version-id',
    snapshotHash: 'hash',
    contentHashes: {},
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getCampaign).mockReset();
  jest.mocked(getCampaignImportOrigin).mockReset();
  jest.mocked(saveCampaignVersion).mockReset();
  jest.mocked(getVerifiedCurrentUserId).mockReset();
  jest.mocked(getVerifiedCurrentUserId).mockResolvedValue('owner-a');
  jest.mocked(getCampaignImportOrigin).mockResolvedValue(null);
  jest.mocked(saveCampaignVersion).mockResolvedValue(persisted(sale));
});

test('valid import is an empty-schedule draft; never attaches media or creates a manual platform queue', () => {
  const parsed = houseOfVeritasSaleSchema.parse(sale);
  const draft = campaignSnapshotSchema.parse(buildHouseOfVeritasDraft(parsed));
  expect(draft.status).toBe('draft');
  expect(draft.schedule.posts).toEqual([]);
  expect(draft.tracking).toBeUndefined();
  expect(draft.contentItems[0].body).toContain('R125.50');
  expect(draft.contentItems[0].body).toContain(sale.publicReference);
  expect(draft.contentItems[0].body).toContain(sale.publicCta);
  expect(draft.contentItems[0].body).not.toContain(sale.assetId);
  expect(draft.contentItems[0].body).not.toContain(sale.mediaRefs[0]);
  expect(draft.platforms.map(platform => platform.platformId)).toEqual(['facebook']);
  expect(draft.contentItems[0].adaptations).toEqual([
    expect.objectContaining({ platformId: 'facebook', status: 'pending' }),
  ]);
  expect(draft.contentItems[0].adaptations[0].mediaUrls).toBeUndefined();
});

test('a manual-only sale has no publishable adaptation', () => {
  const draft = buildHouseOfVeritasDraft({ ...sale, allowedDestinations: ['whatsapp'] });
  expect(draft.platforms).toEqual([]);
  expect(draft.contentItems[0].adaptations).toEqual([]);
});

test.each([
  { source: 'other' },
  { schemaVersion: 2 },
  { priceCents: 0 },
  { priceCents: 2.5 },
  { currency: 'USD' },
  { publicReference: 'asset_123' },
  { saleVersion: 'bad' },
  { mediaRefs: ['https://private.example/photo'] },
  { mediaRefs: ['../photo'] },
  { publicCta: 'https://wa.me/message/ABCD1234?x=1' },
  { publicCta: 'https://wa.me.evil.test/123' },
  { description: 'Buyer example@example.com' },
  { description: 'Call +27 82 123 4567' },
  { description: '{{tracked_link}}' },
  { description: 'Photo /api/assets/123' },
  { description: 'file:///private/item.png' },
  { description: 'private\u0000data' },
  { title: '<script>bad</script>' },
  { allowedDestinations: ['unknown'] },
  { allowedDestinations: ['whatsapp', 'whatsapp'] },
  { userId: 'owner-b' },
  { photos: ['private'] },
  { buyerPhone: '+27123456789' },
])('rejects invalid or private-bearing envelope %p', async patch => {
  expect((await post(request({ ...sale, ...patch }))).status).toBe(400);
  expect(saveCampaignVersion).not.toHaveBeenCalled();
});

test('rejects a caller without JWT-verified user ID', async () => {
  jest.mocked(getVerifiedCurrentUserId).mockResolvedValue(null);
  expect((await post(request(sale))).status).toBe(401);
  expect(getCampaignImportOrigin).not.toHaveBeenCalled();
  expect(saveCampaignVersion).not.toHaveBeenCalled();
});

test('creates only in the authenticated account, not in the supplied business context', async () => {
  const response = await post(request(sale));
  expect(response.status).toBe(201);
  expect(saveCampaignVersion).toHaveBeenCalledWith(
    expect.objectContaining({
      userId: 'owner-a',
      source: 'house-of-veritas',
      campaign: expect.objectContaining({ status: 'draft' }),
    })
  );
  const campaignId = buildHouseOfVeritasDraft(sale).id;
  expect(getCampaignImportOrigin).toHaveBeenCalledWith('owner-a', campaignId);
});

test('retry returns latest edited version without creating or re-approving anything', async () => {
  const first = persisted(sale);
  const edited = { ...first, version: 2, campaign: { ...first.campaign, name: 'Edited name' } };
  jest
    .mocked(getCampaignImportOrigin)
    .mockResolvedValue({ source: 'house-of-veritas', firstVersion: first });
  jest.mocked(getCampaign).mockResolvedValue(edited);
  const response = await post(request(sale));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    campaign: { name: 'Edited name' },
    version: 2,
    created: false,
  });
  expect(saveCampaignVersion).not.toHaveBeenCalled();
});

test('same version with changed payload or non-import collision is rejected', async () => {
  jest.mocked(getCampaignImportOrigin).mockResolvedValue({
    source: 'house-of-veritas',
    firstVersion: persisted(sale),
  });
  expect((await post(request({ ...sale, priceCents: 9000 }))).status).toBe(409);
  expect(saveCampaignVersion).not.toHaveBeenCalled();
  jest
    .mocked(getCampaignImportOrigin)
    .mockResolvedValue({ source: 'user', firstVersion: persisted(sale) });
  expect((await post(request(sale))).status).toBe(409);
  expect(saveCampaignVersion).not.toHaveBeenCalled();
});

test('a new sale revision creates an independent draft; another user is always scoped separately', async () => {
  const revised = { ...sale, saleVersion: 'b'.repeat(64), priceCents: 9999 };
  expect(buildHouseOfVeritasDraft(revised).id).not.toBe(buildHouseOfVeritasDraft(sale).id);
  jest.mocked(getVerifiedCurrentUserId).mockResolvedValue('owner-b');
  jest.mocked(saveCampaignVersion).mockResolvedValue(persisted(revised));
  expect((await post(request(revised))).status).toBe(201);
  expect(saveCampaignVersion).toHaveBeenCalledWith(
    expect.objectContaining({
      userId: 'owner-b',
      campaign: expect.objectContaining({
        id: buildHouseOfVeritasDraft(revised).id,
        status: 'draft',
      }),
    })
  );
});

test('unique-key race reuses only the matching source receipt', async () => {
  jest.mocked(saveCampaignVersion).mockRejectedValue({ code: 'P2002' });
  const first = persisted(sale);
  jest.mocked(getCampaignImportOrigin).mockResolvedValueOnce(null).mockResolvedValueOnce({
    source: 'house-of-veritas',
    firstVersion: first,
  });
  jest.mocked(getCampaign).mockResolvedValue(first);
  expect((await post(request(sale))).status).toBe(200);
  expect(saveCampaignVersion).toHaveBeenCalledTimes(1);
});

test('invalid JSON and oversized import fail without persistence', async () => {
  expect((await post({ text: async () => '{' } as unknown as Request)).status).toBe(400);
  expect((await post(request('x'.repeat(25000)))).status).toBe(400);
  expect(saveCampaignVersion).not.toHaveBeenCalled();
});
