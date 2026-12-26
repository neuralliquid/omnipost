'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Button from '@/components/ui/Button';
import styles from '@/styles/Campaign.module.css';

export default function HouseOfVeritasImport() {
  const router = useRouter();
  const [json, setJson] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/campaigns/import/house-of-veritas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: json,
      });
      const result = (await response.json().catch(() => null)) as {
        campaign?: { id: string };
        message?: string;
      } | null;
      if (!response.ok || !result?.campaign?.id) {
        setMessage(result?.message ?? 'The sale draft could not be imported.');
        return;
      }
      router.push(`/campaigns/${encodeURIComponent(result.campaign.id)}`);
    } catch {
      setMessage('Import failed. Check your connection and retry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className={styles.form}>
      <summary>Import a House of Veritas sale draft</summary>
      <form onSubmit={submit}>
        <p>
          Paste the sale export into your own OmniPost account. This creates only an editable draft.
          Nothing is approved, scheduled, or sent. Marketplace and WhatsApp remain manual.
        </p>
        <label className={styles.formLabel} htmlFor="hov-sale-json">
          Approved sale export (JSON)
        </label>
        <textarea
          id="hov-sale-json"
          className={styles.formInput}
          value={json}
          maxLength={24000}
          rows={6}
          required
          onChange={event => {
            setJson(event.target.value);
            setConfirmed(false);
          }}
        />
        <p>
          Attach separately vetted media during review. Do not paste private photo links, buyer
          details, personal contact details, or credentials. A changed sale revision gets a separate
          draft; check and withdraw outdated posts yourself.
        </p>
        <label>
          <input
            type="checkbox"
            required
            checked={confirmed}
            onChange={event => setConfirmed(event.target.checked)}
          />
          I am authorised to use these public listing details and the business contact in my
          account.
        </label>
        {message ? <p role="alert">{message}</p> : null}
        <div className={styles.headerActions}>
          <Button type="submit" variant="secondary" disabled={busy || !confirmed || !json.trim()}>
            {busy ? 'Importing...' : 'Create or reopen sale draft'}
          </Button>
        </div>
      </form>
    </details>
  );
}
