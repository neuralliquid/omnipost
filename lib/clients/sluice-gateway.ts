/**
 * Sluice AI Gateway Client
 *
 * OpenAI-compatible gateway that routes AI requests through Sluice
 * for centralized cost tracking, model abstraction, and failover.
 *
 * Sluice exposes /v1/responses and /v1/embeddings endpoints.
 * When enabled via feature flags, all AI service calls are routed
 * through the gateway instead of directly to individual providers.
 *
 * @see https://github.com/celladore/sluice
 */

import featureFlags from '@/lib/featureFlags';

export interface SluiceRequestOptions {
  /** Target model/deployment (e.g., 'gpt-4', 'text-embedding-ada-002') */
  model?: string;
  /** Request timeout in milliseconds */
  timeoutMs?: number;
  /** Operation name for cost attribution */
  operation?: string;
}

/** Why a gateway call failed, for the failures a member can do something about. */
export type SluiceFailureReason = 'budget_exceeded' | 'rate_limited';

/** The `metadata.app` value Sluice attributes spend to (ADR 17). */
export const SLUICE_APP = 'omnipost';

/**
 * Tells a spent budget or a throttle apart from other failures. LiteLLM reports a spent budget in
 * the error text, so this matches on wording as well as on the 429 status.
 */
export function classifyGatewayFailure(
  statusCode: number,
  errorText: string
): SluiceFailureReason | undefined {
  if (/budget/i.test(errorText) && /exceed/i.test(errorText)) return 'budget_exceeded';
  if (statusCode === 429) return 'rate_limited';
  return undefined;
}

export interface SluiceResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  statusCode?: number;
  reason?: SluiceFailureReason;
  /** Cost attribution metadata from gateway */
  costMetadata?: {
    model: string;
    tokensUsed?: number;
    estimatedCost?: number;
  };
}

/**
 * Get Sluice gateway configuration from environment and feature flags
 */
function getGatewayConfig(): { url: string; apiKey: string } | null {
  const gatewayFlag = featureFlags.aiGateway;
  if (!gatewayFlag || typeof gatewayFlag !== 'object' || !gatewayFlag.enabled) {
    return null;
  }

  const url = process.env.SLUICE_GATEWAY_URL || '';
  const apiKey = process.env.SLUICE_API_KEY || '';

  if (!url) {
    console.warn('Sluice gateway enabled but SLUICE_GATEWAY_URL not set');
    return null;
  }

  return { url, apiKey };
}

/**
 * Check if the Sluice gateway is available and enabled
 */
export function isGatewayEnabled(): boolean {
  return getGatewayConfig() !== null;
}

/**
 * Check if direct provider calls should be used as fallback
 */
export function shouldFallbackToDirectCalls(): boolean {
  const gatewayFlag = featureFlags.aiGateway;
  if (!gatewayFlag || typeof gatewayFlag !== 'object') return true;
  return gatewayFlag.fallbackToDirectCalls !== false;
}

/**
 * Route a chat/completion request through the Sluice gateway
 */
