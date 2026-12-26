import { WebMCPError } from '../../src/errors';
import { ProposalManager } from '../../src/services/proposalManager';
import { IProposalPayload } from '../../src/types';

function payload(overrides: Partial<IProposalPayload> = {}): IProposalPayload {
  return {
    kind: 'update_cell',
    notebookPath: 'demo.ipynb',
    targetCellIds: ['cell-1'],
    anchorCellId: 'cell-1',
    previousSource: 'old',
    proposedSource: 'new',
    expectedSourceHash: 'sha256:abc',
    toolName: 'jupyter_update_cell',
    summary: 'Update cell',
    ...overrides
  };
}

describe('ProposalManager', () => {
  it('executes immediately in direct mode', async () => {
    const manager = new ProposalManager();
    const executor = jest.fn(async () => ({ ok: true }));

    const resolution = await manager.stageOrExecute(payload(), executor);

    expect(manager.getMode()).toBe('direct');
    expect(executor).toHaveBeenCalledTimes(1);
    expect(resolution).toEqual({ status: 'accepted', result: { ok: true } });
    expect(manager.getPendingProposals()).toHaveLength(0);
  });

  it('pauses in propose mode until the human accepts', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');
    const executor = jest.fn(async (edited?: string) => ({ edited }));

    const pending = manager.stageOrExecute(payload(), executor);
    const proposals = manager.getPendingProposals('demo.ipynb');
    expect(proposals).toHaveLength(1);
    expect(executor).not.toHaveBeenCalled();

    await manager.acceptProposal(proposals[0].id, 'human edit');

    const resolution = await pending;
    expect(resolution).toMatchObject({
      status: 'accepted',
      editedSource: 'human edit',
      proposalId: proposals[0].id
    });
    expect(executor).toHaveBeenCalledWith('human edit');
    expect(manager.getPendingProposals()).toHaveLength(0);
  });

  it('resolves denials as non-error PROPOSAL_DENIED results', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');
    const executor = jest.fn(async () => ({ ok: true }));

    const pending = manager.stageOrExecute(payload(), executor);
    const [proposal] = manager.getPendingProposals();
    manager.denyProposal(proposal.id, '  not now  ');

    await expect(pending).resolves.toEqual({
      status: 'denied',
      code: 'PROPOSAL_DENIED',
      reason: 'not now'
    });
    expect(executor).not.toHaveBeenCalled();
  });

  it('enforces one pending proposal per target cell', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');

    const first = manager.stageOrExecute(payload(), async () => 'first');
    await expect(
      manager.stageOrExecute(payload(), async () => 'second')
    ).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_PENDING' });

    const [proposal] = manager.getPendingProposals();
    manager.denyProposal(proposal.id);
    await expect(first).resolves.toMatchObject({ status: 'denied' });
  });

  it('allows independent proposals for different cells', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');

    const first = manager.stageOrExecute(
      payload({ targetCellIds: ['cell-1'], anchorCellId: 'cell-1' }),
      async () => 'first'
    );
    const second = manager.stageOrExecute(
      payload({ targetCellIds: ['cell-2'], anchorCellId: 'cell-2' }),
      async () => 'second'
    );

    expect(manager.getPendingProposals()).toHaveLength(2);
    for (const proposal of manager.getPendingProposals()) {
      await manager.acceptProposal(proposal.id);
    }
    await expect(first).resolves.toMatchObject({ status: 'accepted' });
    await expect(second).resolves.toMatchObject({ status: 'accepted' });
  });

  it('cancels staged proposals when the AbortSignal aborts', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');
    const controller = new AbortController();

    const pending = manager.stageOrExecute(
      payload(),
      async () => 'never',
      controller.signal
    );
    controller.abort();

    await expect(pending).resolves.toMatchObject({
      status: 'denied',
      code: 'PROPOSAL_DENIED'
    });
    expect(manager.getPendingProposals()).toHaveLength(0);
  });

  it('auto-denies when the target cell is deleted', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');

    const pending = manager.stageOrExecute(payload(), async () => 'never');
    manager.handleCellDeleted('demo.ipynb', 'cell-1');

    await expect(pending).resolves.toMatchObject({
      status: 'denied',
      code: 'PROPOSAL_DENIED'
    });
  });

  it('detaches the anchor of a staged insert when that cell is deleted', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');

    const pending = manager.stageOrExecute(
      payload({
        kind: 'insert_cell',
        targetCellIds: [],
        anchorCellId: 'cell-1'
      }),
      async () => 'inserted'
    );
    const [proposal] = manager.getPendingProposals();
    expect(proposal.payload.anchorCellId).toBe('cell-1');

    manager.handleCellDeleted('demo.ipynb', 'cell-1');
    expect(manager.getPendingProposals()[0].payload.anchorCellId).toBeNull();

    await manager.acceptProposal(proposal.id);
    await expect(pending).resolves.toMatchObject({ status: 'accepted' });
  });

  it('auto-denies when the notebook closes or is renamed', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');

    const pending = manager.stageOrExecute(payload(), async () => 'never');
    manager.handleNotebookClosedOrRenamed('demo.ipynb', 'Notebook closed.');

    await expect(pending).resolves.toMatchObject({
      status: 'denied',
      reason: 'Notebook closed.'
    });
  });

  it('supports inline edit and undo before acceptance', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');

    const pending = manager.stageOrExecute(
      payload(),
      async edited => edited ?? 'new'
    );
    const [proposal] = manager.getPendingProposals();

    manager.updateProposalSource(proposal.id, 'draft');
    expect(manager.getProposal(proposal.id)?.editedSource).toBe('draft');

    manager.revertProposalEdit(proposal.id);
    expect(manager.getProposal(proposal.id)?.editedSource).toBeUndefined();

    await manager.acceptProposal(proposal.id);
    const resolution = await pending;
    expect(resolution).toMatchObject({
      status: 'accepted',
      result: 'new'
    });
  });

  it('rejects with the executor error when acceptance fails', async () => {
    const manager = new ProposalManager();
    manager.setMode('propose');

    const pending = manager.stageOrExecute(payload(), async () => {
      throw new WebMCPError('STALE_CELL', 'stale');
    });
    const [proposal] = manager.getPendingProposals();
    await manager.acceptProposal(proposal.id);

    await expect(pending).rejects.toMatchObject({ code: 'STALE_CELL' });
  });
});
