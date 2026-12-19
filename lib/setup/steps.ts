/**
 * Manual setup steps.
 *
 * Some parts of a campaign depend on work done outside OmniPost: creating developer
 * apps, passing a platform's review, or adding storage. Each step here says what the
 * work is and who does it. Features that depend on a step show a "Still pending"
 * notice linking to the step on the setup page until it is done.
 *
 * This module is safe to import from client components: it holds no secrets and reads
 * no environment variables. lib/setup/status.ts works out each step's status.
 */

export type SetupStepId =
  | 'token-encryption'
  | 'linkedin-app'
  | 'linkedin-connect'
  | 'ai-import'
  | 'media-storage'
  | 'meta-app'
  | 'meta-review'
  | 'meta-connect'
  | 'instagram-connect'
  | 'tiktok-app'
  | 'tiktok-audit'
  | 'tiktok-domain'
  | 'tiktok-connect'
  | 'paid-ads'
  | 'outreach-list';

export type SetupFeature =
  | 'linkedin'
  | 'facebook'
  | 'instagram'
  | 'tiktok'
  | 'ai-import'
  | 'ai-assist'
  | 'media'
  | 'paid-ads'
  | 'outreach';

/** done: nothing left. pending: blocks the feature. outside: done outside OmniPost by design. */
export type SetupStepStatus = 'done' | 'pending' | 'outside';

export interface SetupStepDefinition {
  id: SetupStepId;
  title: string;
  /** Who does the step: an administrator of the deployment, or the member using OmniPost. */
  owner: 'admin' | 'member';
  why: string;
  steps: readonly string[];
  externalLink?: { label: string; href: string };
  inAppLink?: { label: string; href: string };
  features: readonly SetupFeature[];
}

export interface SetupStepView extends SetupStepDefinition {
  status: SetupStepStatus;
}

export const SETUP_PAGE_PATH = '/setup';

export function setupStepHref(id: SetupStepId): string {
  return `${SETUP_PAGE_PATH}#${id}`;
}

