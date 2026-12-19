import { NextResponse } from 'next/server';
import { getCurrentUserId, isAuthenticated } from '@/app/api/_utils/auth';
import { Errors, withErrorHandling } from '@/app/api/_utils/errors';
import { withRateLimit, RateLimitPresets } from '@/app/api/_utils/rateLimit';
import { getCampaign } from '@/lib/campaigns/repository';
import { adaptationTrackedLink, channelTrackedLinks } from '@/lib/campaigns/tracked-links';
import { campaignErrorResponse } from '../../_errors';

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Tracked links for the latest campaign version: one per OmniPost post, plus
 * ready-made links for ads, direct posts and outreach done outside OmniPost.
 */
export const GET = withRateLimit(
  withErrorHandling(async (_request, context) => {
    if (!(await isAuthenticated())) return Errors.unauthorized('Authentication required');
    const userId = await getCurrentUserId();
    if (!userId) return Errors.unauthorized('User ID not found');
    const { id } = await (context as RouteParams).params;

    try {
      const { campaign, version, versionId } = await getCampaign(userId, id);
      if (!campaign.tracking) {
        return NextResponse.json(
          {
            version,
            updatedAt: campaign.updatedAt,
            configured: false,
            tracking: null,
            posts: [],
            channels: [],
          },
          { headers: { 'Cache-Control': 'no-store, max-age=0' } }
        );
      }

      const posts = campaign.contentItems.flatMap(content =>
        content.adaptations.map(adaptation => {
          const link = adaptationTrackedLink(campaign, adaptation, versionId);
          return {
            contentId: content.id,
            title: content.title,
            variantId: adaptation.variantId,
            platformId: adaptation.platformId,
            url: link?.url,
            token: link?.token,
          };
        })
      );

      return NextResponse.json(
        {
          version,
          updatedAt: campaign.updatedAt,
          configured: true,
          tracking: campaign.tracking,
          posts,
          channels: channelTrackedLinks(campaign).map(link => ({
            channel: link.channel,
            label: link.label,
            url: link.url,
            token: link.token,
          })),
        },
        { headers: { 'Cache-Control': 'no-store, max-age=0' } }
      );
    } catch (error) {
      return campaignErrorResponse(error) ?? Errors.internalServerError();
    }
  }),
  '/api/campaigns/[id]/links',
  RateLimitPresets.GENERAL
);
