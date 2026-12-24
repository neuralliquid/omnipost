'use client';

/**
 * Import campaign with AI
 *
 * The member pastes a campaign plan. The server sends it through the Sluice gateway and
 * returns a draft campaign. The member reviews and edits each post before the draft is
 * created; nothing is saved, approved or scheduled until then.
 */

import { useState } from 'react';
import Button from '@/components/ui/Button';
import { PendingNotice } from '@/components/setup/PendingNotice';
import type { Campaign } from '@/types/campaign';
import styles from '@/styles/Campaign.module.css';

interface DraftWarning {
  postIndex: number;
  platform: string;
  message: string;
}

interface ImportResponse {
  campaign: Campaign;
  warnings: DraftWarning[];
  draft: { openQuestions: string[] };
}

interface AiCampaignImportProps {
  readonly onCreate: (campaign: Campaign) => void;
  readonly onCancel: () => void;
}

const UTM_CAMPAIGN_PATTERN = /^[a-z0-9._-]{1,64}$/;

export function AiCampaignImport({ onCreate, onCancel }: AiCampaignImportProps) {
  const [plan, setPlan] = useState('');
  const [landingUrl, setLandingUrl] = useState('');
  const [utmCampaign, setUtmCampaign] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResponse | null>(null);

  const handleImport = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (utmCampaign && !UTM_CAMPAIGN_PATTERN.test(utmCampaign)) {
      setError('Use lowercase letters, numbers, dots, dashes or underscores for the UTM name.');
      return;
    }
    setIsImporting(true);
    try {
      const response = await fetch('/api/campaigns/import/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          plan,
          ...(landingUrl ? { landingUrl } : {}),
          ...(utmCampaign ? { utmCampaign } : {}),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | (ImportResponse & { message?: string })
        | null;
      if (!response.ok || !payload?.campaign) {
        setError(payload?.message ?? 'The plan could not be imported. Try again.');
        return;
      }
      setResult(payload);
    } catch {
      setError('The plan could not be imported. Check your connection and try again.');
    } finally {
      setIsImporting(false);
    }
  };

  const updateAdaptation = (contentIndex: number, adaptationIndex: number, text: string) => {
    setResult(current => {
      if (!current) return current;
      const contentItems = current.campaign.contentItems.map((item, itemIndex) =>
        itemIndex !== contentIndex
          ? item
          : {
              ...item,
              adaptations: item.adaptations.map((adaptation, index) =>
                index === adaptationIndex ? { ...adaptation, content: text } : adaptation
              ),
            }
      );
      return { ...current, campaign: { ...current.campaign, contentItems } };
    });
  };

  const updateName = (name: string) =>
    setResult(current =>
      current ? { ...current, campaign: { ...current.campaign, name } } : current
    );

  if (result) {
    const { campaign, warnings, draft } = result;
    return (
      <div className={styles.form}>
        <h2 className={styles.formTitle}>Review the imported campaign</h2>
        <p>
          Nothing is saved yet. Edit anything that needs it, then create the draft. Each post still
          needs your approval before it can be scheduled.
        </p>

        <div className={styles.formGroup}>
          <label className={styles.formLabel} htmlFor="ai-import-name">
            Campaign name
          </label>
          <input
            id="ai-import-name"
            className={styles.formInput}
            value={campaign.name}
            maxLength={500}
            onChange={event => updateName(event.target.value)}
          />
        </div>
        {campaign.description && <p>{campaign.description}</p>}
        {campaign.tracking ? (
          <p>
            Tracked links go to {campaign.tracking.landingUrl} as campaign &ldquo;
            {campaign.tracking.utmCampaign}&rdquo;.
          </p>
        ) : (
          <p>
            No landing page and UTM name yet. Add them on the campaign page before posts with links
            can be scheduled.
          </p>
        )}

        {draft.openQuestions.length > 0 && (
          <div className={styles.formGroupFull}>
            <h3>Questions the plan leaves open</h3>
            <ul>
              {draft.openQuestions.map(question => (
                <li key={question}>{question}</li>
              ))}
            </ul>
          </div>
        )}

        {campaign.contentItems.map((item, contentIndex) => (
          <section key={item.id} className={styles.formGroupFull}>
            <h3>{item.title}</h3>
            <p style={{ whiteSpace: 'pre-wrap' }}>{item.body}</p>
            {item.adaptations.map((adaptation, adaptationIndex) => {
              const itemWarnings = warnings.filter(
                warning =>
                  warning.postIndex === contentIndex && warning.platform === adaptation.platformId
              );
              const id = `ai-import-${item.id}-${adaptation.platformId}`;
              return (
                <div key={adaptation.variantId} className={styles.formGroup}>
                  <label className={styles.formLabel} htmlFor={id}>
                    {adaptation.platformName}
                    {adaptation.scheduledTime
                      ? `, ${new Date(adaptation.scheduledTime).toLocaleString()}`
                      : ''}{' '}
                    ({adaptation.content.length} characters)
                  </label>
                  <textarea
                    id={id}
                    className={styles.formTextarea}
                    value={adaptation.content}
                    aria-describedby={itemWarnings.length > 0 ? `${id}-warnings` : undefined}
                    onChange={event =>
                      updateAdaptation(contentIndex, adaptationIndex, event.target.value)
                    }
                  />
                  {itemWarnings.length > 0 ? (
                    <div id={`${id}-warnings`}>
                      {itemWarnings.map(warning => (
                        <span key={warning.message} className={styles.fieldErrorText}>
                          {warning.message}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </section>
        ))}

        <div className={styles.formActions}>
          <Button variant="secondary" onClick={() => setResult(null)}>
            Back to the plan
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Discard
          </Button>
          <Button
            variant="primary"
            disabled={!campaign.name.trim()}
            onClick={() => onCreate({ ...campaign, name: campaign.name.trim() })}
          >
            Create draft campaign
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleImport} className={styles.form}>
      <h2 className={styles.formTitle}>Import campaign with AI</h2>
      <PendingNotice features={['ai-import']} label="Import with AI" />
      <p>
        Paste the campaign plan as you would explain it to a colleague: the goal, audience,
        platforms, post ideas, dates and any outreach. You review every post before anything is
        saved.
      </p>
      <div className={styles.formGrid}>
        <div className={`${styles.formGroup} ${styles.formGroupFull}`}>
          <label className={styles.formLabel} htmlFor="ai-import-plan">
            Campaign plan
          </label>
          <textarea
            id="ai-import-plan"
            className={styles.formTextarea}
            style={{ minHeight: 240 }}
            value={plan}
            maxLength={20_000}
            required
            onChange={event => setPlan(event.target.value)}
          />
        </div>
        <div className={styles.formGroup}>
          <label className={styles.formLabel} htmlFor="ai-import-landing">
            Landing page (optional)
          </label>
          <input
            id="ai-import-landing"
            type="url"
            className={styles.formInput}
            placeholder="https://"
            value={landingUrl}
            onChange={event => setLandingUrl(event.target.value.trim())}
          />
        </div>
        <div className={styles.formGroup}>
          <label className={styles.formLabel} htmlFor="ai-import-utm">
            UTM campaign name (optional)
          </label>
          <input
            id="ai-import-utm"
            className={styles.formInput}
            value={utmCampaign}
            onChange={event => setUtmCampaign(event.target.value.trim().toLowerCase())}
          />
        </div>
      </div>
      {error && (
        <p role="alert" className={styles.fieldErrorText}>
          {error}
        </p>
      )}
      <div className={styles.formActions}>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="primary" type="submit" disabled={isImporting || plan.trim().length < 20}>
          {isImporting ? 'Importing…' : 'Import plan'}
        </Button>
      </div>
    </form>
  );
}

export default AiCampaignImport;
