import { WebMCPError } from '../../src/errors';
import { NotebookAdapter } from '../../src/jupyter/notebookAdapter';
import {
  deleteCellOp,
  insertCellOp,
  runCellsOp,
  updateCellOp
} from '../../src/operations/cellOps';
import { AccessManager } from '../../src/services/accessManager';
import { ActivityLog } from '../../src/services/activityLog';
import { ProposalManager } from '../../src/services/proposalManager';
import { computeSourceHash } from '../../src/utils/hash';
import {
  createFakeAdapter,
  createFakeNotebook,
  createFakePanel
} from '../helpers/mockNotebook';

function setup() {
  const shared = createFakeNotebook(['a', 'b']);
  const panel = createFakePanel('demo.ipynb', shared);
  const executed: string[] = [];
  const adapter = createFakeAdapter(panel, executed);
  const access = new AccessManager();
  const activity = new ActivityLog();
  const proposals = new ProposalManager();
  const ctx = {
    adapter: adapter as unknown as NotebookAdapter,
    access,
    activity,
    proposals
  };
  return { shared, panel, adapter, access, activity, proposals, ctx, executed };
}

describe('cell operations in Direct mode', () => {
  it('updates a cell after verifying the live source hash', async () => {
    const { shared, panel, ctx, access } = setup();
    const cellId = shared.cells[0].getId();

    const resolution = await updateCellOp(ctx, {
      cellId,
      source: 'updated',
      expectedSourceHash: computeSourceHash('a')
    });

    expect(resolution.status).toBe('accepted');
    expect(shared.cells[0].getSource()).toBe('updated');
    expect(access.getCellProvenance(panel as never, cellId)).toHaveLength(1);
  });

  it('rejects stale hashes before any mutation', async () => {
    const { shared, ctx } = setup();
    await expect(
      updateCellOp(ctx, {
        cellId: shared.cells[0].getId(),
        source: 'nope',
        expectedSourceHash: 'sha256:deadbeefdeadbeef'
      })
    ).rejects.toMatchObject({ code: 'STALE_CELL' });
    expect(shared.cells[0].getSource()).toBe('a');
  });
});

