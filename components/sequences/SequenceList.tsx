/**
 * Sequence List Component
 * Displays a list of outreach sequences with filtering
 */

'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import type { Sequence } from '@/types/sequence';
import { SequenceCard } from './SequenceCard';
import { useConfirm } from '@/components/ui/useConfirm';
import { ErrorBanner } from '@/components/ui/ErrorBanner';
import { getErrorMessage } from '@/hooks/useAsyncAction';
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

  const [actionError, setActionError] = useState<string | null>(null);
  // Sequences with a pause, resume, duplicate or delete still running. Tracked per row, so a click
  // on one row is never dropped because another row is busy.
  const busySequenceIdsRef = useRef(new Set<string>());

  const runRowAction = async (sequence: Sequence, request: () => Promise<void>) => {
    const busy = busySequenceIdsRef.current;
    if (busy.has(sequence.id)) return;
    busy.add(sequence.id);
    setActionError(null);
    try {
      await request();
      void fetchSequences();
    } catch (err) {
      setActionError(getErrorMessage(err));
    } finally {
      busy.delete(sequence.id);
    }
  };

  const handleToggleStatus = (sequence: Sequence) => {
    const newStatus = sequence.status === 'active' ? 'paused' : 'active';
    void runRowAction(sequence, async () => {
      const response = await fetch(`/api/sequences/${sequence.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (!response.ok) {
        const verb = newStatus === 'active' ? 'resumed' : 'paused';
        throw new Error(`"${sequence.name}" could not be ${verb}. Please try again.`);
      }
    });
  };

  const handleDuplicate = (sequence: Sequence) => {
    void runRowAction(sequence, async () => {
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
    });
  };

  const { confirm, dialog: confirmDialog } = useConfirm();

  const handleDelete = async (sequence: Sequence) => {
    const confirmed = await confirm({
      title: `Delete "${sequence.name}"?`,
      description: 'The sequence and its steps will be removed. This cannot be undone.',
      confirmLabel: 'Delete sequence',
    });
    if (!confirmed) {
      return;
    }

    await runRowAction(sequence, async () => {
      const response = await fetch(`/api/sequences/${sequence.id}`, {
        method: 'DELETE',
      });
      if (!response.ok) {
        throw new Error(`"${sequence.name}" could not be deleted. Please try again.`);
      }
    });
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
        {/* A refresh can start while a confirmation is open; its prompt must stay answerable. */}
        {confirmDialog}
      </div>
    );
  }

  if (error) {
    return (
      <>
        <ErrorBanner
          title="Sequences could not be loaded"
          message={error}
          onRetry={fetchSequences}
        />
        {confirmDialog}
      </>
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
          onDismiss={() => setActionError(null)}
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
      {confirmDialog}
    </div>
  );
};

export default SequenceList;
