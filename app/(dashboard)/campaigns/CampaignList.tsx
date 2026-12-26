/**
 * Campaign List Client Component
 * Handles interactive campaign management with Grid & Kanban Board views
 */

'use client';

import { useState } from 'react';
import Link from 'next/link';
import AiCampaignImport from '@/components/campaigns/AiCampaignImport';
import HouseOfVeritasImport from '@/components/campaigns/HouseOfVeritasImport';
import { CampaignCard, CampaignForm, CampaignSaveStatus, EmptyState } from '@/components/campaigns';
import { Button, LoadingSpinner, useToast } from '@/components/ui';
import { useCampaign } from '@/hooks/useCampaign';
import { useAuth } from '@/components/providers/AuthProvider';
import { Campaign, CampaignStatus, CreateCampaignInput } from '@/types/campaign';
import styles from '@/styles/Campaign.module.css';

const STATUS_FILTERS: { label: string; value: CampaignStatus | 'all' }[] = [
  { label: 'All', value: 'all' },
  { label: 'Draft', value: 'draft' },
  { label: 'Scheduled', value: 'scheduled' },
  { label: 'Active', value: 'active' },
  { label: 'Paused', value: 'paused' },
  { label: 'Completed', value: 'completed' },
];

const KANBAN_STAGES: {
  label: string;
  status: CampaignStatus;
  icon: string;
  nextStatus?: CampaignStatus;
  nextLabel?: string;
}[] = [
  { label: 'Draft', status: 'draft', icon: '📝', nextStatus: 'scheduled', nextLabel: 'Schedule →' },
  {
    label: 'Scheduled',
    status: 'scheduled',
    icon: '⏱️',
    nextStatus: 'active',
    nextLabel: 'Activate →',
  },
  {
    label: 'Active',
    status: 'active',
    icon: '🚀',
    nextStatus: 'completed',
    nextLabel: 'Complete →',
  },
  { label: 'Paused', status: 'paused', icon: '⏸️', nextStatus: 'active', nextLabel: 'Resume →' },
  { label: 'Completed', status: 'completed', icon: '✓' },
];

/**
 * Kanban Board Component
 */
