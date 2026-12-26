/**
 * Parse Service
 * Core business logic for text parsing operations.
 *
 * Parsing goes through the Sluice gateway and nowhere else: when Sluice is not set up or fails,
 * the caller gets an error. The member's text is never sent to another provider.
 */

import featureFlags from '@/lib/featureFlags';
import { assistModel } from '@/lib/ai/assist';
import { gatewayText } from '@/lib/clients/sluice-gateway';
import { gatewayFailure } from '@/lib/services/gateway-failure';

// Helper to validate all required feature flags
function validateFeatureFlags(): string | null {
  const requiredFlags = [
    { flag: featureFlags.textParser?.enabled, name: 'Text parser' },
    { flag: featureFlags.trigger?.cron?.enabled, name: 'CRON trigger' },
    { flag: featureFlags.trigger?.rss?.enabled, name: 'RSS trigger' },
    { flag: featureFlags.scraping?.enabled, name: 'Scraping' },
    { flag: featureFlags.storage?.notion?.enabled, name: 'Notion storage' },
    { flag: featureFlags.writing?.openai?.enabled, name: 'OpenAI writing' },
    { flag: featureFlags.distribution?.telegram?.enabled, name: 'Telegram distribution' },
  ];

  for (const { flag, name } of requiredFlags) {
    if (!flag) {
      return `${name} feature is disabled`;
    }
  }

  return null;
}

/**
 * Validate JSON input
 */
function validateJson(input: string): object | null {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

export interface ParseServiceResult {
  success: boolean;
  data?: unknown;
  error?: string;
  statusCode?: number;
}

/**
 * Ask Sluice to extract the content of already-decoded input. Callers check their own feature
 * flag and sign-in first.
 * @param parsedData - The decoded JSON input
 */
export async function requestParse(parsedData: object): Promise<ParseServiceResult> {
  const result = await gatewayText(
    {
      instructions:
        'Extract the structured content from the following parsed input. Reply with a JSON object only.',
      input: JSON.stringify(parsedData),
    },
    { model: assistModel(), operation: 'parse-text' }
  );

  if (!result.success || !result.data) {
    return gatewayFailure('parse-text', result);
  }

  // Hand back parsed JSON when the model produced it and the raw text otherwise, rather than
  // guessing a shape.
  try {
    const decoded = JSON.parse(result.data) as unknown;
    // `null`, a bare number or a string are valid JSON but not extracted content.
    if (typeof decoded === 'object' && decoded !== null) {
      return { success: true, data: decoded };
    }
  } catch {
    // Not JSON: fall through to the raw text.
  }
  return { success: true, data: { text: result.data } };
}

/**
 * Parse text content, if the features it depends on are on
 * @param rawInput - The raw text input to parse
 * @returns ParseServiceResult with the parsed data or error
 */
export async function parseText(rawInput: string): Promise<ParseServiceResult> {
  // Check feature flags
  const featureFlagError = validateFeatureFlags();
  if (featureFlagError) {
    return {
      success: false,
      error: featureFlagError,
      statusCode: 403,
    };
  }

  // Parse and validate the JSON input
  const parsedData = validateJson(rawInput);
  if (!parsedData) {
    return {
      success: false,
      error: 'Invalid JSON input',
      statusCode: 400,
    };
  }

  return requestParse(parsedData);
}
