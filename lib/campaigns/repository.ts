import type { CampaignVersion, Prisma, PrismaClient } from '@prisma/client';
import prisma from '@/lib/db/prisma';
import { recordAnalyticsEvents } from '@/lib/analytics/repository';
import type { ScheduledJob } from '@/lib/scheduler/types';
import type { Campaign } from '@/types/campaign';
import {
  adaptationLinkToken,
  adaptationTrackedLink,
  resolveTrackedLinkPlaceholder,
  TRACKED_LINK_PLACEHOLDER,
  type TrackedLink,
} from './tracked-links';
import {
  campaignContentHash,
  campaignContentHashes,
  campaignSnapshotSchema,
  sha256,
  stableStringify,
} from './contracts';

export type CampaignPersistenceErrorCode =
  | 'CAMPAIGN_NOT_FOUND'
  | 'CAMPAIGN_STALE_VERSION'
  | 'CAMPAIGN_FORBIDDEN'
  | 'CAMPAIGN_APPROVAL_REQUIRED'
  | 'CAMPAIGN_CONTENT_HASH_MISMATCH'
  | 'CAMPAIGN_TRACKING_REQUIRED'
  | 'CAMPAIGN_PERSISTENCE_UNAVAILABLE';

export class CampaignPersistenceError extends Error {
  constructor(
    readonly code: CampaignPersistenceErrorCode,
    message: string
  ) {
    super(message);
    this.name = 'CampaignPersistenceError';
  }
}

export type PersistedCampaign = {
  campaign: Campaign;
  version: number;
  versionId: string;
  snapshotHash: string;
  contentHashes: Record<string, string>;
};

function getClient(): PrismaClient {
  if (!prisma) {
    throw new CampaignPersistenceError(
      'CAMPAIGN_PERSISTENCE_UNAVAILABLE',
      'Campaign persistence is not configured'
    );
  }
  return prisma;
}

function parseVersion(version: CampaignVersion): PersistedCampaign {
  const campaign = campaignSnapshotSchema.parse(JSON.parse(version.snapshot));
  return {
    campaign,
    version: version.version,
    versionId: version.id,
    snapshotHash: version.snapshotHash,
    contentHashes: campaignContentHashes(campaign),
  };
}

async function ownedCampaign(
  client: PrismaClient | Prisma.TransactionClient,
  externalId: string,
  userId: string
) {
  const campaign = await client.campaign.findFirst({ where: { externalId, userId } });
  if (!campaign) {
    throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign not found');
  }
  return campaign;
}

export async function listCampaigns(userId: string): Promise<PersistedCampaign[]> {
  const campaigns = await getClient().campaign.findMany({
    where: { userId },
    include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    orderBy: { updatedAt: 'desc' },
  });

  return campaigns.flatMap(campaign =>
    campaign.versions[0] ? [parseVersion(campaign.versions[0])] : []
  );
}

export async function getCampaign(userId: string, campaignId: string): Promise<PersistedCampaign> {
  const campaign = await getClient().campaign.findFirst({
    where: { externalId: campaignId, userId },
    include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
  });
  if (!campaign?.versions[0]) {
    throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign not found');
  }
  return parseVersion(campaign.versions[0]);
}

/** The first immutable version binds an imported source receipt even after the owner edits its draft. */
export async function getCampaignImportOrigin(userId: string, campaignId: string) {
  const row = await getClient().campaign.findFirst({
    where: { externalId: campaignId, userId },
    include: { versions: { orderBy: { version: 'asc' }, take: 1 } },
  });
  if (!row?.versions[0]) return null;
  return { source: row.source, firstVersion: parseVersion(row.versions[0]) };
}