export async function gatewayPost<T = unknown>(
  path: string,
  body: Record<string, unknown>,
  options: SluiceRequestOptions = {}
): Promise<SluiceResponse<T>> {
  const config = getGatewayConfig();
  if (!config) {
    return {
      success: false,
      error: 'Sluice gateway not configured',
      statusCode: 503,
    };
  }

  const { timeoutMs = 30000, operation = 'unknown' } = options;
  const url = `${config.url}${path}`;

  // Validate URL before fetching
  try {
    new URL(url);
  } catch {
    return { success: false, error: 'Invalid gateway URL', statusCode: 502 };
  }

  const controller = new globalThis.AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Sluice-Operation': operation,
    };

    if (config.apiKey.trim()) {
      headers['Authorization'] = `Bearer ${config.apiKey}`;
    }

    // ADR 17: every request names its app and agent. Callers may override but never omit them.
    const metadata = {
      app: SLUICE_APP,
      agent: operation,
      ...(typeof body.metadata === 'object' && body.metadata !== null ? body.metadata : {}),
    };

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...body, metadata }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      return {
        success: false,
        error: `Gateway request failed: ${response.statusText}${errorText ? ` — ${errorText.slice(0, 200)}` : ''}`,
        statusCode: response.status,
        reason: classifyGatewayFailure(response.status, errorText),
        costMetadata: tryParseCostHeader(response),
      };
    }

    const data = (await response.json()) as T;

    return {
      success: true,
      data,
      statusCode: response.status,
      costMetadata: tryParseCostHeader(response),
    };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return {
        success: false,
        error: `Gateway request timed out after ${timeoutMs}ms`,
        statusCode: 408,
      };
    }

    return {
      success: false,
      error: error instanceof Error ? error.message : 'Gateway request failed',
      statusCode: 502,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

interface ResponsesOutputContent {
  type?: string;
  text?: string;
}

interface ResponsesPayload {
  output_text?: string;
  output?: Array<{ type?: string; content?: ResponsesOutputContent[] }>;
  status?: string;
}

/** Pulls the model's text out of an OpenAI Responses API payload. */
export function extractResponsesText(payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const data = payload as ResponsesPayload;
  if (typeof data.output_text === 'string' && data.output_text.trim()) return data.output_text;
  const parts: string[] = [];
  for (const item of data.output ?? []) {
    for (const content of item.content ?? []) {
      if ((content.type === 'output_text' || content.type === 'text') && content.text) {
        parts.push(content.text);
      }
    }
  }
  return parts.join('');
}

export interface GatewayTextRequest {
  /** System-level guidance for the model. */
  instructions: string;
  /** The user-supplied text the model works on. */
  input: string;
}

/**
 * Ask the gateway for plain text on the Responses API (`instructions` + `input`).
 *
 * Sluice's /v1/responses endpoint takes the Responses shape, not chat-completions `messages`.
 * The reply is reduced to its text so callers never touch the raw payload.
 */
export async function gatewayText(
  request: GatewayTextRequest,
  options: SluiceRequestOptions = {}
): Promise<SluiceResponse<string>> {
  const model = options.model || 'premium';
  const response = await gatewayPost<unknown>(
    '/v1/responses',
    { model, instructions: request.instructions, input: request.input },
    { ...options, model }
  );
  if (!response.success) return { ...response, data: undefined };
  const text = extractResponsesText(response.data).trim();
  if (!text) {
    return { success: false, error: 'The gateway returned an empty reply', statusCode: 502 };
  }
  return { ...response, data: text };
}

/**
 * Route a chat-style text request through the gateway.
 *
 * The first system message becomes the Responses `instructions`; the rest are joined into `input`.
 */
export async function gatewayCompletion(
  messages: Array<{ role: string; content: string }>,
  options: SluiceRequestOptions = {}
): Promise<SluiceResponse> {
  const instructions = messages
    .filter(message => message.role === 'system')
    .map(message => message.content)
    .join('\n\n');
  const input = messages
    .filter(message => message.role !== 'system')
    .map(message => message.content)
    .join('\n\n');
  return gatewayText({ instructions, input }, options);
}

/**
 * Route an embedding request through the gateway
 */
export async function gatewayEmbedding(
  input: string,
  options: SluiceRequestOptions = {}
): Promise<SluiceResponse<{ data: Array<{ embedding: number[] }> }>> {
  return gatewayPost(
    '/v1/embeddings',
    {
      model: options.model || 'text-embedding-ada-002',
      input,
    },
    options
  );
}

/**
 * Try to extract cost metadata from gateway response headers
 */
function tryParseCostHeader(response: Response): SluiceResponse['costMetadata'] {
  try {
    const model = response.headers.get('x-sluice-model') || '';
    const tokens = response.headers.get('x-sluice-tokens');
    const cost = response.headers.get('x-sluice-cost');

    if (!model) return undefined;

    return {
      model,
      tokensUsed: tokens ? parseInt(tokens, 10) : undefined,
      estimatedCost: cost ? parseFloat(cost) : undefined,
    };
  } catch {
    return undefined;
  }
}
