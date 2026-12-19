/**
 * "Getting started" progress for the dashboard.
 *
 * Pure on purpose: the hook gathers facts from the places they really live and this decides what
 * is done and what to do next. A fact that could not be read is `null`, and an item whose fact is
 * unknown is reported as unknown. It is never shown as done, so the checklist cannot claim
 * progress it did not observe.
 */

export type GettingStartedItemId = 'connect' | 'create' | 'publish' | 'campaign' | 'series' | 'ai';

export type GettingStartedStatus = 'done' | 'next' | 'todo' | 'unknown';

export interface GettingStartedFacts {
  /** Connected platform accounts, or null if connections could not be read. */
  connectedPlatforms: number | null;
  /** Saved posts on this device. */
  contentCount: number | null;
  /** Posts that were queued, scheduled or published (the member approved at least one). */
  approvedContentCount: number | null;
  campaignCount: number | null;
  seriesCount: number | null;
  /** Whether Sluice-backed AI suggestions are set up. */
  aiAvailable: boolean | null;
  /** Setup steps an administrator still has to do before platforms or AI work. */
  pendingAdminSteps: number;
}

export interface GettingStartedItem {
  readonly id: GettingStartedItemId;
  readonly title: string;
  /** How to do it, in one or two sentences. */
  readonly guidance: string;
  readonly cta: { readonly label: string; readonly href: string };
  readonly status: GettingStartedStatus;
  /** Optional items never block "next". */
  readonly optional: boolean;
  /** Something to know before starting, e.g. a blocker for another person. */
  readonly note?: string;
}

export interface GettingStartedProgress {
  readonly items: readonly GettingStartedItem[];
  readonly doneCount: number;
  readonly requiredCount: number;
  readonly complete: boolean;
}

interface ItemDefinition {
  id: GettingStartedItemId;
  title: string;
  guidance: string;
  cta: { label: string; href: string };
  optional: boolean;
}

const DEFINITIONS: readonly ItemDefinition[] = [
  {
    id: 'connect',
    title: 'Connect a platform',
    guidance:
      'OmniPost posts to accounts you connect. Pick one to start; you can add more later. X works today, and the others show what they still need.',
    cta: { label: 'Connect a platform', href: '/settings/platforms' },
    optional: false,
  },
  {
    id: 'create',
    title: 'Write your first post',
    guidance:
      'Write it once. OmniPost fits it to each connected platform and shows you the result, with AI suggestions to improve it if you want them.',
    cta: { label: 'Create content', href: '/content/new' },
    optional: false,
  },
  {
    id: 'publish',
    title: 'Review it and publish',
    guidance:
      'On Create Content, check the text for each platform, then press Publish or Schedule. Nothing goes out until you approve it. A saved draft keeps only the text for now, so queue your post from the editor.',
    cta: { label: 'Finish and publish', href: '/content/new' },
    optional: false,
  },
  {
    id: 'campaign',
    title: 'Plan a campaign',
    guidance:
      'Group posts around one goal and track the links. Build it step by step, or paste your plan and let AI draft it for you to review.',
    cta: { label: 'Go to campaigns', href: '/campaigns' },
    optional: false,
  },
  {
    id: 'series',
    title: 'Start a series',
    guidance:
      'A series keeps related posts together under one theme and schedule. AI can outline the parts for you.',
    cta: { label: 'Go to series', href: '/series' },
    optional: false,
  },
  {
    id: 'ai',
    title: 'Turn on AI suggestions',
    guidance:
      'AI can improve drafts, suggest titles and hashtags, and outline series. It needs a one-time connection to the Sluice AI gateway, done by an administrator.',
    cta: { label: 'See what is needed', href: '/setup#ai-import' },
    optional: true,
  },
];

function isDone(id: GettingStartedItemId, facts: GettingStartedFacts): boolean | null {
  switch (id) {
    case 'connect':
      return facts.connectedPlatforms === null ? null : facts.connectedPlatforms > 0;
    case 'create':
      return facts.contentCount === null ? null : facts.contentCount > 0;
    case 'publish':
      return facts.approvedContentCount === null ? null : facts.approvedContentCount > 0;
    case 'campaign':
      return facts.campaignCount === null ? null : facts.campaignCount > 0;
    case 'series':
      return facts.seriesCount === null ? null : facts.seriesCount > 0;
    case 'ai':
      return facts.aiAvailable;
  }
}

function noteFor(id: GettingStartedItemId, facts: GettingStartedFacts): string | undefined {
  if (id === 'connect' && facts.pendingAdminSteps > 0) {
    return `${facts.pendingAdminSteps} setup ${
      facts.pendingAdminSteps === 1 ? 'step is' : 'steps are'
    } waiting on an administrator. Platforms other than X need them first.`;
  }
  return undefined;
}

export function computeGettingStarted(facts: GettingStartedFacts): GettingStartedProgress {
  let nextAssigned = false;
  const items = DEFINITIONS.map((definition): GettingStartedItem => {
    const done = isDone(definition.id, facts);
    let status: GettingStartedStatus;
    if (done === null) {
      status = 'unknown';
    } else if (done) {
      status = 'done';
    } else if (!definition.optional && !nextAssigned) {
      status = 'next';
      nextAssigned = true;
    } else {
      status = 'todo';
    }
    return {
      id: definition.id,
      title: definition.title,
      guidance: definition.guidance,
      cta: definition.cta,
      status,
      optional: definition.optional,
      note: noteFor(definition.id, facts),
    };
  });

  const required = items.filter(item => !item.optional);
  const doneCount = required.filter(item => item.status === 'done').length;
  return {
    items,
    doneCount,
    requiredCount: required.length,
    // Unknown is not done, so an unreadable fact keeps the checklist open.
    complete: doneCount === required.length,
  };
}
