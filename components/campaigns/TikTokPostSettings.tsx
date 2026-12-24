/**
 * TikTok post settings, laid out the way TikTok's Content Sharing Guidelines ask:
 * the account the post goes to, a privacy choice with no default, interactions
 * the person turns on themselves, commercial content disclosure, a preview, and
 * the declaration the person agrees to by scheduling.
 */

'use client';

import {
  commercialContentLabel,
  declarationNamesBrandedContentPolicy,
  TIKTOK_BRANDED_CONTENT_POLICY_URL,
  TIKTOK_MUSIC_USAGE_URL,
  tikTokPrivacyChoices,
  type TikTokCreatorSummary,
  type TikTokPostDraft,
  type TikTokPrivacyLevelValue,
} from '@/lib/platforms/tiktok/post-settings';
import styles from '@/styles/Campaign.module.css';

export interface TikTokPostSettingsProps {
  readonly id: string;
  readonly creator: TikTokCreatorSummary;
  readonly audited: boolean;
  readonly draft: TikTokPostDraft;
  readonly onChange: (draft: TikTokPostDraft) => void;
  readonly mediaKind: 'video' | 'photo' | null;
  readonly mediaUrls: readonly string[];
  readonly caption: string;
  readonly disabled?: boolean;
  /** The video's length in seconds, or null when the browser can't read it. */
  readonly onVideoDuration?: (url: string, seconds: number | null) => void;
}

const greyed = { opacity: 0.5 } as const;

function Interaction({
  id,
  label,
  checked,
  turnedOff,
  disabled,
  onChange,
}: Readonly<{
  id: string;
  label: string;
  checked: boolean;
  turnedOff: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}>) {
  return (
    <label htmlFor={id} style={turnedOff ? greyed : undefined}>
      <input
        id={id}
        type="checkbox"
        checked={checked && !turnedOff}
        disabled={disabled || turnedOff}
        onChange={event => onChange(event.target.checked)}
      />{' '}
      {label}
      {turnedOff ? ' (turned off in your TikTok settings)' : ''}
    </label>
  );
}

