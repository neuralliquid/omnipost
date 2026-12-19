'use client';

/**
 * Task Board Page
 * Kanban-style task management board powered by baton MCP.
 */

import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react';
import styles from '@/styles/Tasks.module.css';
import type { Task, Project, CreateTaskInput } from '@/lib/integrations/baton';
import { Dialog } from '@/components/ui/Dialog';
import { ErrorBanner } from '@/components/ui/ErrorBanner';
import { useAsyncAction } from '@/hooks/useAsyncAction';
import { ComingSoonPanel } from '@/components/ui/ComingSoonBadge';
import { comingSoonFor } from '@/lib/features/maturity';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type TaskStatus = Task['status'];
type TaskPriority = Task['priority'];

interface TasksApiResponse {
  tasks: Task[];
  error?: string;
}

interface CreateTaskResponse {
  task: Task;
  error?: string;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const STATUS_COLUMNS: Array<{ key: TaskStatus; label: string; className: string }> = [
  { key: 'todo', label: 'To Do', className: styles.columnTodo },
  { key: 'in_progress', label: 'In Progress', className: styles.columnInProgress },
  { key: 'done', label: 'Done', className: styles.columnDone },
  { key: 'blocked', label: 'Blocked', className: styles.columnBlocked },
];

const PRIORITY_STYLE_MAP: Record<TaskPriority, string> = {
  low: styles.priorityLow,
  medium: styles.priorityMedium,
  high: styles.priorityHigh,
  critical: styles.priorityCritical,
};

// ---------------------------------------------------------------------------
// Components
// ---------------------------------------------------------------------------

function TaskCard({ task }: { task: Task }) {
  const checklistTotal = task.checklist?.length ?? 0;
  const checklistDone = task.checklist?.filter(c => c.done).length ?? 0;
  const progressPercent =
    checklistTotal > 0 ? Math.round((checklistDone / checklistTotal) * 100) : 0;

  return (
    <div className={styles.card} tabIndex={0} role="article" aria-label={task.title}>
      <h3 className={styles.cardTitle}>{task.title}</h3>
      <div className={styles.cardMeta}>
        <span className={`${styles.priorityBadge} ${PRIORITY_STYLE_MAP[task.priority]}`}>
          {task.priority}
        </span>
        {task.assignee && <span className={styles.assignee}>{task.assignee}</span>}
      </div>
      {checklistTotal > 0 && (
        <div className={styles.checklistProgress}>
          <div className={styles.progressBar}>
            <div
              className={styles.progressFill}
              style={{ width: `${progressPercent}%` }}
              role="progressbar"
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            />
          </div>
          <span>
            {checklistDone}/{checklistTotal}
          </span>
        </div>
      )}
    </div>
  );
}

function KanbanColumn({
  status,
  label,
  className,
  tasks,
}: {
  status: TaskStatus;
  label: string;
  className: string;
  tasks: Task[];
}) {
  const columnTasks = tasks.filter(t => t.status === status);

  return (
    <div className={`${styles.column} ${className}`}>
      <div className={styles.columnHeader}>
        <span className={styles.columnTitle}>{label}</span>
        <span className={styles.columnCount}>{columnTasks.length}</span>
      </div>
      <div className={styles.cardList}>
        {columnTasks.length === 0 ? (
          <div className={styles.emptyColumn}>No tasks</div>
        ) : (
          columnTasks.map(task => <TaskCard key={task.id} task={task} />)
        )}
      </div>
    </div>
  );
}

function CreateTaskModal({
  projects,
  onClose,
  onCreated,
}: {
  projects: Project[];
  onClose: () => void;
  onCreated: (task: Task) => void;
}) {
  const createTask = useAsyncAction(async (input: CreateTaskInput) => {
    let res: Response;
    try {
      res = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
    } catch {
      throw new Error('Network error. Please try again.');
    }
    const data = (await res.json().catch(() => ({}))) as Partial<CreateTaskResponse>;
    if (!res.ok || !data.task) {
      throw new Error(data.error ?? 'Failed to create task');
    }
    return data.task;
  });
  const submitting = createTask.isPending;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    const input: CreateTaskInput = {
      title: formData.get('title') as string,
      description: (formData.get('description') as string) || undefined,
      status: (formData.get('status') as TaskStatus) || 'todo',
      priority: (formData.get('priority') as TaskPriority) || 'medium',
      assignee: (formData.get('assignee') as string) || undefined,
      projectId: formData.get('projectId') as string,
    };

    const result = await createTask.run(input);
    if (result.status === 'success') {
      onCreated(result.data);
      onClose();
    }
  };

