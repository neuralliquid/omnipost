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

type TaskProject = Pick<Project, 'id' | 'name' | 'status'>;

interface ProjectsApiResponse {
  projects: TaskProject[];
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
    <article className={styles.card} aria-label={task.title}>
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
              aria-label="Checklist"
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
    </article>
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
    <section className={`${styles.column} ${className}`} aria-labelledby={`column-${status}`}>
      <div className={styles.columnHeader}>
        <h2 id={`column-${status}`} className={styles.columnTitle}>
          {label}
        </h2>
        <span className={styles.columnCount}>{columnTasks.length}</span>
      </div>
      <div className={styles.cardList}>
        {columnTasks.length === 0 ? (
          <div className={styles.emptyColumn}>No tasks</div>
        ) : (
          columnTasks.map(task => <TaskCard key={task.id} task={task} />)
        )}
      </div>
    </section>
  );
}

function CreateTaskModal({
  projects,
  projectsError,
  onRetryProjects,
  onClose,
  onCreated,
}: {
  projects: TaskProject[] | null;
  projectsError: string | null;
  onRetryProjects: () => Promise<void>;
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
  // New work can't go into an archived project.
  const openProjects = projects?.filter(p => p.status !== 'archived') ?? null;
  const projectHint = projectsError
    ? null
    : openProjects === null
      ? 'Loading projects...'
      : openProjects.length === 0
        ? 'There are no open projects yet. Add one in your task tracker first.'
        : null;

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
              <select
                id="task-project"
                name="projectId"
                required
                aria-describedby={projectHint ? 'task-project-hint' : undefined}
              >
                <option value="">Select a project</option>
                {openProjects?.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {projectHint && (
                <p id="task-project-hint" className={styles.fieldHint} role="status">
                  {projectHint}
                </p>
              )}
              {projectsError && (
                <ErrorBanner
                  title="The projects could not be loaded"
                  message={projectsError}
                  onRetry={onRetryProjects}
                />
              )}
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
  // null until the projects have loaded, so "still loading" is not mistaken for "none".
  const [projects, setProjects] = useState<TaskProject[] | null>(null);
  const [projectsError, setProjectsError] = useState<string | null>(null);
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

  // The Project field is required to create a task, so a failed load has to be shown and retried,
  // not swallowed.
  const fetchProjects = useCallback(async () => {
    try {
      const res = await fetch('/api/tasks/projects');
      const data = (await res.json().catch(() => ({}))) as Partial<ProjectsApiResponse>;
      if (!res.ok || !Array.isArray(data.projects)) {
        setProjectsError(data.error ?? `Failed to load projects (${res.status})`);
        return;
      }
      setProjects(data.projects);
      setProjectsError(null);
    } catch {
      setProjectsError('Failed to connect to task management service');
    }
  }, []);

  const retry = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([fetchTasks(), fetchProjects()]);
    setRefreshing(false);
  }, [fetchTasks, fetchProjects]);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      await fetchTasks();
      setLoading(false);
    };
    void load();
  }, [fetchTasks]);

  // Projects don't depend on the filters, so they load once instead of with every filter change.
  useEffect(() => {
    void fetchProjects();
  }, [fetchProjects]);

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
        <div className={styles.unavailable} role="status">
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
          <p role="alert">{error}</p>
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
            {projects?.map(p => (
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
          projectsError={projectsError}
          onRetryProjects={fetchProjects}
          onClose={() => setShowCreateModal(false)}
          onCreated={task => {
            setTasks(prev => [...prev, task]);
          }}
        />
      )}
    </div>
  );
}
