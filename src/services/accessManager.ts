import { NotebookPanel } from '@jupyterlab/notebook';
import { ISharedCell } from '@jupyter/ydoc';
import { Signal } from '@lumino/signaling';
import {
  cellAccessDeniedError,
  cellNotFoundError,
  notebookAccessDeniedError,
  notebookNotFoundError
} from '../errors';
import {
  appendCellApprovedPatch,
  appendCellProvenance,
  readCellAccessLevel,
  readCellApprovedPatches,
  readCellExecutionAttribution,
  readCellProvenance,
  readNotebookAccessLevel,
  writeCellAccessLevel,
  writeCellExecutionAttribution,
  writeNotebookAccessLevel
} from '../jupyter/accessStore';
import { IAccessManager } from '../tokens';
import {
  AccessLevel,
  IAccessPolicyTemplate,
  IApprovedPatch,
  IExecutionAttribution,
  IProvenanceEntry
} from '../types';

export const POLICY_TEMPLATES: IAccessPolicyTemplate[] = [
  {
    id: 'full-access',
    label: 'Full access',
    description: 'Agents may read and edit every cell and notebook action.',
    notebookLevel: 'write',
    cellLevel: 'write'
  },
  {
    id: 'read-only',
    label: 'Read-only notebook',
    description: 'Agents may read and run nothing; every mutation is denied.',
    notebookLevel: 'read',
    cellLevel: 'read'
  },
  {
    id: 'hidden',
    label: 'Hidden notebook',
    description: 'The notebook looks nonexistent to every agent tool.',
    notebookLevel: 'none',
    cellLevel: 'none'
  },
  {
    id: 'read-cells',
    label: 'Read-only cells',
    description: 'Notebook actions stay available, but cells cannot be edited.',
    notebookLevel: 'write',
    cellLevel: 'read'
  },
  {
    id: 'hidden-cells',
    label: 'Hidden cells',
    description:
      'Notebook metadata stays visible while cell contents are hidden.',
    notebookLevel: 'write',
    cellLevel: 'none'
  }
];

export class AccessManager implements IAccessManager {
  readonly changed: Signal<IAccessManager, void> = new Signal<
    IAccessManager,
    void
  >(this);
  private readonly _observedPanels = new WeakSet<NotebookPanel>();
  private readonly _observedCells = new WeakSet<ISharedCell>();
  private _agentScopeDepth = 0;

