import {
  buildHouseOfVeritasDraft,
  houseOfVeritasReceipt,
  type HouseOfVeritasSale,
} from './house-of-veritas';
import {
  CampaignPersistenceError,
  getCampaign,
  getCampaignImportOrigin,
  saveCampaignVersion,
} from './repository';

export async function importHouseOfVeritasSale(userId: string, sale: HouseOfVeritasSale) {
  const campaign = buildHouseOfVeritasDraft(sale);

  async function existingImport() {
    const origin = await getCampaignImportOrigin(userId, campaign.id);
    if (!origin) return null;
    if (
      origin.source !== 'house-of-veritas' ||
      origin.firstVersion.campaign.contentItems[0]?.sourceId !== houseOfVeritasReceipt(sale)
    ) {
      throw new CampaignPersistenceError(
        'CAMPAIGN_STALE_VERSION',
        'This sale revision already has a different draft. Export a new revision or review the existing campaign.'
      );
    }
    // Read the current version, not the original, to preserve subsequent edits and approvals.
    return { ...(await getCampaign(userId, campaign.id)), created: false };
  }

  const existing = await existingImport();
  if (existing) return existing;
  try {
    const saved = await saveCampaignVersion({ userId, campaign, source: 'house-of-veritas' });
    return { ...saved, created: true };
  } catch (error) {
    // Two requests may race. A unique key or stale version always resolves through the original receipt.
    if (
      (error instanceof CampaignPersistenceError && error.code === 'CAMPAIGN_STALE_VERSION') ||
      (error as { code?: string } | null)?.code === 'P2002'
    ) {
      const retry = await existingImport();
      if (retry) return retry;
    }
    throw error;
  }
}
