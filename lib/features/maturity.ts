/**
 * Features that are visible in the app but not finished.
 *
 * Two different states, deliberately kept apart:
 *  - "Still pending": the feature is built but needs a setup step (see lib/setup/steps.ts).
 *  - "Coming soon": the feature is not built yet, so there is nothing for the member to configure.
 *
 * An entry belongs here only with evidence in the code (a flag that is off, a static catalogue, no
 * data source). Remove the entry when the feature ships; the nav, headers and pages follow.
 */

export interface ComingSoonFeature {
  /** Short label for badges and nav. */
  readonly label: string;
  /** What is missing, in member-facing words. */
  readonly reason: string;
}

/** Keyed by the route the feature lives at. */
export const COMING_SOON_ROUTES: Readonly<Record<string, ComingSoonFeature>> = {
  '/tasks': {
    label: 'Tasks',
    reason:
      'The task board connects to your team’s task tracker, which is not switched on for this workspace yet.',
  },
  '/automation': {
    label: 'Automation',
    reason:
      'This is a catalogue of planned automation tools. Running them from OmniPost is not available yet.',
  },
};

/** Exact-match lookup: a parent path being "coming soon" does not mark its children. */
export function comingSoonFor(path: string): ComingSoonFeature | undefined {
  return COMING_SOON_ROUTES[path];
}
