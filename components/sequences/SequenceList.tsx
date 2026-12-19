/**
 * Sequence List Component
 * Displays a list of outreach sequences with filtering
 */

'use client';

import React, { useState, useEffect, useCallback } from 'react';
import type { Sequence } from '@/types/sequence';
import { SequenceCard } from './SequenceCard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { ErrorBanner } from '@/components/ui/ErrorBanner';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import styles from '@/styles/Sequences.module.css';

interface SequenceListProps {
  onCreateNew?: () => void;
  onEdit?: (sequence: Sequence) => void;
  onView?: (sequence: Sequence) => void;
}

type SequenceStatus = 'all' | 'draft' | 'active' | 'paused' | 'completed' | 'archived';

export const SequenceList: React.FC<SequenceListProps> = ({ onCreateNew, onEdit, onView }) => {
  const [sequences, setSequences] = useState<Sequence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<SequenceStatus>('all');
  // The sequence waiting on the user's yes to be deleted.
  const [sequenceToDelete, setSequenceToDelete] = useState<Sequence | null>(null);

  const fetchSequences = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);

      const params = new URLSearchParams();
      if (statusFilter !== 'all') {
        params.append('status', statusFilter);
      }
      if (searchQuery) {
        params.append('search', searchQuery);
      }

      const response = await fetch(`/api/sequences?${params.toString()}`);
      if (!response.ok) {
        throw new Error('Failed to fetch sequences');
      }

      const data = await response.json();
      setSequences(data.data || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setLoading(false);
    }
  }, [statusFilter, searchQuery]);

  useEffect(() => {
    fetchSequences();
  }, [fetchSequences]);

  const statusAction = useAsyncAction(
    async (sequence: Sequence) => {
      const newStatus = sequence.status === 'active' ? 'paused' : 'active';
      const response = await fetch(`/api/sequences/${sequence.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!response.ok) {
        throw new Error(
          `"${sequence.name}" could not be ${newStatus === 'active' ? 'resumed' : 'paused'}. Please try again.`
        );
      }
    },
    { onSuccess: () => void fetchSequences() }
  );

  const duplicateAction = useAsyncAction(
    async (sequence: Sequence) => {
      const duplicateData = {
        name: `${sequence.name} (Copy)`,
        description: sequence.description,
        steps: sequence.steps.map(step => ({
          type: step.type,
          order: step.order,
          name: step.name,
          enabled: step.enabled,
          emailConfig: step.emailConfig,
          linkedinConfig: step.linkedinConfig,
          waitConfig: step.waitConfig,
          taskConfig: step.taskConfig,
          callConfig: step.callConfig,
          conditionConfig: step.conditionConfig,
        })),
        schedule: sequence.schedule,
        stopOnReply: sequence.stopOnReply,
        stopOnBounce: sequence.stopOnBounce,
      };

      const response = await fetch('/api/sequences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(duplicateData),
      });
      if (!response.ok) {
        throw new Error(`"${sequence.name}" could not be duplicated. Please try again.`);
      }
    },
    { onSuccess: () => void fetchSequences() }
  );

  const handleToggleStatus = (sequence: Sequence) => {
    duplicateAction.clearError();
    void statusAction.run(sequence);
  };

  const handleDuplicate = (sequence: Sequence) => {
    statusAction.clearError();
    void duplicateAction.run(sequence);
  };

  const handleDelete = (sequence: Sequence) => {
    setSequenceToDelete(sequence);
  };

  const confirmDelete = async () => {
    if (!sequenceToDelete) return;
    const { id, name } = sequenceToDelete;
    const response = await fetch(`/api/sequences/${id}`, { method: 'DELETE' });
    if (!response.ok) {
      throw new Error(`"${name}" could not be deleted. Please try again.`);
    }
    // Drop it locally rather than reloading, so the list doesn't flash a loading state.
    setSequences(prev => prev.filter(s => s.id !== id));
  };

  const actionError = statusAction.error ?? duplicateAction.error;
  const dismissActionError = () => {
    statusAction.clearError();
    duplicateAction.clearError();
  };

  const getStats = () => {
    const stats = {
      total: sequences.length,
      active: sequences.filter(s => s.status === 'active').length,
      totalEnrolled: sequences.reduce((sum, s) => sum + s.metrics.totalEnrolled, 0),
      totalReplies: sequences.reduce((sum, s) => sum + s.metrics.repliedLeads, 0),
    };
    return stats;
  };

  const stats = getStats();

  if (loading) {
    return (
      <div className={styles.loadingState}>
        <div className={styles.loadingSpinner} />
        <p>Loading sequences...</p>
      </div>
    );
  }

  if (error) {
    return (
      <ErrorBanner title="Sequences could not be loaded" message={error} onRetry={fetchSequences} />
    );
  }

  return (
    <div className={styles.sequenceListContainer}>
      <div className={styles.listHeader}>
        <h2 className={styles.listTitle}>Outreach Sequences</h2>
        {onCreateNew && (
          <button type="button" onClick={onCreateNew} className={styles.createButton}>
            + New Sequence
          </button>
        )}
      </div>

      <div className={styles.statsBar}>
        <div className={styles.stat}>
          <span className={styles.statValue}>{stats.total}</span>
          <span className={styles.statLabel}>Total</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statValue}>{stats.active}</span>
          <span className={styles.statLabel}>Active</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statValue}>{stats.totalEnrolled}</span>
          <span className={styles.statLabel}>Total Enrolled</span>
        </div>
        <div className={styles.stat}>
          <span className={styles.statValue}>{stats.totalReplies}</span>
          <span className={styles.statLabel}>Total Replies</span>
        </div>
      </div>

      {actionError ? (
        <ErrorBanner
          className={styles.actionError}
          message={actionError}
          onDismiss={dismissActionError}
        />
      ) : null}

      <div className={styles.filtersSection}>
        <input
          type="text"
          placeholder="Search sequences..."
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          className={styles.searchInput}
        />
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value as SequenceStatus)}
          className={styles.filterSelect}
        >
          <option value="all">All Status</option>
          <option value="draft">Draft</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="completed">Completed</option>
          <option value="archived">Archived</option>
        </select>
      </div>

      {sequences.length === 0 ? (
        <div className={styles.emptyState}>
          <h3 className={styles.emptyTitle}>No sequences found</h3>
          <p className={styles.emptyDescription}>
            {statusFilter !== 'all' || searchQuery
              ? 'Try adjusting your filters'
              : 'Create your first outreach sequence to get started'}
          </p>
          {!searchQuery && statusFilter === 'all' && onCreateNew && (
            <button type="button" onClick={onCreateNew} className={styles.createButton}>
              Create Sequence
            </button>
          )}
        </div>
      ) : (
        <div className={styles.sequenceGrid}>
          {sequences.map(sequence => (
            <SequenceCard
              key={sequence.id}
              sequence={sequence}
              onEdit={onEdit}
              onView={onView}
              onToggleStatus={handleToggleStatus}
              onDuplicate={handleDuplicate}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={sequenceToDelete !== null}
        title={sequenceToDelete ? `Delete "${sequenceToDelete.name}"?` : 'Delete this sequence?'}
        description="This can't be undone."
        confirmLabel="Delete sequence"
        pendingLabel="Deleting…"
        tone="danger"
        onConfirm={confirmDelete}
        onClose={() => setSequenceToDelete(null)}
      />
    </div>
  );
};

export default SequenceList;
