/**
 * Parse Service
 * Core business logic for text parsing operations
 */

import axios from 'axios';
import featureFlags from '@/lib/featureFlags';
import {
  isGatewayEnabled,
  gatewayText,
  shouldFallbackToDirectCalls,
} from '@/lib/clients/sluice-gateway';

// Helper function to get API endpoints with fallbacks
const getApiEndpoints = () => {
  return {
    deepseek: process.env.DEEPSEEK_API_ENDPOINT,
    openai: process.env.OPENAI_API_ENDPOINT,
    azure: process.env.AZURE_CONTENT_API_ENDPOINT,
  };
};

// Validate environment variables
function validateEnvironmentVariables(): boolean {
  const requiredVars = [
    'DEEPSEEK_API_ENDPOINT',
    'OPENAI_API_ENDPOINT',
    'AZURE_CONTENT_API_ENDPOINT',
  ];

  const missingVars = requiredVars.filter(varName => !process.env[varName]);

  if (missingVars.length > 0) {
    console.error(`Missing required environment variables: ${missingVars.join(', ')}`);
    return false;
  }

  return true;
}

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
 * Parse text content using the configured AI service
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

  // Validate environment variables
  if (!validateEnvironmentVariables()) {
    return {
      success: false,
      error: 'Text parser service is not properly configured',
      statusCode: 500,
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

  // Get API endpoints
  const apiEndpoints = getApiEndpoints();

  // Determine which implementation to use based on feature flags
  // Safe access since validateFeatureFlags already confirmed textParser is enabled
  const implementation = featureFlags.textParser?.implementation;
  if (!implementation) {
    return {
      success: false,
      error: 'Text parser implementation not configured',
      statusCode: 500,
    };
  }

  const endpointMap: Record<'deepseek' | 'openai' | 'azure', string | undefined> = {
    deepseek: apiEndpoints.deepseek,
    openai: apiEndpoints.openai,
    azure: apiEndpoints.azure,
  };

  const endpoint = endpointMap[implementation as keyof typeof endpointMap];
  if (!endpoint) {
    return {
      success: false,
      error: 'Invalid text parser implementation',
      statusCode: 400,
    };
  }

  // Try Sluice gateway first if enabled
  if (isGatewayEnabled()) {
    const gatewayResult = await gatewayText(
      {
        instructions:
          'Extract the structured content from the following parsed input. Reply with a JSON object only.',
        input: JSON.stringify(parsedData),
      },
      { model: 'cheap-fast', operation: 'parse_text' }
    );

    if (gatewayResult.success && gatewayResult.data) {
      // The direct parser's response contract is undocumented, so hand back parsed JSON when the
      // model produced it and the raw text otherwise, rather than guessing a shape.
      try {
        const decoded = JSON.parse(gatewayResult.data) as unknown;
        // `null`, a bare number or a string are valid JSON but not extracted content.
        if (typeof decoded === 'object' && decoded !== null) {
          return { success: true, data: decoded };
        }
      } catch {
        // Not JSON: fall through to the raw text.
      }
      return { success: true, data: { text: gatewayResult.data } };
    }

    // Fall back to direct calls if configured
    if (!shouldFallbackToDirectCalls()) {
      return {
        success: false,
        error: gatewayResult.error || 'Gateway request failed',
        statusCode: gatewayResult.statusCode || 502,
      };
    }
  }

  try {
    const response = await axios.post(endpoint, { data: parsedData }, { timeout: 30000 });

    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to parse text';
    return {
      success: false,
      error: message,
      statusCode: 500,
    };
  }
}
