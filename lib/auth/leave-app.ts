/** Sends the whole browser tab to another site. Kept apart so tests can replace it. */
export function leaveAppFor(url: string): void {
  globalThis.window.location.assign(url);
}