  return (
    <Dialog open title="Create Task" onClose={onClose} dismissible={!submitting} bare>
      <div className={styles.modal}>
        <div className={styles.modalHeader}>
          <h2>Create Task</h2>
          <button className={styles.closeButton} onClick={onClose} aria-label="Close" type="button">
            &times;
          </button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className={styles.modalBody}>
            {createTask.error && (
              <ErrorBanner
                title="The task was not created"
                message={createTask.error}
                onDismiss={createTask.clearError}
              />
            )}

            <div className={styles.formGroup}>
              <label htmlFor="task-title">Title *</label>
              <input
                id="task-title"
                name="title"
                type="text"
                required
                maxLength={500}
                placeholder="Task title"
              />
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="task-description">Description</label>
              <textarea
                id="task-description"
                name="description"
                maxLength={5000}
                placeholder="Optional description"
              />
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="task-project">Project *</label>
              <select id="task-project" name="projectId" required>
                <option value="">Select a project</option>
                {projects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="task-priority">Priority</label>
              <select id="task-priority" name="priority" defaultValue="medium">
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="task-status">Status</label>
              <select id="task-status" name="status" defaultValue="todo">
                <option value="todo">To Do</option>
                <option value="in_progress">In Progress</option>
                <option value="done">Done</option>
                <option value="blocked">Blocked</option>
              </select>
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="task-assignee">Assignee</label>
              <input
                id="task-assignee"
                name="assignee"
                type="text"
                maxLength={200}
                placeholder="Optional assignee"
              />
            </div>
          </div>

          <div className={styles.modalFooter}>
            <button type="button" className={styles.cancelButton} onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className={styles.submitButton} disabled={submitting}>
              {submitting ? 'Creating...' : 'Create Task'}
            </button>
          </div>
        </form>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The service answered 503: it is not switched on, as opposed to a failed request.
  const [notEnabled, setNotEnabled] = useState(false);
  // When the board was last loaded, so a failed refresh can say how old the shown tasks are.
  const [lastLoadedAt, setLastLoadedAt] = useState<Date | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Filters
  const [filterProject, setFilterProject] = useState<string>('');
  const [filterStatus, setFilterStatus] = useState<string>('');
  const [filterAssignee, setFilterAssignee] = useState<string>('');

  // Counts loads; only the newest may change the board, so a slow older load (for example a
  // retry under an earlier filter) can't replace newer results.
  const loadGenerationRef = useRef(0);

  const fetchTasks = useCallback(async () => {
    const generation = ++loadGenerationRef.current;
    const isCurrent = () => generation === loadGenerationRef.current;
    try {
      const params = new URLSearchParams();
      if (filterProject) params.set('projectId', filterProject);
      if (filterStatus) params.set('status', filterStatus);

      const res = await fetch(`/api/tasks?${params.toString()}`);
      const data = (await res.json().catch(() => ({}))) as Partial<TasksApiResponse>;
      if (!isCurrent()) return;

      if (res.status === 503) {
        setNotEnabled(true);
        setError(data.error ?? 'Task management service is unavailable');
        setTasks([]);
        setLastLoadedAt(null);
        return;
      }

      if (!res.ok || !Array.isArray(data.tasks)) {
        setError(data.error ?? `Failed to load tasks (${res.status})`);
        return;
      }

      setTasks(data.tasks);
      setLastLoadedAt(new Date());
      setNotEnabled(false);
      setError(null);
    } catch {
      if (!isCurrent()) return;
      setError('Failed to connect to task management service');
    }
  }, [filterProject, filterStatus]);

  const retry = useCallback(async () => {
    setRefreshing(true);
    await fetchTasks();
    setRefreshing(false);
  }, [fetchTasks]);

  const fetchProjects = useCallback(async () => {
    try {
      // Projects are fetched via the tasks listing context;
      // a dedicated endpoint would be ideal but we work with
      // what the current API surface provides.
      const res = await fetch('/api/tasks?status=');
      if (res.status === 503) {
        // Service unavailable -- projects will be empty
        return;
      }
      // For now, projects come from a separate future endpoint.
      // We initialize with empty and let users type project IDs.
    } catch {
      // Silently fail -- projects are optional for display
    }
  }, []);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      await Promise.all([fetchTasks(), fetchProjects()]);
      setLoading(false);
    };
    void load();
  }, [fetchTasks, fetchProjects]);

  // Filters also apply on screen, so a failed refresh never shows tasks the filters exclude.
  const filteredTasks = tasks.filter(
    t =>
      (!filterProject || t.projectId === filterProject) &&
      (!filterStatus || t.status === filterStatus) &&
      (!filterAssignee || t.assignee?.toLowerCase().includes(filterAssignee.toLowerCase()))
  );

  // Extract unique assignees from loaded tasks
  const assignees = Array.from(new Set(tasks.map(t => t.assignee).filter(Boolean))) as string[];

  if (loading) {
    return (
      <div className={styles.container}>
        <div className={styles.header}>
          <h1>Task Board</h1>
        </div>
        <div className={styles.unavailable}>
          <p>Loading tasks...</p>
        </div>
      </div>
    );
  }

  if (notEnabled && tasks.length === 0) {
    const feature = comingSoonFor('/tasks');
    return (
      <div className={styles.container}>
        <div className={styles.header}>
          <h1>Task Board</h1>
        </div>
        <ComingSoonPanel title="Task board" reason={feature?.reason ?? 'Not available yet.'}>
          <details>
            <summary>For administrators</summary>
            <p>
              Switch on the <code>baton</code> feature flag and set <code>BATON_MCP_URL</code>, then
              try again.
            </p>
          </details>
          <button
            type="button"
            className={styles.createButton}
            onClick={() => void retry()}
            disabled={refreshing}
          >
            {refreshing ? 'Checking...' : 'Check again'}
          </button>
        </ComingSoonPanel>
      </div>
    );
  }

  if (error && tasks.length === 0) {
    return (
      <div className={styles.container}>
        <div className={styles.header}>
          <h1>Task Board</h1>
        </div>
        <div className={styles.unavailable}>
          <h2>Service Unavailable</h2>
          <p>{error}</p>
          <p>
            Baton task management is not configured or the service is currently unreachable. Enable
            it via the `baton` feature flag and configure the BATON_MCP_URL environment variable.
          </p>
          <button
            type="button"
            className={styles.createButton}
            onClick={() => void retry()}
            disabled={refreshing}
          >
            {refreshing ? 'Trying again...' : 'Try again'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <h1>Task Board</h1>
        <div className={styles.toolbar}>
          <select
            className={styles.filterSelect}
            value={filterProject}
            onChange={e => setFilterProject(e.target.value)}
            aria-label="Filter by project"
          >
            <option value="">All Projects</option>
            {projects.map(p => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            className={styles.filterSelect}
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            aria-label="Filter by status"
          >
            <option value="">All Statuses</option>
            {STATUS_COLUMNS.map(col => (
              <option key={col.key} value={col.key}>
                {col.label}
              </option>
            ))}
          </select>

          <select
            className={styles.filterSelect}
            value={filterAssignee}
            onChange={e => setFilterAssignee(e.target.value)}
            aria-label="Filter by assignee"
          >
            <option value="">All Assignees</option>
            {assignees.map(a => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <button
            className={styles.createButton}
            onClick={() => setShowCreateModal(true)}
            type="button"
          >
            + Create Task
          </button>
        </div>
      </div>

      {error && (
        <ErrorBanner
          variant="warning"
          className={styles.refreshBanner}
          title="Could not refresh tasks"
          message={`${error}. ${
            lastLoadedAt
              ? `Showing tasks from ${lastLoadedAt.toLocaleTimeString(undefined, {
                  hour: 'numeric',
                  minute: '2-digit',
                })}, which may be out of date.`
              : 'The tasks shown may be out of date.'
          }`}
          onRetry={retry}
          retrying={refreshing}
        />
      )}

      <div className={styles.board}>
        {STATUS_COLUMNS.map(col => (
          <KanbanColumn
            key={col.key}
            status={col.key}
            label={col.label}
            className={col.className}
            tasks={filteredTasks}
          />
        ))}
      </div>

      {showCreateModal && (
        <CreateTaskModal
          projects={projects}
          onClose={() => setShowCreateModal(false)}
          onCreated={task => {
            setTasks(prev => [...prev, task]);
          }}
        />
      )}
    </div>
  );
}
