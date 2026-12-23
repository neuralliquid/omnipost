import axios from 'axios';
import { NextResponse } from 'next/server';
import { createLogEntry, logToAuditTrail } from '../_utils/audit';
import { isAuthenticated } from '../_utils/auth';
import { createErrorResponse, Errors, withErrorHandling } from '../_utils/errors';
import { summarizeTextSchema, validateAndSanitize, sanitizeText } from '../_utils/sanitize';
import { withRateLimit, RateLimitPresets } from '../_utils/rateLimit';
import { z } from 'zod';

// Import feature flags from utils
import featureFlags from '../../../lib/featureFlags';
import { requestSummary } from '../../../lib/services/summarize-service';

/**
 * Zod schema for validating approval request input
 */
const ApprovalRequestSchema = z.object({
  summary: z
    .string()
    .min(1, 'Summary cannot be empty')
    .max(100_000, 'Summary too large (max 100,000 characters)')
    .transform(val => sanitizeText(val)),
});

/**
 * Address of the optional approval webhook. There is no default: a summary only leaves the app
 * for an address the deployment names.
 */
function getApprovalUrl(): string {
  const approvalUrl = process.env.APPROVAL_API_URL;
  if (!approvalUrl) {
    throw new Error('Missing required environment variable: APPROVAL_API_URL');
  }
  return approvalUrl;
}

/** What the member sees when Sluice cannot summarize. The gateway's own words stay in the log. */
function summaryFailure(statusCode: number | undefined): NextResponse {
  if (statusCode === 429) {
    return createErrorResponse(
      'The AI service is busy or its budget is used up. Try again later.',
      429,
      undefined,
      'AI_BUSY'
    );
  }
  if (statusCode === 503) {
    return createErrorResponse('Summaries are not set up yet', 503, undefined, 'AI_UNAVAILABLE');
  }
  return createErrorResponse(
    'The AI service could not summarize this right now',
    502,
    undefined,
    'AI_FAILED'
  );
}

/**
 * Validates authentication and feature flag
 */
async function validateAuthAndFeature() {
  if (!(await isAuthenticated())) {
    return Errors.unauthorized('Authentication required to summarize text');
  }

  if (!featureFlags.summarization) {
    return Errors.forbidden('Summarization feature is disabled');
  }

  return null;
}

/**
 * Extracts a safe error message without sensitive data.
 * Axios errors can contain request config with headers/auth - we only extract the message.
 */
function getSafeErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    // For axios errors, only use the message (not the full error object)
    // which could contain request config, headers, or auth data
    return error.message;
  }
  return 'Unknown error';
}

/**
 * Logs an error and returns an error response.
 * Uses safe error extraction to avoid logging sensitive request data.
 */
async function handleError(error: unknown, action: string, message: string) {
  // Log only the safe error message, not the full error object
  const errorMessage = getSafeErrorMessage(error);
  // Use separate arguments to avoid format string injection (Codacy security rule)
  console.error('[%s] error:', action, errorMessage);

  // Log failure with redacted error info
  const logEntry = await createLogEntry(`${action}_FAILURE`, {
    error: errorMessage,
  });
  await logToAuditTrail(logEntry);

  return Errors.internalServerError(`Failed to ${message}`, {
    details: errorMessage,
  });
}

/**
 * Calls the approval API
 */
async function callApprovalApi(summary: string) {
  return await axios.post(getApprovalUrl(), { summary });
}

// Summarize text endpoint with rate limiting
export const POST = withRateLimit(
  withErrorHandling(async (request: Request) => {
    // Check authentication and feature flag
    const authError = await validateAuthAndFeature();
    if (authError) return authError;

    try {
      const body = await request.json();

      // Validate and sanitize input using Zod schema
      const validation = validateAndSanitize(summarizeTextSchema, body);
      if (!validation.success) {
        return Errors.badRequest('Invalid input: ' + validation.errors.join(', '));
      }

      const { rawText } = validation.data;

      // Log the summarize request
      const requestLogEntry = await createLogEntry('SUMMARIZE_TEXT', {
        textLength: rawText.length,
      });
      await logToAuditTrail(requestLogEntry);

      // Sluice only: there is no other provider to fall back to.
      const result = await requestSummary(rawText);
      if (!result.success || !result.data) {
        console.error('[%s] error:', 'SUMMARIZE_TEXT', result.error);
        await logToAuditTrail(
          await createLogEntry('SUMMARIZE_TEXT_FAILURE', { statusCode: result.statusCode })
        );
        return summaryFailure(result.statusCode);
      }

      // Log successful summarization
      const successLogEntry = await createLogEntry('SUMMARIZE_TEXT_SUCCESS', {
        originalLength: rawText.length,
        summaryLength: result.data.summary.length,
      });
      await logToAuditTrail(successLogEntry);

      // Return the summary
      return NextResponse.json(result.data);
    } catch (error) {
      return handleError(error, 'SUMMARIZE_TEXT', 'generate summary');
    }
  }),
  '/api/summarize',
  RateLimitPresets.AI_SERVICE
);

// Approve summary endpoint with rate limiting
export const PUT = withRateLimit(
  withErrorHandling(async (request: Request) => {
    // Check authentication
    if (!(await isAuthenticated())) {
      return Errors.unauthorized('Authentication required to approve summary');
    }

    // Check feature flag (approval requires summarization to be enabled)
    if (!featureFlags.summarization) {
      return Errors.forbidden('Summarization feature is disabled');
    }

    try {
      const body = await request.json();

      // Validate and sanitize input using Zod schema
      const validation = validateAndSanitize(ApprovalRequestSchema, body);
      if (!validation.success) {
        return Errors.badRequest('Invalid input: ' + validation.errors.join(', '));
      }

      const { summary } = validation.data;

      // Log the approve summary request
      const requestLogEntry = await createLogEntry('APPROVE_SUMMARY', {
        summaryLength: summary.length,
      });
      await logToAuditTrail(requestLogEntry);

      // Call the approval API
      const response = await callApprovalApi(summary);

      // Log successful approval
      const successLogEntry = await createLogEntry('APPROVE_SUMMARY_SUCCESS');
      await logToAuditTrail(successLogEntry);

      // Return the approval result
      return NextResponse.json(response.data);
    } catch (error) {
      return handleError(error, 'APPROVE_SUMMARY', 'approve summary');
    }
  }),
  '/api/summarize/approve',
  RateLimitPresets.AI_SERVICE
);
