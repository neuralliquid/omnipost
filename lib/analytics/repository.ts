import type { PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { stableStringify } from '@/lib/campaigns/contracts';
import { isCampaignToken } from '@/lib/campaigns/token-format';
import { normalizedDimensions, type ValidatedAnalyticsEvent } from './contracts';

export class AnalyticsPersistenceError extends Error {
  constructor(
    public readonly code: 'DATABASE_UNAVAILABLE' | 'UNKNOWN_CAMPAIGN_TOKEN' | 'EVENT_ID_CONFLICT',
    message: string
  ) {
    super(message);
    this.name = 'AnalyticsPersistenceError';
  }
}

type AnalyticsClient = Pick<PrismaClient, 'analyticsEventRecord' | 'attributionLink'>;

function requireClient(client: AnalyticsClient | null = prisma): AnalyticsClient {
  if (!client) {
    throw new AnalyticsPersistenceError(
      'DATABASE_UNAVAILABLE',
      'Durable analytics persistence is unavailable'
    );
  }
  return client;
}

async function resolveCampaignOwner(
  client: AnalyticsClient,
  campaignToken: string | undefined
): Promise<{ userId: string; campaignId: string; campaignVersion: number } | null> {
  if (!campaignToken) return null;
  const match = await client.attributionLink.findUnique({
    where: { trackingToken: campaignToken },
    select: {
      campaign: { select: { userId: true, externalId: true, id: true } },
      campaignVersion: { select: { version: true } },
    },
  });
  const campaign = match?.campaign;
  return campaign && match
    ? {
        userId: campaign.userId,
        campaignId: campaign.externalId ?? campaign.id,
        campaignVersion: match.campaignVersion.version,
      }
    : null;
}

export async function recordAnalyticsEvents(
  events: ValidatedAnalyticsEvent[],
  authenticatedUserId?: string | null,
  clientOverride?: AnalyticsClient
): Promise<void> {
  const client = requireClient(clientOverride);

  for (const event of events) {
    let eventProperties = event.properties;
    let dimensions = normalizedDimensions(eventProperties);
    const owner = await resolveCampaignOwner(client, dimensions.campaignToken);
    if (dimensions.campaignToken && !owner) {
      if (!isCampaignToken(dimensions.campaignToken)) {
        throw new AnalyticsPersistenceError(
          'UNKNOWN_CAMPAIGN_TOKEN',
          'The campaign token is not recognized'
        );
      }
      // Short tokens also come from links OmniPost does not record, such as ad
      // and outreach links or the landing site's own shortcuts. Keep the visit
      // but credit no campaign, so the rest of the batch is not lost.
      const { campaignToken: _unrecognized, ...withoutToken } = eventProperties;
      eventProperties = withoutToken;
      dimensions = normalizedDimensions(eventProperties);
    }
    const properties = stableStringify(eventProperties);
    const occurredAt = new Date(eventProperties.timestamp ?? Date.now());
    const data = {
      eventId: event.eventId,
      name: event.name,
      // Preserve the verified product user for conversion events. The campaign
      // owner remains available through campaignId/campaignVersion.
      userId: authenticatedUserId ?? owner?.userId ?? null,
      campaignId: owner?.campaignId ?? dimensions.campaignId ?? null,
      campaignVersion: owner?.campaignVersion ?? dimensions.campaignVersion ?? null,
      contentId: dimensions.contentId ?? null,
      variantId: dimensions.variantId ?? null,
      platform: dimensions.platform ?? null,
      publishAttemptId: dimensions.publishAttemptId ?? null,
      providerPostId: dimensions.providerPostId ?? null,
      campaignToken: dimensions.campaignToken ?? null,
      utmSource: dimensions.utmSource ?? null,
      utmMedium: dimensions.utmMedium ?? null,
      utmCampaign: dimensions.utmCampaign ?? null,
      utmContent: dimensions.utmContent ?? null,
      landingPage: dimensions.landingPage ?? null,
      properties,
      occurredAt,
    };
    const stored = await client.analyticsEventRecord.upsert({
      where: { eventId: event.eventId },
      create: data,
      update: {},
    });
    if (
      stored.name !== data.name ||
      stored.properties !== data.properties ||
      stored.userId !== data.userId
    ) {
      throw new AnalyticsPersistenceError(
        'EVENT_ID_CONFLICT',
        `Analytics event ID ${event.eventId} already identifies another event`
      );
    }
  }
}
