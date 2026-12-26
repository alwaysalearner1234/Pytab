import { Signal } from '@lumino/signaling';

/**
 * Minimal live-memory doubles for Jest. They implement the ydoc/NotebookPanel
 * surface the semantic operations actually touch, so tests exercise real
 * access, hash, provenance, proposal, and review code paths without a browser.
 */

export interface IFakeCell {
  id: string;
  cell_type: 'code' | 'markdown' | 'raw';
  source: string;
  metadata: Record<string, unknown>;
  execution_count: number | null;
  outputs: unknown[];
  changed: Signal<unknown, unknown>;
  getId(): string;
  getSource(): string;
  setSource(value: string): void;
  getMetadata(key?: string): unknown;
  setMetadata(key: string, value: unknown): void;
  getOutputs(): unknown[];
}

let cellSeq = 0;

export function createFakeCell(
  source = '',
  cellType: 'code' | 'markdown' | 'raw' = 'code',
  id?: string
): IFakeCell {
  const cell: IFakeCell = {
    id: id ?? `cell-${++cellSeq}`,
    cell_type: cellType,
    source,
    metadata: {},
    execution_count: null,
    outputs: [],
    changed: new Signal<unknown, unknown>(null),
    getId: () => cell.id,
    getSource: () => cell.source,
    setSource: (value: string) => {
      cell.source = value;
      cell.changed.emit(undefined);
    },
    getMetadata: (key?: string) =>
      key === undefined ? cell.metadata : cell.metadata[key],
    setMetadata: (key: string, value: unknown) => {
      cell.metadata[key] = value;
      cell.changed.emit(undefined);
    },
    getOutputs: () => cell.outputs
  };
  return cell;
}

export interface IFakeNotebook {
  cells: IFakeCell[];
  metadata: Record<string, unknown>;
  changed: Signal<unknown, unknown>;
  metadataChanged: Signal<unknown, unknown>;
  getMetadata(key?: string): unknown;
  setMetadata(key: string, value: unknown): void;
  insertCell(index: number, cell: Record<string, unknown>): IFakeCell;
  deleteCell(index: number): void;
  getCell(index: number): IFakeCell | undefined;
}

export function createFakeNotebook(
  sources: string[] = [],
  cellType: 'code' | 'markdown' | 'raw' = 'code'
): IFakeNotebook {
  const notebook: IFakeNotebook = {
    cells: sources.map(source => createFakeCell(source, cellType)),
    metadata: {},
    changed: new Signal<unknown, unknown>(null),
    metadataChanged: new Signal<unknown, unknown>(null),
    getMetadata: (key?: string) =>
      key === undefined ? notebook.metadata : notebook.metadata[key],
    setMetadata: (key: string, value: unknown) => {
      notebook.metadata[key] = value;
      notebook.metadataChanged.emit(undefined);
    },
    insertCell: (index: number, cell: Record<string, unknown>) => {
      const created = createFakeCell(
        typeof cell.source === 'string' ? cell.source : '',
        (cell.cell_type as 'code' | 'markdown' | 'raw') ?? 'code'
      );
      created.metadata =
        (cell.metadata as Record<string, unknown> | undefined) ?? {};
      notebook.cells.splice(index, 0, created);
      notebook.changed.emit(undefined);
      return created;
    },
    deleteCell: (index: number) => {
      notebook.cells.splice(index, 1);
      notebook.changed.emit(undefined);
    },
    getCell: (index: number) => notebook.cells[index]
  };
  return notebook;
}

export interface IFakePanel {
  isDisposed: boolean;
  title: { label: string };
  context: {
    path: string;
    ready: Promise<void>;
    pathChanged: Signal<unknown, string>;
    save: () => Promise<void>;
  };
  model: { sharedModel: IFakeNotebook; dirty: boolean };
  sessionContext: { ready: Promise<void>; session: null };
  content: {
    widgets: unknown[];
    node: unknown;
    activeCell: unknown;
  };
  disposed: Signal<unknown, void>;
}

export function createFakePanel(
  path = 'notebook.ipynb',
  shared: IFakeNotebook = createFakeNotebook()
): IFakePanel {
  return {
    isDisposed: false,
    title: { label: path.split('/').pop() ?? path },
    context: {
      path,
      ready: Promise.resolve(),
      pathChanged: new Signal<unknown, string>(null),
      save: async () => undefined
    },
    model: { sharedModel: shared, dirty: false },
    sessionContext: { ready: Promise.resolve(), session: null },
    content: { widgets: [], node: null, activeCell: null },
    disposed: new Signal<unknown, void>(null)
  };
}

/**
 * Adapter double exposing only the methods semantic operations call.
 * `executeVisibleCells` records requested ids so run staging can be asserted.
 */
export function createFakeAdapter(panel: IFakePanel, executed: string[] = []) {
  const visibleCells = () =>
    panel.model.sharedModel.cells.map((cell, index) => ({
      sharedCell: cell,
      rawIndex: index,
      visibleIndex: index,
      cellId: cell.getId(),
      accessLevel: 'write' as const
    }));

  return {
    getOpenPanels: () => [panel],
    getActivePanel: () => panel,
    getFocusState: () => null,
    resolvePanel: () => panel,
    getVisibleCells: () => visibleCells(),
    resolveVisibleCell: (
      _panel: IFakePanel,
      target: { cellId?: string; cellIndex?: number }
    ) => {
      const cells = visibleCells();
      const found =
        target.cellId !== undefined
          ? cells.find(cell => cell.cellId === target.cellId)
          : target.cellIndex !== undefined
            ? cells[target.cellIndex]
            : undefined;
      if (!found) {
        throw new Error(
          `Cell "${target.cellId ?? target.cellIndex}" was not found.`
        );
      }
      return found;
    },
    resolveRawInsertIndex: (_panel: IFakePanel, index?: number) =>
      index === undefined
        ? panel.model.sharedModel.cells.length
        : Math.min(index, panel.model.sharedModel.cells.length),
    getSharedModel: () => panel.model.sharedModel,
    executeVisibleCells: async (_panel: IFakePanel, cellIds: string[]) => {
      executed.push(...cellIds);
      return cellIds.map(cellId => ({
        cellId,
        status: 'ok' as const,
        executionCount: 1,
        outputs: []
      }));
    }
  };
}
