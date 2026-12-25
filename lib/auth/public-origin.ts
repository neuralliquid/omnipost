/** The origin the browser used, read from the proxy's forwarded headers when there are any. */
export function getPublicOrigin(request: Request, fallbackUrl: URL): string {
  const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const host = forwardedHost || request.headers.get('host') || fallbackUrl.host;
  const proto = forwardedProto || fallbackUrl.protocol.replace(':', '');
  return proto + '://' + host;
}