  getNotebookAccess(panel: NotebookPanel): AccessLevel {
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return 'none';
    }
    return readNotebookAccessLevel(shared);
  }

  setNotebookAccess(panel: NotebookPanel, level: AccessLevel): void {
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return;
    }
    this.runWithAgentScope(() => {
      writeNotebookAccessLevel(shared, level);
    });
    this.changed.emit(undefined);
  }

  getCellAccess(panel: NotebookPanel, cellId: string): AccessLevel {
    const nbAccess = this.getNotebookAccess(panel);
    if (nbAccess === 'none') {
      return 'none';
    }
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return 'none';
    }
    const cellAccess = readCellAccessLevel(cell);
    if (nbAccess === 'read' && cellAccess === 'write') {
      return 'read';
    }
    return cellAccess;
  }

  setCellAccess(
    panel: NotebookPanel,
    cellId: string,
    level: AccessLevel
  ): void {
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return;
    }
    this.runWithAgentScope(() => {
      writeCellAccessLevel(cell, level);
    });
    this.changed.emit(undefined);
  }

  getPolicyTemplates(): IAccessPolicyTemplate[] {
    return POLICY_TEMPLATES.map(template => ({ ...template }));
  }

  applyPolicyTemplate(panel: NotebookPanel, templateId: string): void {
    const template = POLICY_TEMPLATES.find(t => t.id === templateId);
    if (!template) {
      return;
    }
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return;
    }
    this.runWithAgentScope(() => {
      writeNotebookAccessLevel(shared, template.notebookLevel);
      for (const cell of shared.cells) {
        writeCellAccessLevel(cell, template.cellLevel);
      }
    });
    this.changed.emit(undefined);
  }

  assertNotebookReadable(panel: NotebookPanel): void {
    if (this.getNotebookAccess(panel) === 'none') {
      throw notebookNotFoundError(panel.context.path);
    }
  }

  assertNotebookWritable(panel: NotebookPanel): void {
    const level = this.getNotebookAccess(panel);
    if (level === 'none') {
      throw notebookNotFoundError(panel.context.path);
    }
    if (level === 'read') {
      throw notebookAccessDeniedError(panel.context.path);
    }
  }

  assertCellReadable(panel: NotebookPanel, cellId: string): void {
    this.assertNotebookReadable(panel);
    const level = this.getCellAccess(panel, cellId);
    if (level === 'none') {
      throw cellNotFoundError(cellId);
    }
  }

  assertCellWritable(panel: NotebookPanel, cellId: string): void {
    this.assertNotebookWritable(panel);
    const level = this.getCellAccess(panel, cellId);
    if (level === 'none') {
      throw cellNotFoundError(cellId);
    }
    if (level === 'read') {
      throw cellAccessDeniedError(cellId);
    }
  }

  getCellProvenance(panel: NotebookPanel, cellId: string): IProvenanceEntry[] {
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return [];
    }
    return readCellProvenance(cell);
  }

  recordAgentMutation(
    panel: NotebookPanel,
    cellId: string,
    toolName: string,
    executionCount?: number | null
  ): void {
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return;
    }
    this.runWithAgentScope(() => {
      appendCellProvenance(cell, {
        actor: 'agent',
        timestamp: new Date().toISOString(),
        toolName,
        executionCount
      });
    });
    this.changed.emit(undefined);
  }

  getCellApprovedPatches(
    panel: NotebookPanel,
    cellId: string
  ): IApprovedPatch[] {
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return [];
    }
    return readCellApprovedPatches(cell);
  }

  recordApprovedPatch(
    panel: NotebookPanel,
    cellId: string,
    patch: IApprovedPatch
  ): void {
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return;
    }
    this.runWithAgentScope(() => {
      appendCellApprovedPatch(cell, patch);
    });
    this.changed.emit(undefined);
  }

  runWithAgentScope<T>(fn: () => T): T {
    this._agentScopeDepth++;
    try {
      return fn();
    } finally {
      this._agentScopeDepth--;
    }
  }

  setExecutionAttribution(
    panel: NotebookPanel,
    cellId: string,
    attribution: IExecutionAttribution
  ): void {
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return;
    }
    this.runWithAgentScope(() => {
      writeCellExecutionAttribution(cell, attribution);
    });
    this.changed.emit(undefined);
  }

  getExecutionAttribution(
    panel: NotebookPanel,
    cellId: string
  ): IExecutionAttribution | null {
    const cell = panel.model?.sharedModel.cells.find(c => c.getId() === cellId);
    if (!cell) {
      return null;
    }
    return readCellExecutionAttribution(cell);
  }

  observePanel(panel: NotebookPanel): void {
    if (this._observedPanels.has(panel)) {
      return;
    }
    this._observedPanels.add(panel);

    const attachCells = (): void => {
      const shared = panel.model?.sharedModel;
      if (!shared) {
        return;
      }
      for (const cell of shared.cells) {
        this._observeCell(cell);
      }
    };

    void panel.context.ready.then(() => {
      attachCells();
      panel.model?.sharedModel.changed.connect(() => {
        attachCells();
      });
      panel.model?.sharedModel.metadataChanged.connect(() => {
        this.changed.emit(undefined);
      });
    });
  }

  private _observeCell(cell: ISharedCell): void {
    if (this._observedCells.has(cell)) {
      return;
    }
    this._observedCells.add(cell);

    cell.changed.connect((_sender, change) => {
      if (this._agentScopeDepth > 0) {
        return;
      }
      if (change.sourceChange !== undefined) {
        this.runWithAgentScope(() => {
          appendCellProvenance(cell, {
            actor: 'human',
            timestamp: new Date().toISOString()
          });
        });
        this.changed.emit(undefined);
      }
    });
  }
}
