import { describe, expect, test } from '@jest/globals';
import {
  buildCampaignFromDraft,
  type CampaignDraft,
  CampaignAiImportError,
  draftDateToIso,
  extractResponsesText,
  parseCampaignDraft,
} from '../../lib/campaigns/ai-import';
import { campaignSnapshotSchema } from '../../lib/campaigns/contracts';
import { setupStepsForFeature, SETUP_STEPS, type SetupStepView } from '../../lib/setup/steps';

function draft(overrides: Partial<CampaignDraft> = {}): CampaignDraft {
  return {
    name: 'Story starter',
    description: 'Invite families to read a first story together.',
    startDate: '2027-01-04',
    endDate: '2027-04-04',
    timezone: 'Africa/Johannesburg',
    landingUrl: null,
    utmCampaign: null,
    platforms: ['linkedin', 'instagram'],
    posts: [
      {
        title: 'Launch',
        idea: 'Announce the first story',
        contentType: 'announcement',
        scheduledAt: '2027-01-05T09:00',
        adaptations: [
          {
            platform: 'linkedin',
            text: 'Read the first story together: {{tracked_link}}',
            hashtags: ['ReadTogether'],
            mediaNote: null,
          },
          {
            platform: 'instagram',
            text: 'Story time starts now',
            hashtags: [],
            mediaNote: 'A parent and child reading on a couch',
          },
        ],
      },
    ],
    outreach: {
      callScript: 'Hello, may I speak to the principal?',
      emailSubject: 'A free reading activity',
      emailBody: 'Hello, we made a free reading activity for your families.',
      shareMessage: null,
    },
    openQuestions: ['Which claims are approved?'],
    ...overrides,
  };
}

describe('campaign import with AI', () => {
  test('converts local wall-clock times in the campaign timezone to UTC', () => {
    expect(draftDateToIso('2027-01-05T09:00', 'Africa/Johannesburg')).toBe(
      '2027-01-05T07:00:00.000Z'
    );
    expect(draftDateToIso('2027-07-05T09:00', 'America/New_York')).toBe('2027-07-05T13:00:00.000Z');
    expect(draftDateToIso('not a date', 'UTC')).toBeUndefined();
    expect(draftDateToIso(null, 'UTC')).toBeUndefined();
  });

  test('reads the reply text and parses JSON inside a code fence', () => {
    const json = JSON.stringify(draft());
    expect(extractResponsesText({ output_text: json })).toBe(json);
    expect(
      extractResponsesText({
        output: [{ content: [{ type: 'output_text', text: json }] }],
      })
    ).toBe(json);
    expect(parseCampaignDraft('```json\n' + json + '\n```').name).toBe('Story starter');
  });

  test('rejects a reply that is not a campaign draft', () => {
    expect(() => parseCampaignDraft('{"name": 3}')).toThrow(CampaignAiImportError);
    expect(() => parseCampaignDraft('not json')).toThrow(CampaignAiImportError);
  });

  test('builds a campaign the campaigns API accepts, with warnings for missing media', () => {
    const { campaign, warnings } = buildCampaignFromDraft(draft(), {
      landingUrl: 'https://example.com/start',
      utmCampaign: 'story_starter',
    });

    expect(campaignSnapshotSchema.safeParse(campaign).success).toBe(true);
    expect(campaign.status).toBe('draft');
    expect(campaign.tracking).toEqual(
      expect.objectContaining({
        landingUrl: 'https://example.com/start',
        utmCampaign: 'story_starter',
      })
    );
    const launch = campaign.contentItems[0];
    expect(launch.adaptations.map(item => item.platformId)).toEqual(['linkedin', 'instagram']);
    expect(launch.adaptations[0].scheduledTime).toBe('2027-01-05T07:00:00.000Z');
    expect(launch.body).toContain('A parent and child reading on a couch');
    expect(warnings).toEqual([expect.objectContaining({ postIndex: 0, platform: 'instagram' })]);
    expect(campaign.platforms.find(p => p.platformId === 'linkedin')?.enabled).toBe(true);
    expect(campaign.platforms.find(p => p.platformId === 'twitter')?.enabled).toBe(false);
  });

  test('counts one post per platform and leaves outreach texts out', () => {
    const { campaign } = buildCampaignFromDraft(draft());
    expect(campaign.contentItems.length).toBeGreaterThan(1);
    expect(campaign.metrics).toMatchObject({
      totalPosts: 2,
      publishedPosts: 0,
      scheduledPosts: 0,
      failedPosts: 0,
    });
  });

  test('points out a post that came back with the same text for two platforms', () => {
    const [post] = draft().posts;
    const copied = (platform: 'linkedin' | 'facebook' | 'twitter', text: string) => ({
      platform,
      text,
      hashtags: [],
      mediaNote: null,
    });
    const { warnings } = buildCampaignFromDraft(
      draft({
        posts: [
          {
            ...post,
            adaptations: [
              copied('linkedin', 'Read together tonight.'),
              copied('facebook', 'Read together  tonight. '),
              copied('twitter', 'One story, two readers.'),
            ],
          },
        ],
      })
    );
    expect(warnings).toEqual([
      {
        postIndex: 0,
        platform: 'facebook',
        message: expect.stringContaining('same text as LinkedIn'),
      },
    ]);
  });

  test('leaves tracking off unless both the landing page and UTM name are valid', () => {
    const { campaign } = buildCampaignFromDraft(draft({ landingUrl: 'http://insecure.test' }));
    expect(campaign.tracking).toBeUndefined();
  });
});

describe('setup steps', () => {
  test('lists only pending steps for a feature', () => {
    const steps: SetupStepView[] = SETUP_STEPS.map(step => ({
      ...step,
      status: step.id === 'linkedin-app' ? 'pending' : 'done',
    }));
    expect(setupStepsForFeature(steps, 'linkedin').map(step => step.id)).toEqual(['linkedin-app']);
    expect(setupStepsForFeature(steps, 'tiktok')).toEqual([]);
  });

  test('every step belongs to at least one feature and has an explanation', () => {
    for (const step of SETUP_STEPS) {
      expect(step.features.length).toBeGreaterThan(0);
      expect(step.why.length).toBeGreaterThan(0);
    }
  });
});
