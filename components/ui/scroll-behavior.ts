/**
 * How a scroll started from code should move. `behavior: 'smooth'` ignores the reduced-motion rule
 * in globals.css, so ask the system setting before animating.
 */
export function preferredScrollBehavior(): ScrollBehavior {
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  return reduced ? 'auto' : 'smooth';
}
