import { invalidArgumentError } from '../errors';
import {
  IModelContextHost,
  IModelContextRegistry,
  IWebMCPToolContent,
  IWebMCPToolResult,
  IWebMCPTransportInfo
} from './types';

/**
 * Returns the host's `document.modelContext` registry when present.
 * Detection is deliberately defensive: shims may expose partial objects.
 */
export function getModelContext(
  host: IModelContextHost | undefined = typeof document === 'undefined'
    ? undefined
    : (document as unknown as IModelContextHost)
): IModelContextRegistry | null {
  const registry = host?.modelContext;
  if (
    !registry ||
    typeof registry !== 'object' ||
    typeof registry.registerTool !== 'function'
  ) {
    return null;
  }
  return registry;
}

export function detectTransport(
  host: IModelContextHost | undefined = typeof document === 'undefined'
    ? undefined
    : (document as unknown as IModelContextHost)
): IWebMCPTransportInfo {
  const registry = getModelContext(host);
  if (!registry) {
    return { available: false, transportName: 'none' };
  }
  const candidate = registry as Record<string, unknown>;
  const name =
    (typeof candidate.transportName === 'string' && candidate.transportName) ||
    (typeof candidate.name === 'string' && candidate.name) ||
    'native';
  return { available: true, transportName: name };
}

/**
 * Chrome passes tool arguments as a JSON string while other clients pass an
 * object. Normalize both calling conventions into a plain object.
 */
export function normalizeArguments(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null) {
    return {};
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return {};
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw invalidArgumentError(
        'arguments',
        'Expected JSON-encoded arguments.'
      );
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      throw invalidArgumentError('arguments', 'Expected a JSON object.');
    }
    return parsed as Record<string, unknown>;
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalidArgumentError('arguments', 'Expected a JSON object.');
  }
  return raw as Record<string, unknown>;
}

function parseJsonObject(text: string): unknown {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function normalizeContent(raw: unknown): IWebMCPToolContent[] {
  if (typeof raw === 'string') {
    return [{ type: 'text', text: raw }];
  }
  if (Array.isArray(raw)) {
    return raw.map(item => {
      if (typeof item === 'string') {
        return { type: 'text' as const, text: item };
      }
      const record =
        typeof item === 'object' && item !== null
          ? (item as Record<string, unknown>)
          : {};
      return {
        type: 'text' as const,
        text:
          typeof record.text === 'string' ? record.text : JSON.stringify(item)
      };
    });
  }
  if (typeof raw === 'object' && raw !== null) {
    return [{ type: 'text', text: JSON.stringify(raw) }];
  }
  return [{ type: 'text', text: String(raw ?? '') }];
}

/**
 * Normalizes `{ content, structuredContent, isError }` envelopes across
 * native browsers, `@w3c/webmcp-polyfill`, `@mcp-b/global`, and local relays.
 * Plain objects and strings returned by shims are wrapped into envelopes.
 */
export function normalizeToolResult(raw: unknown): IWebMCPToolResult {
  if (raw === undefined || raw === null) {
    return {
      content: [{ type: 'text', text: '' }],
      structuredContent: null,
      isError: false
    };
  }

  if (typeof raw === 'string') {
    const parsed = parseJsonObject(raw);
    const structured = parsed ?? { text: raw };
    return {
      content: [{ type: 'text', text: raw }],
      structuredContent: structured,
      isError: false
    };
  }

  if (typeof raw !== 'object') {
    return {
      content: [{ type: 'text', text: String(raw) }],
      structuredContent: raw,
      isError: false
    };
  }

  const record = raw as Record<string, unknown>;
  const isError = record.isError === true;
  const hasContent = record.content !== undefined;
  const hasStructured = record.structuredContent !== undefined;

  if (!hasContent && !hasStructured) {
    return {
      content: normalizeContent(record),
      structuredContent: record,
      isError
    };
  }

  let structured: unknown;
  if (hasStructured) {
    structured = record.structuredContent;
  } else if (typeof record.content === 'string') {
    structured = parseJsonObject(record.content) ?? { text: record.content };
  } else {
    structured = null;
  }

  return {
    content: hasContent
      ? normalizeContent(record.content)
      : normalizeContent(structured),
    structuredContent: structured,
    isError
  };
}
