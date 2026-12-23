import { NextResponse } from 'next/server';
import { createLogEntry, logToAuditTrail } from '../_utils/audit';
import { isAuthenticated } from '../_utils/auth';
import { createErrorResponse, Errors, withErrorHandling } from '../_utils/errors';
import { textInputSchema, validateAndSanitize, validateJson } from '../_utils/sanitize';
import { withRateLimit, RateLimitPresets } from '../_utils/rateLimit';

// Import feature flags
import featureFlags from '../../../lib/featureFlags';
import { requestParse } from '../../../lib/services/parse-service';

/** What the member sees when Sluice cannot parse. The gateway's own words stay in the log. */
function parseFailure(statusCode: number | undefined): NextResponse {
  if (statusCode === 429) {
    return createErrorResponse(
      'The AI service is busy or its budget is used up. Try again later.',
      429,
      undefined,
      'AI_BUSY'
    );
  }
  if (statusCode === 503) {
    return createErrorResponse('Text parsing is not set up yet', 503, undefined, 'AI_UNAVAILABLE');
  }
  return createErrorResponse(
    'The AI service could not parse this right now',
    502,
    undefined,
    'AI_FAILED'
  );
}

// BUG-07 Fix: Only validate feature flags actually required for text parsing
// Previously required all flags (scraping, notion, openai, telegram) which are not needed for parse
function validateFeatureFlags(): string | null {
  // Only check textParser flag - it's the only feature this endpoint requires
  if (!featureFlags.textParser?.enabled) {
    return 'Text parser feature is disabled';
  }

  return null;
}

// Parse text endpoint with rate limiting
export const POST = withRateLimit(
  withErrorHandling(async (request: Request) => {
    // Check authentication
    if (!(await isAuthenticated())) {
      return Errors.unauthorized('Authentication required to parse text');
    }

    // Check feature flags
    const featureFlagError = validateFeatureFlags();
    if (featureFlagError) {
      return Errors.forbidden(featureFlagError);
    }

    try {
      const body = await request.json();

      // Validate and sanitize input using Zod schema
      const validation = validateAndSanitize(textInputSchema, body);
      if (!validation.success) {
        return Errors.badRequest('Invalid input: ' + validation.errors.join(', '));
      }

      const { rawInput } = validation.data;

      // Log the parse request
      const logEntry = await createLogEntry('PARSE_TEXT', { inputLength: rawInput.length });
      await logToAuditTrail(logEntry);

      // Parse and validate the JSON input
      const parsedData = validateJson(rawInput);
      if (!parsedData) {
        return Errors.badRequest('Invalid JSON input');
      }

      // Sluice only: there is no other provider to fall back to.
      const result = await requestParse(parsedData);
      if (!result.success) {
        console.error('[%s] error:', 'PARSE_TEXT', result.error);
        await logToAuditTrail(
          await createLogEntry('PARSE_TEXT_FAILURE', { statusCode: result.statusCode })
        );
        return parseFailure(result.statusCode);
      }

      // Log successful parsing
      await logToAuditTrail(await createLogEntry('PARSE_TEXT_SUCCESS'));

      // Return the parsed data
      return NextResponse.json(result.data);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown error';
      console.error('[%s] error:', 'PARSE_TEXT', message);

      // Log parsing failure
      await logToAuditTrail(await createLogEntry('PARSE_TEXT_FAILURE', { error: message }));

      return Errors.internalServerError('Failed to parse text');
    }
  }),
  '/api/parse',
  RateLimitPresets.AI_SERVICE
);

// Analyze parsed data endpoint
export const PUT = withErrorHandling(async (request: Request) => {
  // Check authentication
  if (!(await isAuthenticated())) {
    return Errors.unauthorized('Authentication required to analyze text');
  }

  try {
    const body = await request.json();
    const { parsedData } = body;

    // Validate input
    if (!parsedData || typeof parsedData !== 'object' || Array.isArray(parsedData)) {
      return Errors.badRequest('Invalid input: parsedData must be a non-empty object');
    }

    // Log the analyze request
    const analyzeLogEntry = await createLogEntry('ANALYZE_PARSED_DATA', {
      keyCount: Object.keys(parsedData).length,
    });
    await logToAuditTrail(analyzeLogEntry);

    // Analyze the data
    const keyCount = Object.keys(parsedData).length;
    const valueTypes: { [key: string]: string } = {};

    for (const [key, value] of Object.entries(parsedData)) {
      valueTypes[key] = Array.isArray(value) ? 'array' : typeof value;
    }

    // Return the analysis
    return NextResponse.json({
      keyCount,
      valueTypes,
    });
  } catch (error) {
    console.error('Analysis error:', error);

    // Log analysis failure
    const failureLogEntry = await createLogEntry('ANALYZE_PARSED_DATA_FAILURE', {
      error: (error as Error).message,
    });
    await logToAuditTrail(failureLogEntry);

    return Errors.internalServerError('Failed to analyze text', {
      service: featureFlags?.textParser?.implementation,
    });
  }
});
