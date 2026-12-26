import { WebMCPError } from '../../src/errors';
import {
  AccessManager,
  POLICY_TEMPLATES
} from '../../src/services/accessManager';
import { readCellProvenance } from '../../src/jupyter/accessStore';
import { IApprovedPatch } from '../../src/types';
import { createFakeNotebook, createFakePanel } from '../helpers/mockNotebook';

function expectCode(fn: () => void, code: string): void {
  try {
    fn();
    throw new Error('Expected a WebMCPError to be thrown.');
  } catch (error) {
    expect(error).toBeInstanceOf(WebMCPError);
    expect((error as WebMCPError).code).toBe(code);
  }
}

describe('AccessManager', () => {
  it('defaults to write access and narrows to read-only cells', () => {
    const shared = createFakeNotebook(['print(1)']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();
    const cellId = shared.cells[0].getId();

    expect(manager.getNotebookAccess(panel as never)).toBe('write');
    expect(manager.getCellAccess(panel as never, cellId)).toBe('write');

    manager.setCellAccess(panel as never, cellId, 'read');
    expect(manager.getCellAccess(panel as never, cellId)).toBe('read');
    expectCode(
      () => manager.assertCellWritable(panel as never, cellId),
      'CELL_ACCESS_DENIED'
    );
  });

  it('makes hidden cells indistinguishable from missing cells', () => {
    const shared = createFakeNotebook(['a']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();
    const cellId = shared.cells[0].getId();

    manager.setCellAccess(panel as never, cellId, 'none');

    expect(manager.getCellAccess(panel as never, cellId)).toBe('none');
    expectCode(
      () => manager.assertCellReadable(panel as never, cellId),
      'CELL_NOT_FOUND'
    );
  });

  it('makes a hidden notebook indistinguishable from a missing one', () => {
    const shared = createFakeNotebook(['a']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();
    const cellId = shared.cells[0].getId();

    manager.setNotebookAccess(panel as never, 'none');

    expect(manager.getCellAccess(panel as never, cellId)).toBe('none');
    expectCode(
      () => manager.assertNotebookReadable(panel as never),
      'NOTEBOOK_NOT_FOUND'
    );
    expectCode(
      () => manager.assertCellReadable(panel as never, cellId),
      'NOTEBOOK_NOT_FOUND'
    );
  });

  it('treats notebook-level read as a ceiling for cell writes', () => {
    const shared = createFakeNotebook(['a']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();
    const cellId = shared.cells[0].getId();

    manager.setNotebookAccess(panel as never, 'read');
    expect(manager.getCellAccess(panel as never, cellId)).toBe('read');
    expectCode(
      () => manager.assertNotebookWritable(panel as never),
      'NOTEBOOK_ACCESS_DENIED'
    );
  });

  it('applies policy templates to notebook and every cell', () => {
    const shared = createFakeNotebook(['a', 'b']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();

    expect(manager.getPolicyTemplates().map(t => t.id)).toEqual(
      POLICY_TEMPLATES.map(t => t.id)
    );

    manager.applyPolicyTemplate(panel as never, 'read-only');
    expect(manager.getNotebookAccess(panel as never)).toBe('read');
    for (const cell of shared.cells) {
      expect(manager.getCellAccess(panel as never, cell.getId())).toBe('read');
    }

    manager.applyPolicyTemplate(panel as never, 'hidden');
    expect(manager.getNotebookAccess(panel as never)).toBe('none');

    manager.applyPolicyTemplate(panel as never, 'hidden-cells');
    expect(manager.getNotebookAccess(panel as never)).toBe('write');
    expect(manager.getCellAccess(panel as never, shared.cells[0].getId())).toBe(
      'none'
    );
  });

  it('reads access levels from the legacy metadata namespace', () => {
    const shared = createFakeNotebook(['a']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();

    shared.metadata['jupyterlite-webmcp'] = { accessLevel: 'read' };
    expect(manager.getNotebookAccess(panel as never)).toBe('read');

    shared.metadata['jupyterlite-webmcp'] = {};
    shared.cells[0].metadata['jupyterlite-webmcp'] = {
      accessLevel: 'none'
    };
    expect(manager.getCellAccess(panel as never, shared.cells[0].getId())).toBe(
      'none'
    );
  });

  it('coalesces repeated agent provenance and records execution counts', () => {
    const shared = createFakeNotebook(['a']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();
    const cellId = shared.cells[0].getId();

    manager.recordAgentMutation(panel as never, cellId, 'jupyter_update_cell');
    manager.recordAgentMutation(
      panel as never,
      cellId,
      'jupyter_update_cell',
      7
    );

    const provenance = manager.getCellProvenance(panel as never, cellId);
    expect(provenance).toHaveLength(1);
    expect(provenance[0]).toMatchObject({
      actor: 'agent',
      toolName: 'jupyter_update_cell',
      count: 2,
      executionCount: 7
    });
    expect(readCellProvenance(shared.cells[0] as never)).toHaveLength(1);
  });

  it('bounds the approved patch audit trail per cell', () => {
    const shared = createFakeNotebook(['a']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();
    const cellId = shared.cells[0].getId();

    const patch: IApprovedPatch = {
      proposalId: 'p',
      kind: 'update_cell',
      toolName: 'jupyter_update_cell',
      cellIds: [cellId],
      approvedAt: new Date().toISOString(),
      edited: false,
      appliedSourceHash: 'sha256:abc'
    };
    for (let i = 0; i < 30; i++) {
      manager.recordApprovedPatch(panel as never, cellId, {
        ...patch,
        proposalId: `p-${i}`
      });
    }

    const patches = manager.getCellApprovedPatches(panel as never, cellId);
    expect(patches).toHaveLength(25);
    expect(patches[patches.length - 1].proposalId).toBe('p-29');
  });

  it('stores execution attribution separately from provenance', () => {
    const shared = createFakeNotebook(['a']);
    const panel = createFakePanel('demo.ipynb', shared);
    const manager = new AccessManager();
    const cellId = shared.cells[0].getId();

    manager.setExecutionAttribution(panel as never, cellId, {
      actor: 'agent',
      timestamp: new Date().toISOString(),
      executionCount: 3
    });

    expect(
      manager.getExecutionAttribution(panel as never, cellId)
    ).toMatchObject({ actor: 'agent', executionCount: 3 });
  });
});