export function TikTokPostSettings({
  id,
  creator,
  audited,
  draft,
  onChange,
  mediaKind,
  mediaUrls,
  caption,
  disabled,
  onVideoDuration,
}: TikTokPostSettingsProps) {
  const choices = tikTokPrivacyChoices(creator, audited, draft);
  const commercial = draft.commercialContent;
  const label = commercialContentLabel(commercial);
  const set = (updates: Partial<TikTokPostDraft>) => onChange({ ...draft, ...updates });
  const setCommercial = (updates: Partial<TikTokPostDraft['commercialContent']>) => {
    const next = { ...commercial, ...updates };
    const brandedNow = next.enabled && next.brandedContent;
    // Branded content can't be private, so a private choice is cleared for the person to choose again.
    const privacyLevel = brandedNow && draft.privacyLevel === 'SELF_ONLY' ? '' : draft.privacyLevel;
    onChange({ ...draft, privacyLevel, commercialContent: next });
  };
  const videoUrl = mediaKind === 'video' ? mediaUrls[0] : undefined;
  const photoUrl = mediaKind === 'photo' ? mediaUrls[0] : undefined;

  return (
    <fieldset className={styles.formGroupFull} disabled={disabled}>
      <legend className={styles.formLabel}>
        TikTok post settings for {creator.nickname}
        {creator.username ? ` (@${creator.username})` : ''}
      </legend>

      <label className={styles.formLabel} htmlFor={`${id}-privacy`}>
        Who can see this post
      </label>
      <select
        id={`${id}-privacy`}
        className={styles.formInput}
        value={draft.privacyLevel}
        onChange={event =>
          set({ privacyLevel: event.target.value as TikTokPrivacyLevelValue | '' })
        }
      >
        <option value="" disabled>
          Choose who can see this post
        </option>
        {choices.map(choice => (
          <option key={choice.value} value={choice.value} disabled={choice.disabled}>
            {choice.label}
            {choice.note ? ` (${choice.note})` : ''}
          </option>
        ))}
      </select>
      {audited ? null : (
        <span>Until TikTok approves OmniPost, TikTok keeps every post private (Only me).</span>
      )}

      <div role="group" aria-labelledby={`${id}-allow`}>
        <span id={`${id}-allow`} className={styles.formLabel}>
          Allow people to
        </span>
        <Interaction
          id={`${id}-comment`}
          label="Comment"
          checked={draft.allowComment}
          turnedOff={creator.commentDisabled}
          onChange={allowComment => set({ allowComment })}
        />
        {mediaKind === 'photo' ? null : (
          <>
            <Interaction
              id={`${id}-duet`}
              label="Duet"
              checked={draft.allowDuet}
              turnedOff={creator.duetDisabled}
              onChange={allowDuet => set({ allowDuet })}
            />
            <Interaction
              id={`${id}-stitch`}
              label="Stitch"
              checked={draft.allowStitch}
              turnedOff={creator.stitchDisabled}
              onChange={allowStitch => set({ allowStitch })}
            />
          </>
        )}
      </div>

      <label htmlFor={`${id}-commercial`} className={styles.formLabel}>
        <input
          id={`${id}-commercial`}
          type="checkbox"
          role="switch"
          aria-checked={commercial.enabled}
          checked={commercial.enabled}
          onChange={event =>
            setCommercial(
              event.target.checked
                ? { enabled: true }
                : { enabled: false, yourBrand: false, brandedContent: false }
            )
          }
        />{' '}
        Disclose post content
      </label>
      <span>
        Turn this on to disclose that this post promotes goods or services in exchange for something
        of value. It could promote yourself, a third party, or both.
      </span>
      {commercial.enabled ? (
        <>
          <label htmlFor={`${id}-your-brand`}>
            <input
              id={`${id}-your-brand`}
              type="checkbox"
              checked={commercial.yourBrand}
              onChange={event => setCommercial({ yourBrand: event.target.checked })}
            />{' '}
            Your brand: you are promoting yourself or your own business.
          </label>
          <label htmlFor={`${id}-branded`}>
            <input
              id={`${id}-branded`}
              type="checkbox"
              checked={commercial.brandedContent}
              onChange={event => setCommercial({ brandedContent: event.target.checked })}
            />{' '}
            Branded content: you are promoting another brand or a third party.
          </label>
          {label ? (
            <span role="status">{label}</span>
          ) : (
            <span className={styles.fieldErrorText} role="status">
              You need to indicate if your content promotes yourself, a third party, or both.
            </span>
          )}
        </>
      ) : null}

      <span className={styles.formLabel}>Preview</span>
      {videoUrl ? (
        <video
          src={videoUrl}
          controls
          preload="metadata"
          style={{ maxWidth: '240px', maxHeight: '420px' }}
          onLoadedMetadata={event => {
            const seconds = event.currentTarget.duration;
            onVideoDuration?.(videoUrl, Number.isFinite(seconds) ? seconds : null);
          }}
          onError={() => onVideoDuration?.(videoUrl, null)}
        />
      ) : null}
      {photoUrl ? (
        <img src={photoUrl} alt="First photo of the post" style={{ maxWidth: '240px' }} />
      ) : null}
      <p style={{ whiteSpace: 'pre-wrap' }}>{caption}</p>
      <span>
        After the post is sent, TikTok can take a few minutes to process it before it shows on your
        profile.
      </span>

      <p>
        By posting, you agree to TikTok&apos;s{' '}
        {declarationNamesBrandedContentPolicy(commercial) ? (
          <>
            <a href={TIKTOK_BRANDED_CONTENT_POLICY_URL} target="_blank" rel="noreferrer">
              Branded Content Policy
            </a>{' '}
            and{' '}
          </>
        ) : null}
        <a href={TIKTOK_MUSIC_USAGE_URL} target="_blank" rel="noreferrer">
          Music Usage Confirmation
        </a>
        .
      </p>
    </fieldset>
  );
}

export default TikTokPostSettings;
