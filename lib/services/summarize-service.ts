/**
 * Summarize Service
 * Core business logic for text summarization operations
 */

import axios from 'axios';
import featureFlags from '@/lib/featureFlags';
import {
  isGatewayEnabled,
  gatewayText,
  shouldFallbackToDirectCalls,
} from '@/lib/clients/sluice-gateway';

// Helper function to get API configuration
const getApiConfig = () => {
  return {
    summarizationUrl: process.env.SUMMARIZATION_API_URL || 'https://api.summarization.ai/summarize',
    approvalUrl: process.env.APPROVAL_API_URL || 'https://api.summarization.ai/approve',
  } as const;
};

export interface SummarizeServiceResult {
  success: boolean;
  data?: unknown;
  error?: string;
  statusCode?: number;
}

/**
 * Summarize text content using the configured AI service
 * @param rawText - The raw text input to summarize
 * @returns SummarizeServiceResult with the summary or error
 */
export async function summarizeText(rawText: string): Promise<SummarizeServiceResult> {
  // Check if summarization feature is enabled
  if (!featureFlags.summarization?.enabled) {
    return {
      success: false,
      error: 'Summarization feature is disabled',
      statusCode: 403,
    };
  }

  // Try Sluice gateway first if enabled
  if (isGatewayEnabled()) {
    // `implementation` names a direct provider (e.g. huggingface), not a Sluice model alias, so
    // the gateway picks the model: a cheap one is plenty for summaries.
    const gatewayResult = await gatewayText(
      {
        instructions: 'Summarize the following text concisely.',
        input: rawText,
      },
      { model: 'cheap-fast', operation: 'summarize_text' }
    );

    if (gatewayResult.success) {
      // Same shape the direct summarization service returns.
      return { success: true, data: { summary: gatewayResult.data } };
    }

    if (!shouldFallbackToDirectCalls()) {
      return {
        success: false,
        error: gatewayResult.error || 'Gateway request failed',
        statusCode: gatewayResult.statusCode || 502,
      };
    }
  }

  try {
    const apiConfig = getApiConfig();
    const response = await axios.post(
      apiConfig.summarizationUrl,
      { text: rawText },
      { timeout: 30000 }
    );

    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to summarize text';
    return {
      success: false,
      error: message,
      statusCode: 500,
    };
  }
}

/**
 * Approve a summary using the configured AI service
 * @param summary - The summary to approve
 * @returns SummarizeServiceResult with the approval result or error
 */
export async function approveSummary(summary: string): Promise<SummarizeServiceResult> {
  try {
    const apiConfig = getApiConfig();
    const response = await axios.post(apiConfig.approvalUrl, { summary }, { timeout: 30000 });

    return {
      success: true,
      data: response.data,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to approve summary';
    return {
      success: false,
      error: message,
      statusCode: 500,
    };
  }
}
