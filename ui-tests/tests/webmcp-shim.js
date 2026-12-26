/**
 * Playwright shim for `document.modelContext`.
 *
 * Mirrors the native imperative WebMCP calling convention closely enough to
 * exercise registration, JSON-stringified arguments, and envelope
 * normalization without a Chromium origin trial.
 */
(() => {
  const tools = [];
  const state = { registered: [], executed: [], unregistered: [] };

  const parseArgs = args => {
    if (args === undefined || args === null) {
      return {};
    }
    if (typeof args === 'string') {
      return args.trim() === '' ? {} : JSON.parse(args);
    }
    return args;
  };

  const modelContext = {
    transportName: 'playwright-shim',
    registerTool(tool, options) {
      if (options && options.signal) {
        options.signal.addEventListener('abort', () => {
          const index = tools.findIndex(candidate => candidate.name === tool.name);
          if (index !== -1) {
            tools.splice(index, 1);
          }
        });
      }
      if (!tools.some(candidate => candidate.name === tool.name)) {
        tools.push(tool);
        state.registered.push(tool.name);
      }
      return undefined;
    },
    unregisterTool(name) {
      const index = tools.findIndex(candidate => candidate.name === name);
      if (index !== -1) {
        tools.splice(index, 1);
        state.unregistered.push(name);
      }
    },
    getTools() {
      return tools.map(tool => ({
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations
      }));
    }
  };

  Object.defineProperty(document, 'modelContext', {
    value: modelContext,
    configurable: true
  });

  window.__webmcpShim = {
    tools,
    state,
    async execute(name, args) {
      const tool = tools.find(candidate => candidate.name === name);
      if (!tool) {
        throw new Error(`Unknown tool: ${name}`);
      }
      const result = await tool.execute(parseArgs(args), { toolName: name });
      state.executed.push({ name, args });
      return result;
    }
  };
})();
