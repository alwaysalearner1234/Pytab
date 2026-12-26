/**
 * Structural types for the experimental imperative WebMCP API
 * (`document.modelContext.registerTool()`), polyfills, and local relays.
 */

export interface IWebMCPToolContent {
  type: 'text';
  text: string;
}

export interface IWebMCPToolResult<T = unknown> {
  content: IWebMCPToolContent[];
  structuredContent: T;
  isError: boolean;
}

export interface IWebMCPToolAnnotations {
  readOnlyHint?: boolean;
  untrustedContentHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

export interface IWebMCPToolInvocationContext {
  toolName: string;
  signal?: AbortSignal;
}

export type WebMCPToolHandler = (
  args: Record<string, unknown>,
  context: IWebMCPToolInvocationContext
) => Promise<IWebMCPToolResult> | IWebMCPToolResult;

export interface IWebMCPToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: IWebMCPToolAnnotations;
  execute: WebMCPToolHandler;
}

export interface IModelContextRegistry {
  registerTool(
    tool: IWebMCPToolDefinition,
    options?: { signal?: AbortSignal }
  ): unknown;
  unregisterTool?(name: string): void;
  getTools?(): unknown[];
  [key: string]: unknown;
}

export interface IModelContextHost {
  modelContext?: IModelContextRegistry;
}

export interface IWebMCPTransportInfo {
  available: boolean;
  transportName: string;
}
