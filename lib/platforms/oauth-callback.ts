/**
 * The shared body of every platform's OAuth callback: verify the returned
 * state, turn a login-dialog error into an outcome, run the platform's own
 * connect steps, and report which step failed, with the platform's error code.
 */
import { z } from 'zod';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/platforms/x/crypto';
import {
  callbackParams,
  type CallbackStep,
  safeProviderCode,
  STEP_OUTCOMES,
} from '@/lib/platforms/connect-outcomes';

const callbackSchema = z.object({
  code: z.string().min(1),
  state: z.string().min(32).max(500),
});

export interface OAuthCallbackFlow {
  state: string;
  userId: string;
}

/** What a platform's connect steps can use while they run. */
export interface OAuthCallbackSteps {
  /** Marks the step now running, so a failure names it. */
  step(step: CallbackStep): void;
  /** Registers clean-up, such as revoking a token just issued, for if a later step fails. */
  onFailure(cleanup: () => Promise<unknown>): void;
}

export interface OAuthCallbackOptions<Flow extends OAuthCallbackFlow> {
  /** The platform's name in logs and messages, such as "X". */
  label: string;
  /** Prefix of the outcome parameters, such as "x" for xConnection and xCode. */
  key: string;
  /** The registered redirect URI, read when the callback runs. */
  redirectUri: () => string;
  cookieName: string;
  cookiePath: string;
  openFlow: (sealed: string) => Flow | null;
  /** Dialog `error` values that mean the person said no rather than that something broke. */
  deniedErrors: readonly string[];
  /** Query parameter holding the dialog's error code, when it is not `error` itself. */
  dialogCodeParam?: string;
  /**
   * Whether an error came from the platform itself. Only those errors' codes are
   * shown, so a database failure isn't labelled as the platform's.
   */
  isProviderError: (error: unknown) => boolean;
  /** Outcome for a completed connection; older platforms say "success". */
  connectedOutcome?: string;
  /** Runs the platform's steps from the token step on, returning the outcome to show. */
  connect: (flow: Flow, code: string, steps: OAuthCallbackSteps) => Promise<string | void>;
}

function stateMatches(expected: string | undefined, returned: string | null): boolean {
  return Boolean(
    expected &&
    returned &&
    returned.length >= 32 &&
    returned.length <= 500 &&
    safeEqual(expected, returned)
  );
}

function errorDetails(error: unknown, fromProvider: boolean) {
  const fields = (fromProvider ? error : {}) as {
    status?: unknown;
    code?: unknown;
    oauthError?: unknown;
  };
  return {
    status: typeof fields.status === 'number' ? fields.status : undefined,
    code: safeProviderCode(fields.code ?? fields.oauthError),
    message: error instanceof Error ? error.message : 'Unknown error',
  };
}

export function createOAuthCallback<Flow extends OAuthCallbackFlow>(
  options: OAuthCallbackOptions<Flow>
) {
  const { outcomeParam, codeParam } = callbackParams(options.key);
  const logPrefix = `[${options.label} OAuth]`;

  function finish(outcome: string, code?: string | null): NextResponse {
    const publicOrigin = new URL(options.redirectUri()).origin;
    const url = new URL('/settings/platforms', publicOrigin);
    url.searchParams.set(outcomeParam, outcome);
    if (code) url.searchParams.set(codeParam, code);
    const response = NextResponse.redirect(url);
    response.cookies.set(options.cookieName, '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 0,
      path: options.cookiePath,
    });
    return response;
  }

  return async function oauthCallback(request: Request): Promise<NextResponse> {
    const url = new URL(request.url);
    const sealed = (await cookies()).get(options.cookieName)?.value;
    const flow = sealed ? options.openFlow(sealed) : null;
    const returnedState = url.searchParams.get('state');
    const stateIsValid = stateMatches(flow?.state, returnedState);

    const dialogError = url.searchParams.get('error');
    if (dialogError !== null) {
      // Platforms also return an error when the app's login setup is wrong,
      // so only the person's own refusal counts as cancelled.
      const denied =
        options.deniedErrors.includes(dialogError) ||
        url.searchParams.get('error_reason') === 'user_denied';
      const code = safeProviderCode(
        options.dialogCodeParam ? url.searchParams.get(options.dialogCodeParam) : dialogError
      );
      if (!denied) {
        console.warn(`${logPrefix} Login dialog returned an error`, { code });
      }
      if (!stateIsValid) return finish('invalid');
      return denied ? finish('denied') : finish('dialog_failed', code);
    }

    const parsed = callbackSchema.safeParse({
      code: url.searchParams.get('code'),
      state: returnedState,
    });
    if (!parsed.success || !flow || !stateIsValid) {
      console.warn(`${logPrefix} Callback state could not be verified`, {
        hasFlow: Boolean(flow),
        hasCode: url.searchParams.has('code'),
      });
      return finish('invalid');
    }

    let step: CallbackStep = 'token';
    const cleanups: (() => Promise<unknown>)[] = [];
    try {
      const outcome = await options.connect(flow, parsed.data.code, {
        step: next => {
          step = next;
        },
        onFailure: cleanup => {
          cleanups.push(cleanup);
        },
      });
      return finish((outcome || options.connectedOutcome) ?? 'connected');
    } catch (error) {
      for (const cleanup of cleanups) {
        try {
          await cleanup();
        } catch (cleanupError) {
          console.error(`${logPrefix} Callback clean-up failed`, {
            error: errorDetails(cleanupError, false).message,
          });
        }
      }
      const details = errorDetails(error, options.isProviderError(error));
      console.error(`${logPrefix} Callback failed`, {
        step,
        status: details.status,
        code: details.code,
        error: details.message,
      });
      return finish(STEP_OUTCOMES[step], details.code);
    }
  };
}
