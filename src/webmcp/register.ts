import { invalidArgumentError } from '../errors';
import { IActivityLog } from '../tokens';
import { IWebMCPRegistrationState } from '../types';
import {
  detectTransport,
  getModelContext,
  normalizeArguments,
  normalizeToolResult
} from './normalize';
import { errorResult } from './results';
import {
  IModelContextHost,
  IModelContextRegistry,
  IWebMCPToolDefinition,
  IWebMCPToolResult
} from './types';

export interface IWebMCPRegistryOptions {
  activity: IActivityLog;
  tools: IWebMCPToolDefinition[];
  host?: IModelContextHost;
}

function describeTool(
  tool: IWebMCPToolDefinition
): IWebMCPRegistrationState['registeredTools'][number] {
  return {
    name: tool.name,
    description: tool.description,
    readOnlyHint: tool.annotations.readOnlyHint === true,
    untrustedContentHint: tool.annotations.untrustedContentHint === true
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Owns the only touch point with `document.modelContext`. Everything else in
 * the extension keeps working when registration is unavailable or throws.
 */
export class WebMCPRegistry {
  private readonly _activity: IActivityLog;
  private readonly _tools: IWebMCPToolDefinition[];
  private readonly _host?: IModelContextHost;
  private _controller: AbortController | null = null;
  private readonly _unregister: Array<() => void> = [];
  private _state: IWebMCPRegistrationState = {
    status: 'unavailable',
    registeredTools: []
  };

  constructor(options: IWebMCPRegistryOptions) {
    this._activity = options.activity;
    this._tools = options.tools;
    this._host = options.host;
  }

  getTools(): IWebMCPToolDefinition[] {
    return [...this._tools];
  }

  getState(): IWebMCPRegistrationState {
    return {
      ...this._state,
      registeredTools: [...this._state.registeredTools]
    };
  }

  isNativeTransportAvailable(): boolean {
    return detectTransport(this._host).available;
  }

  transportName(): string {
    return detectTransport(this._host).transportName;
  }

  async register(): Promise<IWebMCPRegistrationState> {
    const descriptors = this._tools.map(describeTool);
    const registry = getModelContext(this._host);

    if (!registry) {
      this._setState({
        status: 'unavailable',
        errorReason:
          'document.modelContext is not available in this browser. Notebook features stay active; only agent tool registration is disabled.',
        registeredTools: descriptors
      });
      return this.getState();
    }

    this._controller = new AbortController();
    const registered: IWebMCPRegistrationState['registeredTools'] = [];

    try {
      for (const tool of this._tools) {
        await this._registerOne(registry, tool);
        registered.push(describeTool(tool));
      }
      this._setState({ status: 'ready', registeredTools: registered });
    } catch (error) {
      this._setState({
        status: 'error',
        errorReason: errorMessage(error),
        registeredTools: registered
      });
    }
    return this.getState();
  }

  /**
   * Round-trip execution path used by local shims and tests. Arguments follow
   * the browser convention (object or JSON string) and results are normalized
   * to the `{ content, structuredContent, isError }` envelope.
   */
  async executeTool(
    name: string,
    rawArgs: unknown,
    options?: { signal?: AbortSignal }
  ): Promise<IWebMCPToolResult> {
    const tool = this._tools.find(candidate => candidate.name === name);
    if (!tool) {
      throw invalidArgumentError('toolName', `Unknown tool "${name}".`);
    }
    try {
      const args = normalizeArguments(rawArgs);
      const result = await tool.execute(args, {
        toolName: name,
        signal: options?.signal
      });
      return normalizeToolResult(result);
    } catch (error) {
      return errorResult(error);
    }
  }

  dispose(): void {
    if (this._controller) {
      this._controller.abort();
      this._controller = null;
    }
    while (this._unregister.length > 0) {
      const unregister = this._unregister.pop();
      try {
        unregister?.();
      } catch {
        // A shim may already have dropped the tool; nothing to clean up.
      }
    }
    this._setState({
      status: 'unavailable',
      errorReason: 'PyTab WebMCP tools were unregistered.',
      registeredTools: this._tools.map(describeTool)
    });
  }

  private async _registerOne(
    registry: IModelContextRegistry,
    tool: IWebMCPToolDefinition
  ): Promise<void> {
    const signal = this._controller?.signal;
    let result: unknown;
    try {
      result = await Promise.resolve(registry.registerTool(tool, { signal }));
    } catch (firstError) {
      // Some shims reject the options bag; retry with the bare tool.
      try {
        result = await Promise.resolve(registry.registerTool(tool));
      } catch {
        throw firstError;
      }
    }

    if (typeof result === 'function') {
      this._unregister.push(result as () => void);
    } else if (signal) {
      this._unregister.push(() => {
        if (typeof registry.unregisterTool === 'function') {
          registry.unregisterTool(tool.name);
        }
      });
    }
  }

  private _setState(state: IWebMCPRegistrationState): void {
    this._state = state;
    this._activity.setRegistrationState(state);
  }
}
