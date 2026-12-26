/**
 * Summarize Service
 * Core business logic for text summarization operations.
 *
 * Summaries go through the Sluice gateway and nowhere else: when Sluice is not set up or fails,
 * the caller gets an error. The member's text is never sent to another provider.
 */

import featureFlags from '@/lib/featureFlags';
import { assistModel } from '@/lib/ai/assist';
import { gatewayText } from '@/lib/clients/sluice-gateway';
import { gatewayFailure } from '@/lib/services/gateway-failure';

export interface SummarizeServiceResult {
  success: boolean;
  data?: { summary: string };
  error?: string;
  statusCode?: number;
}

/**
 * Ask Sluice for a summary. Callers check their own feature flag and sign-in first.
 * @param rawText - The raw text input to summarize
 */
export async function requestSummary(rawText: string): Promise<SummarizeServiceResult> {
  // `implementation` names a provider (e.g. huggingface), not a Sluice model alias, so this uses
  // the same model as AI assist.
  const result = await gatewayText(
    {
      instructions: 'Summarize the following text concisely.',
      input: rawText,
    },
    { model: assistModel(), operation: 'summarize-text' }
  );

  if (!result.success || !result.data) {
    return gatewayFailure('summarize-text', result);
  }

  return { success: true, data: { summary: result.data } };
}

/**
 * Summarize text content, if the summarization feature is on
 * @param rawText - The raw text input to summarize
 * @returns SummarizeServiceResult with the summary or error
 */
export async function summarizeText(rawText: string): Promise<SummarizeServiceResult> {
  if (!featureFlags.summarization?.enabled) {
    return {
      success: false,
      error: 'Summarization feature is disabled',
      statusCode: 403,
    };
  }

  return requestSummary(rawText);
}
