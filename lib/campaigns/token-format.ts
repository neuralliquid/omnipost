/**
 * Campaign link token format, shared by OmniPost and the landing site.
 *
 * A token is 2 to 16 lower-case letters or digits, the only shape the landing
 * site keeps from the `mtk` query parameter. OmniPost puts the same token in the
 * link and in its attribution record, so a visit can be traced to one post or ad.
 *
 * Tokens written before this format (`mtk_` followed by letters, digits or
 * underscores) are still accepted so existing attribution records keep counting.
 *
 * Safe to import from client components: no Node APIs.
 */

const CAMPAIGN_TOKEN = /^[a-z0-9]{2,16}$/;
const LEGACY_CAMPAIGN_TOKEN = /^mtk_[a-z0-9_]{1,124}$/;

/** The format new tokens are written in. */
export function isCampaignToken(value: unknown): value is string {
  return typeof value === 'string' && CAMPAIGN_TOKEN.test(value);
}

/** Any token OmniPost still counts: the current format or the legacy `mtk_` one. */
export function isAcceptedCampaignToken(value: unknown): value is string {
  return (
    typeof value === 'string' && (CAMPAIGN_TOKEN.test(value) || LEGACY_CAMPAIGN_TOKEN.test(value))
  );
}
