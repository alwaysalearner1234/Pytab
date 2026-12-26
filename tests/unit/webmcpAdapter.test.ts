import { WebMCPError } from '../../src/errors';
import { NotebookAdapter } from '../../src/jupyter/notebookAdapter';
import { AccessManager } from '../../src/services/accessManager';
import { ActivityLog } from '../../src/services/activityLog';
import { OutputSelectionManager } from '../../src/services/outputSelectionManager';
import { ProposalManager } from '../../src/services/proposalManager';
import { ReviewManager } from '../../src/services/reviewManager';
import { computeSourceHash } from '../../src/utils/hash';
import { WebMCPRegistry } from '../../src/webmcp/register';
import { createToolDefinitions } from '../../src/webmcp/toolDefinitions';
import { IModelContextRegistry } from '../../src/webmcp/types';
import {
  createFakeAdapter,
  createFakeNotebook,
  createFakePanel
} from '../helpers/mockNotebook';

interface IFakeRegistry extends IModelContextRegistry {
  registered: string[];
  unregistered: string[];
}

function createFakeRegistry(
  mode: 'ok' | 'throws' | 'reject-options' = 'ok'
): IFakeRegistry {
  const registered: string[] = [];
  const unregistered: string[] = [];
  return {
    registered,
    unregistered,
    registerTool(tool, options) {
      if (mode === 'throws') {
        throw new Error('registration exploded');
      }
      if (mode === 'reject-options' && options) {
        throw new TypeError('options bag not supported');
      }
      registered.push(tool.name);
      return undefined;
    },
    unregisterTool(name: string) {
      unregistered.push(name);
    }
  };
}

function setup() {
  const shared = createFakeNotebook(['a']);
  const panel = createFakePanel('demo.ipynb', shared);
  const adapter = createFakeAdapter(panel);
  const access = new AccessManager();
  const activity = new ActivityLog();
  const proposals = new ProposalManager();
  const review = new ReviewManager(access);
  const outputSelection = new OutputSelectionManager(access);
  const tools = createToolDefinitions({
    adapter: adapter as unknown as NotebookAdapter,
    access,
    activity,
    proposals,
    review,
    outputSelection
  });
  return { shared, panel, tools, activity, proposals, access };
}

describe('WebMCPRegistry transport handling', () => {
  it('reports unavailable without document.modelContext but keeps 22 tools', async () => {
    const { tools, activity } = setup();
    const registry = new WebMCPRegistry({ activity, tools, host: {} });

    const state = await registry.register();

    expect(state.status).toBe('unavailable');
    expect(state.registeredTools).toHaveLength(22);
    expect(state.errorReason).toContain('document.modelContext');
    expect(activity.getRegistrationState().status).toBe('unavailable');
    expect(registry.isNativeTransportAvailable()).toBe(false);
  });

  it('registers all 22 tools when a native registry is present', async () => {
    const { tools, activity } = setup();
    const fake = createFakeRegistry();
    const registry = new WebMCPRegistry({
      activity,
      tools,
      host: { modelContext: fake }
    });

    const state = await registry.register();

    expect(state.status).toBe('ready');
    expect(fake.registered).toHaveLength(22);
    expect(fake.registered).toContain('jupyter_update_cell');
    expect(activity.getRegistrationState().status).toBe('ready');
  });

  it('retries without the options bag when a shim rejects it', async () => {
    const { tools, activity } = setup();
    const fake = createFakeRegistry('reject-options');
    const registry = new WebMCPRegistry({
      activity,
      tools,
      host: { modelContext: fake }
    });

    const state = await registry.register();

    expect(state.status).toBe('ready');
    expect(fake.registered).toHaveLength(22);
  });

  it('surfaces registration failures as WebMCP error with the reason', async () => {
    const { tools, activity } = setup();
    const registry = new WebMCPRegistry({
      activity,
      tools,
      host: { modelContext: createFakeRegistry('throws') }
    });

    const state = await registry.register();

    expect(state.status).toBe('error');
    expect(state.errorReason).toContain('registration exploded');
  });

  it('unregisters every tool on dispose', async () => {
    const { tools, activity } = setup();
    const fake = createFakeRegistry();
    const registry = new WebMCPRegistry({
      activity,
      tools,
      host: { modelContext: fake }
    });
    await registry.register();

    registry.dispose();

    expect(fake.unregistered).toHaveLength(22);
    expect(registry.getState().status).toBe('unavailable');
  });
});

describe('WebMCPRegistry round-trip execution', () => {
  it('accepts JSON-stringified arguments and normalizes envelopes', async () => {
    const { tools, activity } = setup();
    const registry = new WebMCPRegistry({ activity, tools, host: {} });

    const result = await registry.executeTool('jupyter_get_context', '{}');

    expect(result.isError).toBe(false);
    expect(result.content[0].type).toBe('text');
    expect(result.structuredContent).toMatchObject({
      activeNotebook: { path: 'demo.ipynb' }
    });
  });

  it('executes a mutation with a verified sourceHash', async () => {
    const { shared, tools, activity } = setup();
    const registry = new WebMCPRegistry({ activity, tools, host: {} });
    const cellId = shared.cells[0].getId();

    const result = await registry.executeTool(
      'jupyter_update_cell',
      JSON.stringify({
        cellId,
        source: 'b',
        expectedSourceHash: computeSourceHash('a')
      })
    );

    expect(result.isError).toBe(false);
    expect(shared.cells[0].getSource()).toBe('b');
  });

  it('rejects stale writes with STALE_CELL', async () => {
    const { shared, tools, activity } = setup();
    const registry = new WebMCPRegistry({ activity, tools, host: {} });
    const cellId = shared.cells[0].getId();

    const result = await registry.executeTool('jupyter_update_cell', {
      cellId,
      source: 'b',
      expectedSourceHash: computeSourceHash('a')
    });
    expect(result.isError).toBe(false);

    const stale = await registry.executeTool('jupyter_update_cell', {
      cellId,
      source: 'c',
      expectedSourceHash: computeSourceHash('a')
    });
    expect(stale.isError).toBe(true);
    expect(stale.structuredContent).toMatchObject({ code: 'STALE_CELL' });
  });

  it('returns PROPOSAL_DENIED as a non-error envelope', async () => {
    const { shared, tools, activity, proposals } = setup();
    proposals.setMode('propose');
    const registry = new WebMCPRegistry({ activity, tools, host: {} });
    const cellId = shared.cells[0].getId();

    const pending = registry.executeTool('jupyter_update_cell', {
      cellId,
      source: 'b',
      expectedSourceHash: computeSourceHash('a')
    });

    await new Promise(resolve => setTimeout(resolve, 0));
    const [proposal] = proposals.getPendingProposals();
    expect(proposal).toBeDefined();
    proposals.denyProposal(proposal.id, 'not now');

    const result = await pending;
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toMatchObject({
      code: 'PROPOSAL_DENIED',
      reason: 'not now'
    });
    expect(shared.cells[0].getSource()).toBe('a');
    expect(activity.getEntries()[0].status).toBe('denied');
  });

  it('throws for unknown tool names', async () => {
    const { tools, activity } = setup();
    const registry = new WebMCPRegistry({ activity, tools, host: {} });

    await expect(registry.executeTool('nope', {})).rejects.toBeInstanceOf(
      WebMCPError
    );
  });
});