export const SETUP_STEPS: readonly SetupStepDefinition[] = [
  {
    id: 'token-encryption',
    title: 'Add the platform token encryption key',
    owner: 'admin',
    why: 'Platform sign-ins are stored encrypted, so no platform can be connected without this key.',
    steps: [
      'Generate 32 random bytes and base64-encode them, for example with: openssl rand -base64 32',
      'Store the value as PLATFORM_TOKEN_ENCRYPTION_KEY in the deployment secrets and redeploy.',
    ],
    features: ['linkedin', 'facebook', 'instagram', 'tiktok'],
  },
  {
    id: 'linkedin-app',
    title: 'Create the LinkedIn developer app',
    owner: 'admin',
    why: 'Posting to a LinkedIn profile goes through a LinkedIn app that OmniPost signs in with.',
    steps: [
      'Create an app in the LinkedIn developer portal. LinkedIn asks for a LinkedIn Page to link it to, and an admin of that Page has to verify the link.',
      'Add the products "Share on LinkedIn" and "Sign In with LinkedIn using OpenID Connect".',
      'Add the redirect URL <site>/api/platforms/linkedin/callback under Auth.',
      'Store the Client ID and Client Secret as LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET and redeploy.',
    ],
    externalLink: {
      label: 'LinkedIn developer portal',
      href: 'https://www.linkedin.com/developers/apps',
    },
    features: ['linkedin'],
  },
  {
    id: 'linkedin-connect',
    title: 'Connect your LinkedIn profile',
    owner: 'member',
    why: 'Posts go out from the profile you connect. LinkedIn asks you to sign in again about every 60 days.',
    steps: ['Open Platform Connections and choose Connect on LinkedIn.'],
    inAppLink: { label: 'Platform Connections', href: '/settings/platforms' },
    features: ['linkedin'],
  },
  {
    id: 'ai-import',
    title: 'Connect OmniPost to the Sluice AI gateway',
    owner: 'admin',
    why: 'AI suggestions (improve a draft, adapt it for a platform, suggest hashtags and series outlines) and Import campaign with AI all go through Sluice. You always review a suggestion before it is used.',
    steps: [
      'Set SLUICE_GATEWAY_URL to the Sluice address and SLUICE_API_KEY to a Sluice key, then redeploy. On the Celladore deploy, add the key to Key Vault as the secret omnipost-sluice-api-key and the deploy sets both for you.',
      'Optionally set SLUICE_CAMPAIGN_IMPORT_MODEL and SLUICE_ASSIST_MODEL to Sluice model aliases. The default is "premium".',
    ],
    features: ['ai-import', 'ai-assist'],
  },
  {
    id: 'media-storage',
    title: 'Add storage for images and videos',
    owner: 'admin',
    why: 'Instagram, TikTok and Facebook fetch media from a public web address, so uploads need somewhere to live.',
    steps: [
      'On the Celladore deploy, run the Terraform apply, then redeploy. The apply creates a private storage container that the app signs in to with its own identity, and the deploy points OmniPost at it. Files are then served from this site under /media.',
      'Elsewhere, set MEDIA_STORAGE_CONTAINER_URL to a private container the app identity can write to and MEDIA_PUBLIC_BASE_URL to <site>/media, or use AZURE_MEDIA_CONTAINER_SAS_URL with a public container and its address as MEDIA_PUBLIC_BASE_URL.',
    ],
    features: ['media', 'instagram', 'tiktok'],
  },
  {
    id: 'meta-app',
    title: 'Create the Meta developer app',
    owner: 'admin',
    why: 'Posting to a Facebook Page and its Instagram account goes through a Meta app.',
    steps: [
      'Create a Business app in Meta for Developers and add the Facebook Login for Business product.',
      'Add the redirect URL <site>/api/platforms/meta/callback under Facebook Login settings.',
      'Store the App ID and App Secret as META_APP_ID and META_APP_SECRET and redeploy.',
    ],
    externalLink: { label: 'Meta for Developers', href: 'https://developers.facebook.com/apps' },
    features: ['facebook', 'instagram'],
  },
  {
    id: 'meta-review',
    title: 'Get Meta to approve publishing',
    owner: 'admin',
    why: 'Until Meta approves the publishing permissions, only people with a role on the app can post through it.',
    steps: [
      'While waiting, add the person who posts as a Tester on the app under App roles, and have them accept the invite.',
      'Complete Business Verification for the business that owns the app.',
      'Request Advanced Access for pages_manage_posts, pages_read_engagement, pages_show_list, instagram_basic and instagram_content_publish in App Review.',
      'Once approved, set META_APP_REVIEW_APPROVED=true and redeploy.',
    ],
    externalLink: { label: 'Meta for Developers', href: 'https://developers.facebook.com/apps' },
    features: ['facebook', 'instagram'],
  },
  {
    id: 'meta-connect',
    title: 'Connect your Facebook Page',
    owner: 'member',
    why: 'Facebook posts go out from the Page you pick.',
    steps: ['Open Platform Connections and choose Connect on Facebook, then pick the Page.'],
    inAppLink: { label: 'Platform Connections', href: '/settings/platforms' },
    features: ['facebook'],
  },
  {
    id: 'instagram-connect',
    title: 'Connect your Instagram account',
    owner: 'member',
    why: 'Instagram posts go out from the professional account linked to your Facebook Page, and only if you allow the Instagram permissions when you connect.',
    steps: [
      'Make sure your Instagram account is a business or creator account linked to your Facebook Page.',
      'Open Platform Connections and choose Connect on Instagram. Keep the Instagram permissions ticked in the Meta dialog.',
    ],
    inAppLink: { label: 'Platform Connections', href: '/settings/platforms' },
    features: ['instagram'],
  },
  {
    id: 'tiktok-app',
    title: 'Create the TikTok developer app',
    owner: 'admin',
    why: 'Posting to TikTok goes through a TikTok app with the Content Posting API.',
    steps: [
      'Create an app in the TikTok developer portal and add Login Kit and the Content Posting API (Direct Post).',
      'Add the redirect URL <site>/api/platforms/tiktok/callback and the scopes user.info.basic and video.publish.',
      'Store the Client key and Client secret as TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET and redeploy.',
    ],
    externalLink: { label: 'TikTok for Developers', href: 'https://developers.tiktok.com/apps' },
    features: ['tiktok'],
  },
  {
    id: 'tiktok-audit',
    title: 'Pass the TikTok app audit',
    owner: 'admin',
    why: 'Until TikTok audits the app, everything it posts is visible only to the account owner.',
    steps: [
      'Submit the app for review in the TikTok developer portal and request the Direct Post audit.',
      'Once approved, set TIKTOK_APP_AUDITED=true and redeploy.',
    ],
    externalLink: { label: 'TikTok for Developers', href: 'https://developers.tiktok.com/apps' },
    features: ['tiktok'],
  },
  {
    id: 'tiktok-domain',
    title: 'Verify the media domain with TikTok',
    owner: 'admin',
    why: 'TikTok only pulls videos from a web address whose domain the app has verified.',
    steps: [
      'In the TikTok developer portal, add the domain of MEDIA_PUBLIC_BASE_URL under URL properties and verify it.',
      'Once verified, set TIKTOK_MEDIA_DOMAIN_VERIFIED=true and redeploy.',
    ],
    externalLink: { label: 'TikTok for Developers', href: 'https://developers.tiktok.com/apps' },
    features: ['tiktok'],
  },
  {
    id: 'tiktok-connect',
    title: 'Connect your TikTok account',
    owner: 'member',
    why: 'Posts go out from the TikTok account you connect.',
    steps: ['Open Platform Connections and choose Connect on TikTok.'],
    inAppLink: { label: 'Platform Connections', href: '/settings/platforms' },
    features: ['tiktok'],
  },
  {
    id: 'paid-ads',
    title: 'Run paid ads in Meta and TikTok Ads Manager',
    owner: 'member',
    why: 'OmniPost does not buy ads. Paste the campaign tracking link for each ad so its results are counted.',
    steps: [
      'Open the campaign in OmniPost and copy the tracked link for the Facebook, Instagram or TikTok ad.',
      'Use it as the ad destination in Meta Ads Manager or TikTok Ads Manager.',
    ],
    externalLink: { label: 'Meta Ads Manager', href: 'https://adsmanager.facebook.com' },
    inAppLink: { label: 'Campaigns', href: '/campaigns' },
    features: ['paid-ads'],
  },
  {
    id: 'outreach-list',
    title: 'Connect the outreach contact list',
    owner: 'admin',
    why: 'Outreach contacts and their status are kept in an Airtable base.',
    steps: [
      'Set AIRTABLE_API_KEY, AIRTABLE_BASE_ID and AIRTABLE_TABLE_NAME for the outreach base and redeploy.',
      'Until then, send outreach yourself using the tracked email and share links on the campaign page.',
    ],
    inAppLink: { label: 'Campaigns', href: '/campaigns' },
    features: ['outreach'],
  },
];

export function setupStepsForFeature(
  steps: readonly SetupStepView[],
  feature: SetupFeature
): SetupStepView[] {
  return steps.filter(step => step.features.includes(feature) && step.status === 'pending');
}
