import { isWebMCPError } from '../errors';
import { LIMITS } from '../limits';
import { ProposalResolution } from '../types';
import { IWebMCPToolResult } from './types';

export interface ITruncatedResult {
  truncated: true;
  message: string;
  preview?: string;
}

export function isTruncatedResult(value: unknown): value is ITruncatedResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { truncated?: unknown }).truncated === true
  );
}

/**
 * Caps any tool payload by serialized size. Oversized results are replaced
 * with an explicit truncation marker rather than silently sliced.
 */
export function boundJson<T>(
  value: T,
  maxChars: number = LIMITS.MAX_TOOL_RESULT_CHARS
): T | ITruncatedResult {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return {
      truncated: true,
      message: 'Result could not be serialized as JSON.'
    };
  }
  if (serialized === undefined || serialized.length <= maxChars) {
    return value;
  }
  return {
    truncated: true,
    message: `Result exceeded the ${maxChars}-character payload cap and was not returned in full. Narrow the request (limit, startIndex, or includeOutputs).`,
    preview: serialized.slice(0, Math.max(0, maxChars - 256))
  };
}

function textContent(value: unknown): string {
  if (typeof value === 'string') {
    return value;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function okResult<T>(value: T): IWebMCPToolResult {
  const bounded = boundJson(value);
  return {
    content: [{ type: 'text', text: textContent(bounded) }],
    structuredContent: bounded,
    isError: false
  };
}

export function errorCodeOf(error: unknown): string {
  if (isWebMCPError(error)) {
    return error.code;
  }
  if (error instanceof Error) {
    return 'INTERNAL_ERROR';
  }
  return 'UNKNOWN_ERROR';
}

export function errorResult(error: unknown): IWebMCPToolResult {
  const code = errorCodeOf(error);
  const message =
    error instanceof Error ? error.message : 'An unknown error occurred.';
  const details = isWebMCPError(error) ? (error.details ?? null) : null;
  const structured = boundJson({ code, message, details });
  return {
    content: [{ type: 'text', text: textContent(structured) }],
    structuredContent: structured,
    isError: true
  };
}

/**
 * Denials are ordinary, non-error outcomes so the agent can adapt on its
 * next turn instead of treating the human's choice as a failure.
 */
export function deniedResult(reason: string): IWebMCPToolResult {
  const structured = {
    status: 'denied' as const,
    code: 'PROPOSAL_DENIED' as const,
    reason
  };
  return {
    content: [{ type: 'text', text: textContent(structured) }],
    structuredContent: structured,
    isError: false
  };
}

export function resolutionResult(
  resolution: ProposalResolution
): IWebMCPToolResult {
  if (resolution.status === 'denied') {
    return deniedResult(resolution.reason);
  }
  const base: Record<string, unknown> =
    typeof resolution.result === 'object' && resolution.result !== null
      ? { ...(resolution.result as Record<string, unknown>) }
      : { value: resolution.result };
  if (resolution.editedSource !== undefined) {
    base.editedSource = resolution.editedSource;
  }
  return okResult(base);
}
