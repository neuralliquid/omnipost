/**
 * Campaign Form Component
 * Create or edit a campaign with platform and series selection
 */

'use client';

import React, { useState, useCallback } from 'react';
import { CreateCampaignInput, Campaign } from '@/types/campaign';
import { platforms as availablePlatforms } from '@/lib/config/platforms';
import { useSeries } from '@/hooks/useSeries';
import { Button, FormField } from '@/components/ui';
import styles from '@/styles/Campaign.module.css';

// Platform brand colors
const PLATFORM_COLORS: Record<string, string> = {
  twitter: '#1da1f2',
  linkedin: '#0077b5',
  facebook: '#1877f2',
  instagram: '#e4405f',
  'custom-channel': '#6b7280',
};

const UTM_CAMPAIGN_PATTERN = /^[a-z0-9._-]{1,64}$/;

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

interface CampaignFormProps {
  initialData?: Campaign;
  onSubmit: (data: CreateCampaignInput) => void;
  onCancel: () => void;
  isLoading?: boolean;
}

export const CampaignForm: React.FC<CampaignFormProps> = ({
  initialData,
  onSubmit,
  onCancel,
  isLoading = false,
}) => {
  const { series } = useSeries();
  const [formData, setFormData] = useState<CreateCampaignInput>({
    name: initialData?.name || '',
    description: initialData?.description || '',
    seriesIds: initialData?.seriesIds || [],
    platforms: initialData?.platforms.filter(p => p.enabled).map(p => p.platformId) || [],
    tags: initialData?.tags || [],
  });
  const [landingUrl, setLandingUrl] = useState(initialData?.tracking?.landingUrl || '');
  const [utmCampaign, setUtmCampaign] = useState(initialData?.tracking?.utmCampaign || '');
  const [tagInput, setTagInput] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});

  const validateForm = useCallback((): boolean => {
    const newErrors: Record<string, string> = {};

    if (!formData.name.trim()) {
      newErrors.name = 'Campaign name is required';
    } else if (formData.name.trim().length < 3) {
      newErrors.name = 'Campaign name must be at least 3 characters';
    }

    if (!formData.platforms || formData.platforms.length === 0) {
      newErrors.platforms = 'Select at least one platform';
    }

    const trimmedLanding = landingUrl.trim();
    const trimmedCampaign = utmCampaign.trim();
    if (trimmedLanding || trimmedCampaign) {
      if (!isHttpsUrl(trimmedLanding)) {
        newErrors.landingUrl = 'Enter the full landing page address, starting with https://';
      }
      if (!UTM_CAMPAIGN_PATTERN.test(trimmedCampaign)) {
        newErrors.utmCampaign =
          'Use lower-case letters, digits, dots, dashes or underscores, up to 64 characters';
      }
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  }, [formData.name, formData.platforms, landingUrl, utmCampaign]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (validateForm()) {
      const trimmedLanding = landingUrl.trim();
      const trimmedCampaign = utmCampaign.trim();
      onSubmit({
        ...formData,
        tracking:
          trimmedLanding && trimmedCampaign
            ? { landingUrl: trimmedLanding, utmCampaign: trimmedCampaign }
            : undefined,
      });
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: value }));
    if (errors[name]) {
      setErrors(prev => ({ ...prev, [name]: '' }));
    }
  };

  const togglePlatform = (platformId: string) => {
    setFormData(prev => ({
      ...prev,
      platforms: prev.platforms?.includes(platformId)
        ? prev.platforms.filter(id => id !== platformId)
        : [...(prev.platforms || []), platformId],
    }));
    if (errors.platforms) {
      setErrors(prev => ({ ...prev, platforms: '' }));
    }
  };

  const toggleSeries = (seriesId: string) => {
    setFormData(prev => ({
      ...prev,
      seriesIds: prev.seriesIds?.includes(seriesId)
        ? prev.seriesIds.filter(id => id !== seriesId)
        : [...(prev.seriesIds || []), seriesId],
    }));
  };

  const handleAddTag = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && tagInput.trim()) {
      e.preventDefault();
      const newTag = tagInput.trim().toLowerCase();
      if (!formData.tags?.includes(newTag)) {
        setFormData(prev => ({
          ...prev,
          tags: [...(prev.tags || []), newTag],
        }));
      }
      setTagInput('');
    }
  };

  const removeTag = (tagToRemove: string) => {
    setFormData(prev => ({
      ...prev,
      tags: prev.tags?.filter(tag => tag !== tagToRemove) || [],
    }));
  };

  return (
    <form onSubmit={handleSubmit} className={styles.form}>
      <h2 className={styles.formTitle}>{initialData ? 'Edit Campaign' : 'Create New Campaign'}</h2>

      <div className={styles.formGrid}>
        {/* Campaign Name */}
        <FormField label="Campaign Name" required error={errors.name}>
          <input
            name="name"
            type="text"
            value={formData.name}
            onChange={handleInputChange}
            className={`${styles.formInput} ${errors.name ? styles.inputError : ''}`}
            placeholder="e.g., Q1 Product Launch"
          />
        </FormField>

        {/* Tags */}
        <FormField label="Tags" hint="Press Enter to add a tag">
          <input
            type="text"
            value={tagInput}
            onChange={e => setTagInput(e.target.value)}
            onKeyDown={handleAddTag}
            className={styles.formInput}
            placeholder="Add tags..."
          />
          {formData.tags && formData.tags.length > 0 ? (
            <div className={styles.tagList} style={{ marginTop: '0.5rem' }}>
              {formData.tags.map(tag => (
                <button
                  key={tag}
                  type="button"
                  className={styles.tag}
                  onClick={() => removeTag(tag)}
                  aria-label={`Remove tag ${tag}`}
                >
                  {tag} ×
                </button>
              ))}
            </div>
          ) : null}
        </FormField>

        {/* Description */}
        <div className={styles.formGroupFull}>
          <FormField label="Description">
            <textarea
              name="description"
              value={formData.description}
              onChange={handleInputChange}
              className={styles.formTextarea}
              placeholder="Describe your campaign goals and strategy..."
              rows={4}
            />
          </FormField>
        </div>

        {/* Tracked links */}
        <FormField
          label="Landing page"
          hint="Where posts, ads and outreach send people, for example https://mystira.app/"
          error={errors.landingUrl}
        >
          <input
            name="landingUrl"
            type="url"
            value={landingUrl}
            onChange={e => {
              setLandingUrl(e.target.value);
              if (errors.landingUrl) setErrors(prev => ({ ...prev, landingUrl: '' }));
            }}
            className={`${styles.formInput} ${errors.landingUrl ? styles.inputError : ''}`}
            placeholder="https://"
          />
        </FormField>

        <FormField
          label="UTM campaign name"
          hint="The campaign name your landing site's tracking reports on"
          error={errors.utmCampaign}
        >
          <input
            name="utmCampaign"
            type="text"
            value={utmCampaign}
            onChange={e => {
              setUtmCampaign(e.target.value);
              if (errors.utmCampaign) setErrors(prev => ({ ...prev, utmCampaign: '' }));
            }}
            className={`${styles.formInput} ${errors.utmCampaign ? styles.inputError : ''}`}
            placeholder="e.g., home_marketing_2027q1"
          />
        </FormField>

        {/* Platform Selection */}
        <div className={styles.formGroupFull}>
          <FormField label="Target Platforms" required error={errors.platforms}>
            <fieldset className={styles.platformSelection} aria-label="Target platforms">
              <legend className="sr-only">Select target platforms</legend>
              {availablePlatforms.map(platform => (
                <label
                  key={platform.slug}
                  className={`${styles.platformOption} ${
                    formData.platforms?.includes(platform.slug) ? styles.selected : ''
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={formData.platforms?.includes(platform.slug) || false}
                    onChange={() => togglePlatform(platform.slug)}
                    aria-label={`Select platform: ${platform.name}`}
                  />
                  <span
                    className={styles.platformLogo}
                    style={{
                      backgroundColor: PLATFORM_COLORS[platform.slug] || '#e2e8f0',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'white',
                      fontWeight: 'bold',
                    }}
                  >
                    {platform.name.charAt(0)}
                  </span>
                  <span className={styles.platformName}>{platform.name}</span>
                </label>
              ))}
            </fieldset>
          </FormField>
        </div>

        {/* Series Selection */}
        {series.length > 0 ? (
          <div className={styles.formGroupFull}>
            <FormField
              label="Link to Content Series"
              hint="Connect this campaign to your content series"
            >
              <fieldset className={styles.seriesSelection} aria-label="Content series">
                <legend className="sr-only">Select content series</legend>
                {series.map(s => (
                  <label
                    key={s.id}
                    className={`${styles.seriesOption} ${
                      formData.seriesIds?.includes(s.id) ? styles.selected : ''
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={formData.seriesIds?.includes(s.id) || false}
                      onChange={() => toggleSeries(s.id)}
                      className="visually-hidden"
                      aria-label={`Select series: ${s.title}`}
                    />
                    <svg
                      width="20"
                      height="20"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
                      />
                    </svg>
                    <div>
                      <div className={styles.seriesTitle}>{s.title}</div>
                      {s.description ? (
                        <div className={styles.seriesDescription}>
                          {s.description.substring(0, 50)}
                          {s.description.length > 50 ? '...' : ''}
                        </div>
                      ) : null}
                    </div>
                  </label>
                ))}
              </fieldset>
            </FormField>
          </div>
        ) : null}
      </div>

      <div className={styles.formActions}>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={isLoading}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={isLoading}
          leftIcon={
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path d="M20 6L9 17l-5-5" />
            </svg>
          }
        >
          {initialData ? 'Update Campaign' : 'Create Campaign'}
        </Button>
      </div>
    </form>
  );
};

export default CampaignForm;