export async function saveCampaignVersion(input: {
  userId: string;
  campaign: Campaign;
  expectedVersion?: number;
  slug?: string;
  source: 'user' | 'git-import' | 'browser-import' | 'house-of-veritas';
}): Promise<PersistedCampaign> {
  const client = getClient();
  const sanitizedCampaign = campaignSnapshotSchema.parse(input.campaign);
  const snapshot = stableStringify(sanitizedCampaign);
  const snapshotHash = sha256(sanitizedCampaign);

  const version = await client.$transaction(async transaction => {
    const existing = await transaction.campaign.findFirst({
      where: { externalId: sanitizedCampaign.id, userId: input.userId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });

    if (existing && input.source === 'house-of-veritas') {
      throw new CampaignPersistenceError(
        'CAMPAIGN_STALE_VERSION',
        'Sale imports must not overwrite an existing campaign'
      );
    }
    const latest = existing?.versions[0];
    if (latest?.snapshotHash === snapshotHash) {
      return latest;
    }

    if (existing && input.expectedVersion !== existing.currentVersion) {
      throw new CampaignPersistenceError(
        'CAMPAIGN_STALE_VERSION',
        `Expected campaign version ${existing.currentVersion}`
      );
    }

    const nextVersion = existing ? existing.currentVersion + 1 : 1;
    let campaignRowId: string;
    if (!existing) {
      const created = await transaction.campaign.create({
        data: {
          externalId: sanitizedCampaign.id,
          slug: input.slug,
          name: sanitizedCampaign.name,
          description: sanitizedCampaign.description,
          status: sanitizedCampaign.status,
          currentVersion: nextVersion,
          source: input.source,
          startDate: new Date(sanitizedCampaign.schedule.startDate),
          endDate: sanitizedCampaign.schedule.endDate
            ? new Date(sanitizedCampaign.schedule.endDate)
            : undefined,
          userId: input.userId,
        },
      });
      campaignRowId = created.id;
    } else {
      await transaction.campaign.update({
        where: { id: existing.id },
        data: {
          name: sanitizedCampaign.name,
          description: sanitizedCampaign.description,
          status: sanitizedCampaign.status,
          currentVersion: nextVersion,
          startDate: new Date(sanitizedCampaign.schedule.startDate),
          endDate: sanitizedCampaign.schedule.endDate
            ? new Date(sanitizedCampaign.schedule.endDate)
            : null,
        },
      });
      campaignRowId = existing.id;
    }

    const createdVersion = await transaction.campaignVersion.create({
      data: {
        campaignId: campaignRowId,
        version: nextVersion,
        snapshot,
        snapshotHash,
        createdBy: input.userId,
      },
    });
    if (!existing) {
      await recordAnalyticsEvents(
        [
          {
            eventId: `campaign:${campaignRowId}:created:v${nextVersion}`,
            name: 'campaign_created',
            properties: {
              timestamp: createdVersion.createdAt.toISOString(),
              campaignId: sanitizedCampaign.id,
              campaignVersion: nextVersion,
            },
          },
        ],
        input.userId,
        transaction
      );
    }
    return createdVersion;
  });

  return parseVersion(version);
}

export async function deleteCampaign(userId: string, campaignId: string): Promise<void> {
  const client = getClient();
  const campaign = await ownedCampaign(client, campaignId, userId);
  await client.campaign.delete({ where: { id: campaign.id } });
}

export async function recordApproval(input: {
  userId: string;
  campaignId: string;
  version: number;
  contentId: string;
  variantId?: string;
  state: 'approved' | 'rejected';
  contentHash: string;
  notes?: string;
}) {
  const client = getClient();
  return client.$transaction(async transaction => {
    const campaign = await ownedCampaign(transaction, input.campaignId, input.userId);
    if (campaign.currentVersion !== input.version) {
      throw new CampaignPersistenceError(
        'CAMPAIGN_STALE_VERSION',
        `Expected campaign version ${campaign.currentVersion}`
      );
    }

    const version = await transaction.campaignVersion.findUnique({
      where: {
        campaignId_version: { campaignId: campaign.id, version: input.version },
      },
    });
    if (!version) {
      throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign version not found');
    }

    const snapshot = campaignSnapshotSchema.parse(JSON.parse(version.snapshot));
    const content = snapshot.contentItems.find(item => item.id === input.contentId);
    if (!content) {
      throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign content not found');
    }
    if (
      input.variantId &&
      !content.adaptations.some(adaptation => adaptation.variantId === input.variantId)
    ) {
      throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign adaptation not found');
    }
    const expectedHash = campaignContentHash(content);
    if (expectedHash !== input.contentHash) {
      throw new CampaignPersistenceError(
        'CAMPAIGN_CONTENT_HASH_MISMATCH',
        'Approval content hash does not match the current campaign version'
      );
    }

    const approval = await transaction.campaignApproval.create({
      data: {
        campaignVersionId: version.id,
        contentId: input.contentId,
        variantId: input.variantId,
        state: input.state,
        reviewerId: input.userId,
        contentHash: input.contentHash,
        notes: input.notes,
      },
    });
    if (approval.state === 'approved') {
      await recordAnalyticsEvents(
        [
          {
            eventId: `approval:${approval.id}`,
            name: 'content_approved',
            properties: {
              timestamp: approval.reviewedAt.toISOString(),
              campaignId: input.campaignId,
              campaignVersion: input.version,
              contentId: input.contentId,
              variantId: input.variantId,
              approvalState: 'approved',
            },
          },
        ],
        input.userId,
        transaction
      );
    }
    return approval;
  });
}

export async function recordAttributionLinks(input: {
  userId: string;
  campaignId: string;
  version: number;
  links: Array<{
    contentId: string;
    variantId: string;
    platformId: string;
    trackingToken: string;
    utmId: string;
    utmSource: string;
    utmMedium: string;
    utmCampaign: string;
    utmContent: string;
  }>;
}) {
  const client = getClient();
  return client.$transaction(async transaction => {
    const campaign = await ownedCampaign(transaction, input.campaignId, input.userId);
    const version = await transaction.campaignVersion.findUnique({
      where: {
        campaignId_version: { campaignId: campaign.id, version: input.version },
      },
    });
    if (!version) {
      throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign version not found');
    }
    const snapshot = campaignSnapshotSchema.parse(JSON.parse(version.snapshot));

    const recordedLinks = [];
    for (const link of input.links) {
      const content = snapshot.contentItems.find(item => item.id === link.contentId);
      const adaptation = content?.adaptations.find(
        item => item.variantId === link.variantId && item.platformId === link.platformId
      );
      if (!adaptation) {
        throw new CampaignPersistenceError(
          'CAMPAIGN_NOT_FOUND',
          'Attribution adaptation not found in campaign version'
        );
      }
      const existing = await transaction.attributionLink.findUnique({
        where: {
          campaignVersionId_variantId: {
            campaignVersionId: version.id,
            variantId: link.variantId,
          },
        },
      });
      if (existing) {
        const sameIdentity =
          existing.campaignId === campaign.id &&
          existing.contentId === link.contentId &&
          existing.variantId === link.variantId &&
          existing.platformId === link.platformId;
        if (!sameIdentity) {
          throw new CampaignPersistenceError(
            'CAMPAIGN_CONTENT_HASH_MISMATCH',
            `Tracking token ${link.trackingToken} already identifies another adaptation`
          );
        }
        recordedLinks.push(existing);
        continue;
      }

      // The stored token is the one the post's link carries, in the shared
      // 16-character format the landing site keeps, not the source file's label.
      const { trackingToken: _canonicalToken, ...attribution } = link;
      const created = await transaction.attributionLink.create({
        data: {
          campaignId: campaign.id,
          campaignVersionId: version.id,
          ...attribution,
          trackingToken: adaptationLinkToken(version.id, link.variantId),
        },
      });
      recordedLinks.push(created);
    }
    return recordedLinks;
  });
}

export async function assertApprovedForQueue(input: {
  userId: string;
  campaignId: string;
  version: number;
  contentId: string;
  variantId?: string;
  platformId: string;
  contentHash: string;
}): Promise<{
  campaignRowId: string;
  versionId: string;
  contentHash: string;
  content: ScheduledJob['content'];
}> {
  const client = getClient();
  const campaign = await ownedCampaign(client, input.campaignId, input.userId);
  if (campaign.currentVersion !== input.version) {
    throw new CampaignPersistenceError(
      'CAMPAIGN_STALE_VERSION',
      `Expected campaign version ${campaign.currentVersion}`
    );
  }

  const version = await client.campaignVersion.findUnique({
    where: {
      campaignId_version: { campaignId: campaign.id, version: input.version },
    },
  });
  if (!version) {
    throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign version not found');
  }

  const snapshot = campaignSnapshotSchema.parse(JSON.parse(version.snapshot));
  const content = snapshot.contentItems.find(item => item.id === input.contentId);
  const adaptation = content?.adaptations.find(
    item => item.variantId === input.variantId && item.platformId === input.platformId
  );
  if (!content || !adaptation || campaignContentHash(content) !== input.contentHash) {
    throw new CampaignPersistenceError(
      'CAMPAIGN_CONTENT_HASH_MISMATCH',
      'Queued content does not match the approved campaign adaptation'
    );
  }

  const trackedLink = adaptationTrackedLink(snapshot, adaptation, version.id);
  const carriesLink = adaptation.content.includes(TRACKED_LINK_PLACEHOLDER);
  if (carriesLink && !trackedLink) {
    throw new CampaignPersistenceError(
      'CAMPAIGN_TRACKING_REQUIRED',
      'Add a landing URL and UTM campaign to the campaign before queueing a post with a tracked link'
    );
  }

  const approval = await client.campaignApproval.findFirst({
    where: {
      campaignVersionId: version.id,
      contentId: input.contentId,
      variantId: input.variantId ?? null,
      contentHash: input.contentHash,
    },
    orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
  });
  if (approval?.state !== 'approved') {
    throw new CampaignPersistenceError(
      'CAMPAIGN_APPROVAL_REQUIRED',
      'The latest review must approve this exact campaign version and content hash'
    );
  }

  if (carriesLink && trackedLink) {
    await ensurePostAttributionLink(client, {
      campaignRowId: campaign.id,
      versionId: version.id,
      contentId: input.contentId,
      variantId: adaptation.variantId,
      platformId: adaptation.platformId,
      link: trackedLink,
    });
  }

  return {
    campaignRowId: campaign.id,
    versionId: version.id,
    contentHash: approval.contentHash,
    content: {
      text: resolveTrackedLinkPlaceholder(adaptation.content, trackedLink),
      mediaUrls: adaptation.mediaUrls,
      hashtags: adaptation.hashtags,
      mentions: adaptation.mentions,
    },
  };
}

/**
 * Records the attribution link for a post when it is queued, so the token in the
 * post's link can be traced back to the post. Queueing the same post again reuses
 * the record. A record already made for this version from a campaign file is kept.
 */
async function ensurePostAttributionLink(
  client: PrismaClient,
  input: {
    campaignRowId: string;
    versionId: string;
    contentId: string;
    variantId: string;
    platformId: string;
    link: TrackedLink;
  }
): Promise<void> {
  const key = { campaignVersionId: input.versionId, variantId: input.variantId };
  const existing = await client.attributionLink.findUnique({
    where: { campaignVersionId_variantId: key },
  });
  if (existing) return;
  try {
    await client.attributionLink.create({
      data: {
        campaignId: input.campaignRowId,
        campaignVersionId: input.versionId,
        contentId: input.contentId,
        variantId: input.variantId,
        platformId: input.platformId,
        trackingToken: input.link.token,
        utmId: `utm_${input.link.campaign.replace(/[^a-z0-9_]+/g, '_')}`,
        utmSource: input.link.source,
        utmMedium: input.link.medium,
        utmCampaign: input.link.campaign,
        utmContent: input.link.content,
      },
    });
  } catch (error) {
    // Two queue requests for the same post can race; the other one recorded it.
    if ((error as { code?: string } | null)?.code !== 'P2002') throw error;
    const recorded = await client.attributionLink.findUnique({
      where: { campaignVersionId_variantId: key },
    });
    if (!recorded) throw error;
  }
}

export async function recordAiGeneration(input: {
  userId: string;
  campaignId: string;
  version: number;
  contentId: string;
  variantId: string;
  evidence: Record<string, unknown>;
  inputHash: string;
  outputHash: string;
  decision: 'accepted' | 'edited' | 'rejected';
}) {
  const client = getClient();
  const campaign = await ownedCampaign(client, input.campaignId, input.userId);
  const version = await client.campaignVersion.findUnique({
    where: { campaignId_version: { campaignId: campaign.id, version: input.version } },
  });
  if (!version) {
    throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign version not found');
  }
  const snapshot = campaignSnapshotSchema.parse(JSON.parse(version.snapshot));
  const adaptation = snapshot.contentItems
    .find(item => item.id === input.contentId)
    ?.adaptations.find(item => item.variantId === input.variantId);
  if (!adaptation) {
    throw new CampaignPersistenceError(
      'CAMPAIGN_NOT_FOUND',
      'AI generation adaptation not found in campaign version'
    );
  }
  return client.aiGenerationRecord.create({
    data: {
      campaignVersionId: version.id,
      contentId: input.contentId,
      variantId: input.variantId,
      evidence: stableStringify(input.evidence),
      inputHash: input.inputHash,
      outputHash: input.outputHash,
      reviewerId: input.userId,
      decision: input.decision,
      createdAt: new Date(),
    },
  });
}

export async function recordPublishAttempt(input: {
  userId: string;
  campaignId: string;
  version: number;
  contentId: string;
  variantId: string;
  platformId: string;
  contentHash: string;
}) {
  const client = getClient();
  const campaign = await ownedCampaign(client, input.campaignId, input.userId);
  const version = await client.campaignVersion.findUnique({
    where: { campaignId_version: { campaignId: campaign.id, version: input.version } },
  });
  if (!version) {
    throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign version not found');
  }
  const snapshot = campaignSnapshotSchema.parse(JSON.parse(version.snapshot));
  const content = snapshot.contentItems.find(item => item.id === input.contentId);
  const adaptation = content?.adaptations.find(
    item => item.variantId === input.variantId && item.platformId === input.platformId
  );
  if (!content || !adaptation || campaignContentHash(content) !== input.contentHash) {
    throw new CampaignPersistenceError(
      'CAMPAIGN_CONTENT_HASH_MISMATCH',
      'Publish attempt content hash does not match its campaign version'
    );
  }
  return client.publishAttempt.create({
    data: {
      campaignId: campaign.id,
      campaignVersionId: version.id,
      contentId: input.contentId,
      variantId: input.variantId,
      platformId: input.platformId,
      contentHash: input.contentHash,
      requestedBy: input.userId,
    },
  });
}

export async function recordCampaignDecision(input: {
  userId: string;
  campaignId: string;
  version: number;
  decision: 'continue' | 'revise' | 'pause' | 'stop';
  rationale: string;
  evidence?: Record<string, unknown>;
}) {
  const client = getClient();
  const campaign = await ownedCampaign(client, input.campaignId, input.userId);
  const version = await client.campaignVersion.findUnique({
    where: { campaignId_version: { campaignId: campaign.id, version: input.version } },
  });
  if (!version) {
    throw new CampaignPersistenceError('CAMPAIGN_NOT_FOUND', 'Campaign version not found');
  }
  return client.campaignDecision.create({
    data: {
      campaignId: campaign.id,
      campaignVersionId: version.id,
      decision: input.decision,
      rationale: input.rationale,
      evidence: input.evidence ? stableStringify(input.evidence) : undefined,
      decidedBy: input.userId,
    },
  });
}

export async function campaignAudit(userId: string, campaignId: string) {
  const client = getClient();
  const campaign = await ownedCampaign(client, campaignId, userId);
  return client.campaign.findUnique({
    where: { id: campaign.id },
    include: {
      versions: {
        orderBy: { version: 'asc' },
        include: {
          approvals: { orderBy: { reviewedAt: 'asc' } },
          attributionLinks: true,
          aiGenerationRecords: true,
          publishAttempts: { orderBy: { requestedAt: 'asc' } },
          decisions: { orderBy: { decidedAt: 'asc' } },
          scheduledPosts: { orderBy: { scheduledAt: 'asc' } },
        },
      },
    },
  });
}
