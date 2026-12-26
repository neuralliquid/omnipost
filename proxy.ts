import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import jwt from 'jsonwebtoken';
import { loginUrlFor } from '@/lib/auth/post-login-redirect';

// JWT_SECRET is optional at startup to allow health checks and deployment verification
// Authentication will fail gracefully if JWT_SECRET is missing when needed
const JWT_SECRET = process.env.JWT_SECRET;

// Define paths that require authentication
const authenticatedPaths = [
  '/api/platforms',
  '/api/queue',
  '/api/images',
  '/api/parse',
  '/api/summarize',
  '/api/content',
  '/api/campaigns',
  '/api/feedback',
  '/api/notifications',
  '/api/scheduler',
  '/api/media',
  '/api/setup',
];

// These exact machine/provider routes enforce their own dedicated
// authentication boundary and cannot carry the browser's JWT.
const authenticationExemptPaths = [
  '/api/platforms/x/callback',
  '/api/platforms/linkedin/callback',
  '/api/platforms/linkedin-page/callback',
  '/api/platforms/meta/callback',
  '/api/platforms/tiktok/callback',
  '/api/scheduler/process',
];

// Pages under app/(dashboard). They already check the session in the browser; checking it here as
// well sends a signed-out visitor to /login before any of the page ships, and keeps where they
// were going. Keep in step with `config.matcher` below, which must be literal.
const dashboardPagePrefixes = [
  '/automation',
  '/campaigns',
  '/content',
  '/content-adaptation',
  '/dashboard',
  '/platform-analysis',
  '/review',
  '/series',
  '/settings',
  '/setup',
  '/tasks',
  '/workflow',
];

function isDashboardPage(pathname: string): boolean {
  return dashboardPagePrefixes.some(
    prefix => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

// Define paths that require admin authentication
const adminPaths = ['/api/feature-flags', '/api/audit'];

/**
 * Extract token from request
 */
function getToken(request: NextRequest): string | null {
  // Try cookie first
  const cookieToken = request.cookies.get('auth-token')?.value;
  if (cookieToken) {
    return cookieToken;
  }

  // Try authorization header
  const authHeader = request.headers.get('authorization');
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.substring(7);
  }

  return null;
}

/**
 * Create unauthorized response
 */
function createUnauthorizedResponse(message: string): NextResponse {
  return new NextResponse(JSON.stringify({ message }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Create forbidden response
 */
function createForbiddenResponse(message: string): NextResponse {
  return new NextResponse(JSON.stringify({ message }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * Verify and decode JWT token
 */
function verifyToken(token: string): jwt.JwtPayload | null {
  // If JWT_SECRET is not configured, authentication cannot be performed
  if (!JWT_SECRET) {
    console.warn('JWT_SECRET not configured - authentication unavailable');
    return null;
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as jwt.JwtPayload;

    // Check expiration
    const now = Math.floor(Date.now() / 1000);
    if (decoded.exp && decoded.exp < now) {
      return null;
    }

    return decoded;
  } catch (error) {
    console.error('Token verification error:', error);
    return null;
  }
}

/**
 * Check if path requires authentication
 */
function requiresAuthentication(pathname: string): { auth: boolean; admin: boolean } {
  if (authenticationExemptPaths.includes(pathname)) {
    return { auth: false, admin: false };
  }
  const requiresAdmin = adminPaths.some(path => pathname.startsWith(path));
  const requiresAuth = authenticatedPaths.some(path => pathname.startsWith(path)) || requiresAdmin;

  return { auth: requiresAuth, admin: requiresAdmin };
}

/**
 * Inject identity headers from a verified JWT payload so downstream route
 * handlers (isAuthenticated, getCurrentUserId, ...) can read them.
 */
function nextWithIdentityHeaders(request: NextRequest, decoded: jwt.JwtPayload): NextResponse {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-user-id', decoded.id as string);
  requestHeaders.set('x-user-role', decoded.role as string);
  requestHeaders.set('x-user-name', decoded.username as string);
  requestHeaders.set('x-user-authenticated', 'true');

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

function nextWithoutIdentityHeaders(request: NextRequest): NextResponse {
  const requestHeaders = new Headers();
  const identityHeaders = new Set([
    'x-user-id',
    'x-user-role',
    'x-user-name',
    'x-user-authenticated',
  ]);
  request.headers.forEach((value, key) => {
    if (!identityHeaders.has(key.toLowerCase())) {
      requestHeaders.set(key, value);
    }
  });

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

/**
 * Redirects a signed-out visitor away from a dashboard page. Everything else passes through.
 *
 * It deliberately lets two cases through to the browser-side check in the dashboard layout:
 * - JWT_SECRET is not configured, so a session cannot be verified and gating here would lock
 *   everyone out.
 * - The navigation is cross-site (a link from an email, the OAuth redirect chain). The auth cookie
 *   is SameSite=Strict, so the browser withholds it there even for a signed-in user; redirecting
 *   would bounce them through /login for nothing.
 */
function guardDashboardPage(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  if (!isDashboardPage(pathname) || !JWT_SECRET) {
    return NextResponse.next();
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return NextResponse.next();
  }

  const token = getToken(request);
  if (token && verifyToken(token)) {
    return NextResponse.next();
  }
  return NextResponse.redirect(new URL(loginUrlFor(pathname, search), request.url));
}

export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!pathname.startsWith('/api')) {
    return guardDashboardPage(request);
  }

  const { auth: requiresAuth, admin: requiresAdmin } = requiresAuthentication(pathname);

  // Best-effort token extraction for every /api/* request: even routes that don't
  // require auth may consult x-user-id (e.g. forms accept optional identity).
  // This matches the prior middleware.ts contract.
  const token = getToken(request);
  const decoded = token && JWT_SECRET ? verifyToken(token) : null;

  if (requiresAuth) {
    if (!JWT_SECRET) {
      console.warn(
        `JWT_SECRET not configured - authentication required for ${pathname} but unavailable`
      );
      return createUnauthorizedResponse(
        'Authentication service unavailable - JWT_SECRET not configured'
      );
    }
    if (!token) {
      return createUnauthorizedResponse('Authentication required');
    }
    if (!decoded) {
      return createUnauthorizedResponse('Invalid or expired authentication token');
    }
    if (requiresAdmin && decoded.role !== 'admin') {
      return createForbiddenResponse('Admin privileges required');
    }
  }

  return decoded ? nextWithIdentityHeaders(request, decoded) : nextWithoutIdentityHeaders(request);
}

// API routes get the token and role checks; dashboard pages get the sign-in redirect. Next reads
// this statically, so the page list repeats `dashboardPagePrefixes` instead of reusing it.
export const config = {
  matcher: [
    '/api/:path*',
    '/automation/:path*',
    '/campaigns/:path*',
    '/content/:path*',
    '/content-adaptation/:path*',
    '/dashboard/:path*',
    '/platform-analysis/:path*',
    '/review/:path*',
    '/series/:path*',
    '/settings/:path*',
    '/setup/:path*',
    '/tasks/:path*',
    '/workflow/:path*',
  ],
};