function CampaignKanbanBoard({
  campaigns,
  onMoveStage,
}: Readonly<{
  campaigns: Campaign[];
  onMoveStage?: (campaignId: string, fromStatus: CampaignStatus, toStatus: CampaignStatus) => void;
}>) {
  return (
    <div className={styles.kanbanBoard}>
      {KANBAN_STAGES.map(stage => {
        const stageCampaigns = campaigns.filter(c => c.status === stage.status);
        return (
          <div key={stage.status} className={styles.kanbanColumn}>
            <div className={styles.kanbanColumnHeader}>
              <span className={styles.kanbanColumnTitle}>
                <span aria-hidden="true">{stage.icon}</span> {stage.label}
              </span>
              <span className={styles.kanbanBadge}>{stageCampaigns.length}</span>
            </div>

            <div className={styles.kanbanCardsList}>
              {stageCampaigns.length === 0 ? (
                <div
                  style={{
                    padding: '1.5rem 0.5rem',
                    textAlign: 'center',
                    color: 'var(--color-text-muted)',
                    fontSize: '0.8rem',
                  }}
                >
                  No campaigns in {stage.label.toLowerCase()}
                </div>
              ) : (
                stageCampaigns.map(c => (
                  <div key={c.id} className={styles.kanbanCard}>
                    <Link
                      href={`/campaigns/${c.id}`}
                      style={{ textDecoration: 'none', color: 'inherit' }}
                    >
                      <h4 className={styles.kanbanCardTitle}>{c.name}</h4>
                    </Link>
                    <div className={styles.kanbanPlatforms}>
                      {c.platforms && c.platforms.length > 0 ? (
                        c.platforms.map(p => (
                          <span key={p.platformId} className={styles.platformChip}>
                            {p.platformName}
                          </span>
                        ))
                      ) : (
                        <span className={styles.platformChip}>Multi-platform</span>
                      )}
                    </div>
                    <div className={styles.kanbanCardFooter}>
                      <span>{c.contentItems?.length || 0} contents</span>
                      {stage.nextStatus && onMoveStage ? (
                        <button
                          type="button"
                          className={styles.platformChip}
                          style={{
                            cursor: 'pointer',
                            border: '1px solid var(--color-primary)',
                            background: 'var(--color-primary-50)',
                          }}
                          onClick={e => {
                            e.stopPropagation();
                            if (stage.nextStatus) {
                              onMoveStage(c.id, c.status, stage.nextStatus);
                            }
                          }}
                        >
                          {stage.nextLabel}
                          <span className="sr-only">: {c.name}</span>
                        </button>
                      ) : (
                        <span>{new Date(c.updatedAt).toLocaleDateString()}</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Renders the campaign content based on viewMode, loading state and data
 */
function CampaignContent({
  isLoading,
  viewMode,
  campaigns,
  filteredCampaigns,
  onCreateClick,
  onClearFilter,
  onDelete,
  onDuplicate,
  onMoveStage,
}: Readonly<{
  isLoading: boolean;
  viewMode: 'grid' | 'kanban';
  campaigns: Campaign[];
  filteredCampaigns: Campaign[];
  onCreateClick: () => void;
  onClearFilter: () => void;
  onDelete?: (id: string) => boolean;
  onDuplicate?: (id: string) => Campaign | null;
  onMoveStage?: (campaignId: string, fromStatus: CampaignStatus, toStatus: CampaignStatus) => void;
}>) {
  if (isLoading) {
    return (
      <div className={styles.loadingContainer}>
        <LoadingSpinner size="lg" label="Loading campaigns..." />
      </div>
    );
  }

  if (campaigns.length === 0) {
    return <EmptyState onCreateClick={onCreateClick} />;
  }

  if (viewMode === 'kanban') {
    return <CampaignKanbanBoard campaigns={campaigns} onMoveStage={onMoveStage} />;
  }

  if (filteredCampaigns.length === 0) {
    return (
      <div className={styles.emptyState}>
        <p>No campaigns match the selected filter.</p>
        <Button variant="secondary" onClick={onClearFilter}>
          Clear Filter
        </Button>
      </div>
    );
  }

  return (
    <div className={styles.campaignGrid}>
      {filteredCampaigns.map(campaign => (
        <CampaignCard
          key={campaign.id}
          campaign={campaign}
          onDelete={onDelete}
          onDuplicate={onDuplicate}
        />
      ))}
    </div>
  );
}

export default function CampaignList() {
  const {
    campaigns,
    isLoading,
    error,
    saveState,
    saveError,
    lastSavedAt,
    retrySave,
    createCampaign,
    deleteCampaign,
    duplicateCampaign,
    updateStatus,
    addImportedCampaign,
  } = useCampaign();
  const { isAuthenticated } = useAuth();
  const toast = useToast();

  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [viewMode, setViewMode] = useState<'grid' | 'kanban'>('grid');
  const [statusFilter, setStatusFilter] = useState<CampaignStatus | 'all'>('all');

  const handleCreateCampaign = (data: CreateCampaignInput) => {
    createCampaign(data);
    setShowForm(false);
    // Saving runs in the background; the save status line says when it lands or fails.
    toast.info('Campaign added. Saving...', 4000);
  };

  const handleImportedCampaign = (campaign: Campaign) => {
    addImportedCampaign(campaign);
    setShowImport(false);
    toast.success(
      `${campaign.name} was added as a draft. Open it to review each post before scheduling.`,
      6000
    );
  };

  const handleMoveStage = (
    campaignId: string,
    fromStatus: CampaignStatus,
    toStatus: CampaignStatus
  ) => {
    updateStatus(campaignId, toStatus);
    toast.info(`Campaign moved to ${toStatus.toUpperCase()}. Saving...`, 6000, {
      label: 'Undo',
      onClick: () => {
        updateStatus(campaignId, fromStatus);
        toast.info(`Reverted campaign to ${fromStatus.toUpperCase()}`);
      },
    });
  };

  const filteredCampaigns =
    statusFilter === 'all' ? campaigns : campaigns.filter(c => c.status === statusFilter);

  return (
    <>
      <div className={styles.container}>
        <h1 className={styles.pageTitle}>Campaigns</h1>
        <p className={styles.pageDescription}>
          Create and manage multi-platform content distribution campaigns. Link your content series,
          schedule posts, design creative flyers in the studio, and track engagement across all
          platforms.
        </p>

        {error ? (
          <div className={styles.errorMessage} role="alert">
            {error}
          </div>
        ) : null}

        <CampaignSaveStatus
          saveState={saveState}
          saveError={saveError}
          lastSavedAt={lastSavedAt}
          onRetry={retrySave}
        />

        {!showForm && !showImport && campaigns.length > 0 ? (
          <div className={styles.headerActions}>
            <div
              style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}
            >
              <div className={styles.viewModeToggle} role="group" aria-label="View Mode">
                <button
                  type="button"
                  className={`${styles.viewModeButton} ${viewMode === 'grid' ? styles.viewModeActive : ''}`}
                  onClick={() => setViewMode('grid')}
                  aria-pressed={viewMode === 'grid'}
                >
                  Grid View
                </button>
                <button
                  type="button"
                  className={`${styles.viewModeButton} ${viewMode === 'kanban' ? styles.viewModeActive : ''}`}
                  onClick={() => setViewMode('kanban')}
                  aria-pressed={viewMode === 'kanban'}
                >
                  Kanban Pipeline
                </button>
              </div>

              {viewMode === 'grid' && (
                <div className={styles.filterGroup} role="group" aria-label="Filter by status">
                  {STATUS_FILTERS.map(filter => (
                    <button
                      key={filter.value}
                      type="button"
                      onClick={() => setStatusFilter(filter.value)}
                      aria-pressed={statusFilter === filter.value}
                      className={`${styles.filterButton} ${
                        statusFilter === filter.value ? styles.active : ''
                      }`}
                    >
                      {filter.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {isAuthenticated && (
              <Button
                variant="primary"
                onClick={() => setShowForm(true)}
                leftIcon={
                  <svg
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 4v16m8-8H4"
                    />
                  </svg>
                }
              >
                New Campaign
              </Button>
            )}
          </div>
        ) : null}

        {isAuthenticated && !showForm && !showImport ? (
          <div className={styles.headerActions}>
            <Button variant="secondary" onClick={() => setShowImport(true)}>
              Import campaign with AI
            </Button>
          </div>
        ) : null}

        {isAuthenticated && !showForm && !showImport ? <HouseOfVeritasImport /> : null}

        {showImport ? (
          <AiCampaignImport
            onCreate={handleImportedCampaign}
            onCancel={() => setShowImport(false)}
          />
        ) : null}

        {showForm ? (
          <CampaignForm onSubmit={handleCreateCampaign} onCancel={() => setShowForm(false)} />
        ) : null}

        <CampaignContent
          isLoading={isLoading}
          viewMode={viewMode}
          campaigns={campaigns}
          filteredCampaigns={filteredCampaigns}
          onCreateClick={() => setShowForm(true)}
          onClearFilter={() => setStatusFilter('all')}
          onDelete={isAuthenticated ? deleteCampaign : undefined}
          onDuplicate={isAuthenticated ? duplicateCampaign : undefined}
          onMoveStage={isAuthenticated ? handleMoveStage : undefined}
        />

        <div className={styles.navigationLinks}>
          <Link href="/series" className={styles.navLink}>
            ← Manage Content Series
          </Link>
          <Link href="/dashboard" className={styles.navLink}>
            View Dashboard →
          </Link>
        </div>
      </div>
    </>
  );
}
