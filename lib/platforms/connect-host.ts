/**
 * OAuth flow cookies are host-only, so a flow started on another host (for
 * example the Azure hostname after a custom-domain cutover) could never be read
 * by the callback. Connect routes call this first and, when the hosts differ,
 * send the browser to Platform Connections on the callback's origin instead.
 */
function requestHost(request: Request): string {
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host') || new URL(request.url).host;
  return host.toLowerCase();
}

/** Returns the URL to restart from, or null when the request is already on the callback's host. */
export function connectRestartUrl(
  request: Request,
  redirectUri: string,
  outcomeParam: string
): string | null {
  const callbackOrigin = new URL(redirectUri);
  if (requestHost(request) === callbackOrigin.host.toLowerCase()) return null;
  const restartUrl = new URL('/settings/platforms', callbackOrigin.origin);
  restartUrl.searchParams.set(outcomeParam, 'moved');
  return restartUrl.toString();
}