describe('cell operations in Propose mode', () => {
  it('stages update_cell and applies the human-edited source on accept', async () => {
    const { shared, panel, ctx, proposals, access } = setup();
    proposals.setMode('propose');
    const cellId = shared.cells[0].getId();
    const expectedSourceHash = computeSourceHash('a');

    const pending = updateCellOp(ctx, {
      cellId,
      source: 'agent version',
      expectedSourceHash
    });
    await Promise.resolve();
    const [proposal] = proposals.getPendingProposals();
    expect(proposal.payload.kind).toBe('update_cell');
    expect(shared.cells[0].getSource()).toBe('a');

    await proposals.acceptProposal(proposal.id, 'human version');
    const resolution = await pending;

    expect(resolution).toMatchObject({
      status: 'accepted',
      editedSource: 'human version'
    });
    expect(shared.cells[0].getSource()).toBe('human version');

    const patches = access.getCellApprovedPatches(panel as never, cellId);
    expect(patches).toHaveLength(1);
    expect(patches[0]).toMatchObject({
      kind: 'update_cell',
      edited: true,
      previousSourceHash: expectedSourceHash,
      appliedSourceHash: computeSourceHash('human version')
    });
  });

  it('denies update_cell without mutating or erroring', async () => {
    const { shared, ctx, proposals } = setup();
    proposals.setMode('propose');

    const pending = updateCellOp(ctx, {
      cellId: shared.cells[0].getId(),
      source: 'agent version',
      expectedSourceHash: computeSourceHash('a')
    });
    await Promise.resolve();
    const [proposal] = proposals.getPendingProposals();
    proposals.denyProposal(proposal.id, 'prefer the original');

    await expect(pending).resolves.toEqual({
      status: 'denied',
      code: 'PROPOSAL_DENIED',
      reason: 'prefer the original'
    });
    expect(shared.cells[0].getSource()).toBe('a');
  });

  it('enforces one pending proposal per target cell', async () => {
    const { shared, ctx, proposals } = setup();
    proposals.setMode('propose');
    const cellId = shared.cells[0].getId();

    const first = updateCellOp(ctx, {
      cellId,
      source: 'one',
      expectedSourceHash: computeSourceHash('a')
    });
    await Promise.resolve();

    await expect(
      updateCellOp(ctx, {
        cellId,
        source: 'two',
        expectedSourceHash: computeSourceHash('a')
      })
    ).rejects.toMatchObject({ code: 'PROPOSAL_ALREADY_PENDING' });

    const [proposal] = proposals.getPendingProposals();
    proposals.denyProposal(proposal.id);
    await first;
  });

  it('stages insert_cell with an inline preview and inserts on accept', async () => {
    const { shared, ctx, proposals } = setup();
    proposals.setMode('propose');

    const pending = insertCellOp(ctx, {
      index: 1,
      cellType: 'markdown',
      source: '# heading'
    });
    await Promise.resolve();
    const [proposal] = proposals.getPendingProposals();
    expect(proposal.payload.kind).toBe('insert_cell');
    expect(proposal.payload.anchorCellId).toBe(shared.cells[1].getId());
    expect(shared.cells).toHaveLength(2);

    await proposals.acceptProposal(proposal.id, '# edited heading');
    const resolution = await pending;

    expect(resolution.status).toBe('accepted');
    expect(shared.cells).toHaveLength(3);
    expect(shared.cells[1].getSource()).toBe('# edited heading');
    expect(shared.cells[1].cell_type).toBe('markdown');
  });

  it('stages delete_cell and removes the cell only on accept', async () => {
    const { shared, ctx, proposals } = setup();
    proposals.setMode('propose');
    const cellId = shared.cells[0].getId();

    const pending = deleteCellOp(ctx, {
      cellId,
      expectedSourceHash: computeSourceHash('a')
    });
    await Promise.resolve();
    const [proposal] = proposals.getPendingProposals();
    expect(shared.cells).toHaveLength(2);

    await proposals.acceptProposal(proposal.id);
    await expect(pending).resolves.toMatchObject({
      status: 'accepted',
      result: { deleted: true }
    });
    expect(shared.cells).toHaveLength(1);
    expect(shared.cells.some(cell => cell.getId() === cellId)).toBe(false);
  });

  it('stages run_cells and executes only on accept', async () => {
    const { shared, ctx, proposals, executed } = setup();
    proposals.setMode('propose');
    const cellIds = shared.cells.map(cell => cell.getId());

    const pending = runCellsOp(ctx, { cellIds });
    await Promise.resolve();
    const [proposal] = proposals.getPendingProposals();
    expect(executed).toHaveLength(0);

    await proposals.acceptProposal(proposal.id);
    const resolution = await pending;

    expect(executed).toEqual(cellIds);
    expect(resolution).toMatchObject({
      status: 'accepted',
      result: { aborted: false }
    });
  });

  it('auto-denies pending proposals when the target cell disappears', async () => {
    const { shared, ctx, proposals } = setup();
    proposals.setMode('propose');
    const cellId = shared.cells[0].getId();

    const pending = updateCellOp(ctx, {
      cellId,
      source: 'agent version',
      expectedSourceHash: computeSourceHash('a')
    });
    await Promise.resolve();

    shared.deleteCell(0);
    proposals.handleCellDeleted('demo.ipynb', cellId);

    await expect(pending).resolves.toMatchObject({
      status: 'denied',
      code: 'PROPOSAL_DENIED'
    });
    expect(proposals.getPendingProposals()).toHaveLength(0);
  });

  it('cancels a staged proposal when the AbortSignal fires', async () => {
    const { shared, ctx, proposals } = setup();
    proposals.setMode('propose');
    const controller = new AbortController();

    const pending = updateCellOp(
      ctx,
      {
        cellId: shared.cells[0].getId(),
        source: 'agent version',
        expectedSourceHash: computeSourceHash('a')
      },
      controller.signal
    );
    await Promise.resolve();
    expect(proposals.getPendingProposals()).toHaveLength(1);

    controller.abort();
    await expect(pending).resolves.toMatchObject({
      status: 'denied',
      code: 'PROPOSAL_DENIED'
    });
    expect(proposals.getPendingProposals()).toHaveLength(0);
  });

  it('re-verifies the hash on accept and rejects a stale staged write', async () => {
    const { shared, ctx, proposals } = setup();
    proposals.setMode('propose');

    const pending = updateCellOp(ctx, {
      cellId: shared.cells[0].getId(),
      source: 'agent version',
      expectedSourceHash: computeSourceHash('a')
    });
    await Promise.resolve();
    const [proposal] = proposals.getPendingProposals();

    shared.cells[0].setSource('human edited meanwhile');
    await proposals.acceptProposal(proposal.id);

    await expect(pending).rejects.toBeInstanceOf(WebMCPError);
    await expect(pending).rejects.toMatchObject({ code: 'STALE_CELL' });
    expect(shared.cells[0].getSource()).toBe('human edited meanwhile');
  });

  it('rejects proposals for cells the human marked read-only', async () => {
    const { shared, panel, ctx, access } = setup();
    const cellId = shared.cells[0].getId();
    access.setCellAccess(panel as never, cellId, 'read');

    await expect(
      updateCellOp(ctx, {
        cellId,
        source: 'blocked',
        expectedSourceHash: computeSourceHash('a')
      })
    ).rejects.toMatchObject({ code: 'CELL_ACCESS_DENIED' });
  });
});
