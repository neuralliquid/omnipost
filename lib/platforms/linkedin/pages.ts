/**
 * Posting as a LinkedIn company Page. LinkedIn grants this through its Community
 * Management API, which must be the only product on its app, so Pages use a
 * second LinkedIn app with its own keys. The profile connection is untouched.
 */
import { z } from 'zod';
import {
  type LinkedInAppConfig,
  LinkedInRequestError,
  type LinkedInTokenResponse,
  readLinkedInAppConfig,
  withLinkedInTimeout,
} from './oauth';
import { linkedInApiVersion } from './posts';

export const LINKEDIN_PAGE_PLATFORM_ID = 'linkedin-page';
export const LINKEDIN_PAGE_CALLBACK_PATH = '/api/platforms/linkedin-page/callback';
export const LINKEDIN_PAGE_OAUTH_FLOW_COOKIE = 'omnipost-linkedin-page-oauth-flow';
export const LINKEDIN_PAGE_FLOW_PURPOSE = 'linkedin-page-oauth-flow';

const POST_SCOPE = 'w_organization_social';
/** List the Pages the person administers, and post as one of them. Nothing about other members. */
export const LINKEDIN_PAGE_OAUTH_SCOPES = ['rw_organization_admin', POST_SCOPE] as const;

/** Page roles that may publish ordinary Page posts. LinkedIn's documents use both content names. */
const POSTING_ROLES = new Set(['ADMINISTRATOR', 'CONTENT_ADMINISTRATOR', 'CONTENT_ADMIN']);

/** Reading names costs a request each, and LinkedIn's Development tier allows 100 a day. */
const MAX_NAMED_PAGES = 20;
const MAX_LISTED_ROLES = 100;

export interface LinkedInPage {
  id: string;
  name: string;
}

export function getLinkedInPageOAuthConfig(): LinkedInAppConfig {
  return readLinkedInAppConfig({
    clientId: 'LINKEDIN_PAGES_CLIENT_ID',
    clientSecret: 'LINKEDIN_PAGES_CLIENT_SECRET',
    redirectUri: 'LINKEDIN_PAGES_OAUTH_REDIRECT_URI',
    callbackPath: LINKEDIN_PAGE_CALLBACK_PATH,
  });
}

/** Page posting is off until it is switched on and its own app's keys are set. */
export function isLinkedInPagesEnabled(): boolean {
  if (process.env.LINKEDIN_PAGES_ENABLED?.trim().toLowerCase() !== 'true') return false;
  try {
    getLinkedInPageOAuthConfig();
    return true;
  } catch {
    return false;
  }
}

/** Whether LinkedIn granted Page posting. It leaves `scope` out only when all were granted. */
export function canPostAsPage(tokens: Pick<LinkedInTokenResponse, 'scope'>): boolean {
  return !tokens.scope || tokens.scope.split(/[\s,]+/).includes(POST_SCOPE);
}

const rolesSchema = z.object({
  elements: z.array(z.object({ role: z.string(), organization: z.string() }).passthrough()),
});
const organizationSchema = z.object({ localizedName: z.string().min(1) });

async function getJson(path: string, accessToken: string): Promise<unknown> {
  return withLinkedInTimeout(async signal => {
    const response = await fetch(`https://api.linkedin.com/rest/${path}`, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'LinkedIn-Version': linkedInApiVersion(),
        'X-Restli-Protocol-Version': '2.0.0',
      },
      cache: 'no-store',
      signal,
    });
    if (!response.ok) throw new LinkedInRequestError(response.status);
    return response.json();
  });
}

/** LinkedIn lets only a super admin read a Page's name, so a content admin sees its number. */
async function pageName(id: string, accessToken: string): Promise<string> {
  const fallback = `LinkedIn Page ${id}`;
  try {
    const parsed = organizationSchema.safeParse(await getJson(`organizations/${id}`, accessToken));
    return parsed.success ? parsed.data.localizedName : fallback;
  } catch (error) {
    console.warn('[LinkedIn Pages] A Page name could not be read', {
      status: error instanceof LinkedInRequestError ? error.status : undefined,
    });
    return fallback;
  }
}

/** The company Pages this person may post as, by name. */
export async function listLinkedInPages(accessToken: string): Promise<LinkedInPage[]> {
  const { elements } = rolesSchema.parse(
    await getJson(
      `organizationAcls?q=roleAssignee&state=APPROVED&count=${MAX_LISTED_ROLES}`,
      accessToken
    )
  );
  const ids = new Set<string>();
  for (const { role, organization } of elements) {
    const id = /^urn:li:organization:(\d{1,20})$/.exec(organization)?.[1];
    if (id && POSTING_ROLES.has(role)) ids.add(id);
  }
  const pages = await Promise.all(
    [...ids].map(async (id, index) => ({
      id,
      name: index < MAX_NAMED_PAGES ? await pageName(id, accessToken) : `LinkedIn Page ${id}`,
    }))
  );
  return pages.sort((a, b) => a.name.localeCompare(b.name));
}
