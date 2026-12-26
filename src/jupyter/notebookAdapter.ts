import { JupyterFrontEnd } from '@jupyterlab/application';
import { Cell, CodeCell } from '@jupyterlab/cells';
import { IDocumentManager } from '@jupyterlab/docmanager';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { IOutput } from '@jupyterlab/nbformat';
import { Contents } from '@jupyterlab/services';
import { ISharedCell, ISharedCodeCell, ISharedNotebook } from '@jupyter/ydoc';
import {
  cellNotFoundError,
  invalidArgumentError,
  kernelUnavailableError,
  notebookNotFoundError,
  pathExistsError
} from '../errors';
import { LIMITS } from '../limits';
import { IAccessManager } from '../tokens';
import {
  CellType,
  ICellInfo,
  ISerializedOutput,
  ITextSelectionSnapshot
} from '../types';
import { computeSourceHash } from '../utils/hash';

export interface IWorkspaceEntry {
  name: string;
  path: string;
  type: string;
  lastModified: string;
  size: number | null;
}

export function serializeCellOutputs(
  outputs: IOutput[] | undefined
): ISerializedOutput[] {
  if (!outputs || outputs.length === 0) {
    return [];
  }
  return outputs.map(out => {
    let text = '';
    const mimeTypes: string[] = [];

    if (out.output_type === 'stream') {
      const raw = (out as { text?: string | string[] }).text;
      text = Array.isArray(raw) ? raw.join('') : String(raw ?? '');
      mimeTypes.push('text/plain');
    } else if (out.output_type === 'error') {
      const errOut = out as {
        ename?: string;
        evalue?: string;
        traceback?: string[];
      };
      text = `${errOut.ename ?? 'Error'}: ${errOut.evalue ?? ''}`;
      if (Array.isArray(errOut.traceback) && errOut.traceback.length > 0) {
        text += '\n' + errOut.traceback.join('\n');
      }
      mimeTypes.push('application/vnd.jupyter.error');
    } else {
      const data = (out as { data?: Record<string, unknown> }).data;
      if (data && typeof data === 'object') {
        mimeTypes.push(...Object.keys(data));
        if (typeof data['text/plain'] === 'string') {
          text = data['text/plain'];
        } else if (Array.isArray(data['text/plain'])) {
          text = (data['text/plain'] as string[]).join('');
        } else if (typeof data['text/markdown'] === 'string') {
          text = data['text/markdown'];
        } else if (typeof data['text/html'] === 'string') {
          text = `[HTML output: ${(data['text/html'] as string).length} chars]`;
        } else if (mimeTypes.length > 0) {
          text = `[MIME output: ${mimeTypes.join(', ')}]`;
        }
      }
    }

    let truncated = false;
    if (text.length > LIMITS.MAX_CELL_OUTPUT_CHARS) {
      text =
        text.slice(0, LIMITS.MAX_CELL_OUTPUT_CHARS) +
        '\n...[output truncated]';
      truncated = true;
    }

    return {
      outputType: out.output_type,
      text,
      mimeTypes,
      truncated
    };
  });
}

export function getSharedCellOutputs(cell: ISharedCell): IOutput[] {
  if (cell.cell_type !== 'code') {
    return [];
  }
  const codeCell = cell as ISharedCodeCell;
  return typeof codeCell.getOutputs === 'function' ? codeCell.getOutputs() : [];
}

export function getSharedCellExecutionCount(cell: ISharedCell): number | null {
  if (cell.cell_type !== 'code') {
    return null;
  }
  const codeCell = cell as ISharedCodeCell;
  return typeof codeCell.execution_count === 'number'
    ? codeCell.execution_count
    : null;
}

export function getAllOutputTextForCell(cell: ISharedCell): string {
  const serialized = serializeCellOutputs(getSharedCellOutputs(cell));
  return serialized.map(o => o.text).join('\n');
}

export class NotebookAdapter {
  private readonly _activeAgentExecutions = new Set<symbol>();

  constructor(
    private readonly _app: JupyterFrontEnd,
    private readonly _tracker: INotebookTracker,
    private readonly _docManager: IDocumentManager,
    private readonly _access: IAccessManager
  ) {}

  getOpenPanels(): NotebookPanel[] {
    const panels: NotebookPanel[] = [];
    this._tracker.forEach(panel => {
      if (!panel.isDisposed) {
        panels.push(panel);
      }
    });
    return panels;
  }

  getActivePanel(): NotebookPanel | null {
    return this._tracker.currentWidget && !this._tracker.currentWidget.isDisposed
      ? this._tracker.currentWidget
      : null;
  }

  resolvePanel(notebookPath?: string): NotebookPanel {
    if (notebookPath) {
      let found: NotebookPanel | null = null;
      this._tracker.forEach(panel => {
        if (!panel.isDisposed && panel.context.path === notebookPath) {
          found = panel;
        }
      });
      if (!found) {
        throw notebookNotFoundError(notebookPath);
      }
      this._access.assertNotebookReadable(found);
      return found;
    }

    const active = this.getActivePanel();
    if (!active) {
      throw notebookNotFoundError('(active)');
    }
    this._access.assertNotebookReadable(active);
    return active;
  }

  /**
   * Returns visible cells (access !== 'none') with contiguous visible indices.
   * Hidden ('none') cells are excluded so they remain indistinguishable from nonexistent cells.
   */
  getVisibleCells(panel: NotebookPanel): Array<{
    sharedCell: ISharedCell;
    rawIndex: number;
    visibleIndex: number;
    cellId: string;
    accessLevel: 'write' | 'read';
  }> {
    this._access.assertNotebookReadable(panel);
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return [];
    }
    const result: Array<{
      sharedCell: ISharedCell;
      rawIndex: number;
      visibleIndex: number;
      cellId: string;
      accessLevel: 'write' | 'read';
    }> = [];

    for (let rawIndex = 0; rawIndex < shared.cells.length; rawIndex++) {
      const sharedCell = shared.cells[rawIndex];
      const cellId = sharedCell.getId();
      const access = this._access.getCellAccess(panel, cellId);
      if (access === 'none') {
        continue;
      }
      result.push({
        sharedCell,
        rawIndex,
        visibleIndex: result.length,
        cellId,
        accessLevel: access
      });
    }
    return result;
  }

  resolveVisibleCell(
    panel: NotebookPanel,
    target: { cellId?: string; cellIndex?: number }
  ): {
    sharedCell: ISharedCell;
    rawIndex: number;
    visibleIndex: number;
    cellId: string;
    accessLevel: 'write' | 'read';
  } {
    const visible = this.getVisibleCells(panel);
    if (target.cellId !== undefined) {
      const found = visible.find(c => c.cellId === target.cellId);
      if (!found) {
        throw cellNotFoundError(target.cellId);
      }
      return found;
    }
    if (target.cellIndex !== undefined) {
      const found = visible[target.cellIndex];
      if (!found) {
        throw cellNotFoundError(String(target.cellIndex));
      }
      return found;
    }
    throw invalidArgumentError(
      'cellId/cellIndex',
      'Either cellId or cellIndex must be provided.'
    );
  }

  /**
   * Maps a visible insertion index [0..visibleCount] into the underlying YNotebook rawIndex.
   */
  resolveRawInsertIndex(panel: NotebookPanel, visibleInsertIndex?: number): number {
    const visible = this.getVisibleCells(panel);
    const shared = panel.model!.sharedModel;
    if (visibleInsertIndex === undefined) {
      return shared.cells.length;
    }
    if (visibleInsertIndex < 0 || visibleInsertIndex > visible.length) {
      throw invalidArgumentError(
        'index',
        `Insert index ${visibleInsertIndex} out of range [0, ${visible.length}].`
      );
    }
    if (visibleInsertIndex === visible.length) {
      return shared.cells.length;
    }
    return visible[visibleInsertIndex].rawIndex;
  }

  toCellInfo(
    sharedCell: ISharedCell,
    visibleIndex: number,
    accessLevel: 'write' | 'read',
    includeOutputs: boolean
  ): ICellInfo {
    const fullSource = sharedCell.getSource();
    const sourceHash = computeSourceHash(fullSource);
    let source = fullSource;
    let truncated = false;

    if (source.length > LIMITS.MAX_CELL_SOURCE_READ_CHARS) {
      source =
        source.slice(0, LIMITS.MAX_CELL_SOURCE_READ_CHARS) +
        '\n...[source truncated]';
      truncated = true;
    }

    return {
      cellId: sharedCell.getId(),
      cellIndex: visibleIndex,
      cellType: sharedCell.cell_type as CellType,
      source,
      sourceHash,
      executionCount: getSharedCellExecutionCount(sharedCell),
      outputs: includeOutputs
        ? serializeCellOutputs(getSharedCellOutputs(sharedCell))
        : [],
      accessLevel,
      truncated
    };
  }

  getFocusState(panel: NotebookPanel): {
    cellId: string;
    cellIndex: number;
    cellType: CellType;
    mode: 'command' | 'edit';
    textSelection: ITextSelectionSnapshot | null;
  } | null {
    const activeCell = panel.content.activeCell;
    if (!activeCell) {
      return null;
    }
    const cellId = activeCell.model.sharedModel.getId();
    const access = this._access.getCellAccess(panel, cellId);
    if (access === 'none') {
      return null;
    }
    const visible = this.getVisibleCells(panel);
    const entry = visible.find(c => c.cellId === cellId);
    if (!entry) {
      return null;
    }

    let textSelection: ITextSelectionSnapshot | null = null;
    const editor = activeCell.editor;
    if (editor) {
      const sel = editor.getSelection();
      const startOffset = editor.getOffsetAt(sel.start);
      const endOffset = editor.getOffsetAt(sel.end);
      const minOff = Math.min(startOffset, endOffset);
      const maxOff = Math.max(startOffset, endOffset);
      const src = activeCell.model.sharedModel.getSource();
      textSelection = {
        text: src.slice(minOff, maxOff),
        startOffset: minOff,
        endOffset: maxOff,
        startLine: sel.start.line,
        startColumn: sel.start.column,
        endLine: sel.end.line,
        endColumn: sel.end.column
      };
    }

    return {
      cellId,
      cellIndex: entry.visibleIndex,
      cellType: activeCell.model.type as CellType,
      mode: panel.content.mode,
      textSelection
    };
  }

  focusCell(
    panel: NotebookPanel,
    cellId: string,
    selection?: {
      startOffset?: number;
      endOffset?: number;
      editMode?: boolean;
    }
  ): void {
    const visible = this.getVisibleCells(panel);
    const target = visible.find(c => c.cellId === cellId);
    if (!target) {
      throw cellNotFoundError(cellId);
    }

    panel.content.activeCellIndex = target.rawIndex;
    const cellWidget = panel.content.widgets[target.rawIndex];
    if (cellWidget) {
      void panel.content.scrollToItem(target.rawIndex, 'center');
      if (selection?.editMode) {
        panel.content.mode = 'edit';
        cellWidget.editor?.focus();
      }
      if (
        cellWidget.editor &&
        selection?.startOffset !== undefined
      ) {
        const sourceLen = cellWidget.model.sharedModel.getSource().length;
        if (
          selection.startOffset < 0 ||
          selection.startOffset > sourceLen
        ) {
          throw invalidArgumentError(
            'startOffset',
            `Offset ${selection.startOffset} out of range [0, ${sourceLen}].`
          );
        }
        const endOffset = selection.endOffset ?? selection.startOffset;
        if (endOffset < selection.startOffset || endOffset > sourceLen) {
          throw invalidArgumentError(
            'endOffset',
            `Offset ${endOffset} out of range [${selection.startOffset}, ${sourceLen}].`
          );
        }
        const startPos = cellWidget.editor.getPositionAt(selection.startOffset);
        const endPos = cellWidget.editor.getPositionAt(endOffset);
        if (startPos && endPos) {
          cellWidget.editor.setSelection({ start: startPos, end: endPos });
        }
      }
    }
  }

  getCellWidgetById(panel: NotebookPanel, cellId: string): Cell | null {
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return null;
    }
    const idx = shared.cells.findIndex(c => c.getId() === cellId);
    if (idx === -1) {
      return null;
    }
    return panel.content.widgets[idx] ?? null;
  }

  async listWorkspace(path = ''): Promise<IWorkspaceEntry[]> {
    const contents = this._app.serviceManager.contents;
    let model: Contents.IModel;
    try {
      model = await contents.get(path, { content: true });
    } catch {
      throw notebookNotFoundError(path || '/');
    }

    const rawItems: Contents.IModel[] = Array.isArray(model.content)
      ? (model.content as Contents.IModel[])
      : [model];

    // Filter out any open notebooks marked 'none' by the human
    const hiddenPaths = new Set<string>();
    for (const panel of this.getOpenPanels()) {
      if (this._access.getNotebookAccess(panel) === 'none') {
        hiddenPaths.add(panel.context.path);
      }
    }

    return rawItems
      .filter(item => !hiddenPaths.has(item.path))
      .slice(0, LIMITS.MAX_WORKSPACE_ENTRIES)
      .map(item => ({
        name: item.name,
        path: item.path,
        type: item.type,
        lastModified: item.last_modified,
        size: typeof item.size === 'number' ? item.size : null
      }));
  }

  async openNotebook(path: string): Promise<NotebookPanel> {
    const existing = this.getOpenPanels().find(p => p.context.path === path);
    if (existing) {
      this._access.assertNotebookReadable(existing);
      this._app.shell.activateById(existing.id);
      return existing;
    }

    try {
      await this._app.serviceManager.contents.get(path, { content: false });
    } catch {
      throw notebookNotFoundError(path);
    }

    const widget = this._docManager.openOrReveal(path, 'Notebook');
    if (!widget || !(widget instanceof NotebookPanel)) {
      throw notebookNotFoundError(path);
    }
    await widget.context.ready;
    this._access.assertNotebookReadable(widget);
    return widget;
  }

  async createNotebook(path: string): Promise<NotebookPanel> {
    const contents = this._app.serviceManager.contents;
    let exists = false;
    try {
      await contents.get(path, { content: false });
      exists = true;
    } catch {
      exists = false;
    }
    if (exists) {
      throw pathExistsError(path);
    }

    const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
    const model = await contents.newUntitled({
      path: dir,
      type: 'notebook'
    });
    const finalModel =
      model.path !== path ? await contents.rename(model.path, path) : model;

    const widget = this._docManager.openOrReveal(finalModel.path, 'Notebook');
    if (!widget || !(widget instanceof NotebookPanel)) {
      throw notebookNotFoundError(finalModel.path);
    }
    await widget.context.ready;
    return widget;
  }

  async saveNotebook(panel: NotebookPanel): Promise<void> {
    this._access.assertNotebookWritable(panel);
    await panel.context.save();
  }

  async kernelAction(
    panel: NotebookPanel,
    action: 'interrupt' | 'restart'
  ): Promise<{ status: string; kernelName: string }> {
    this._access.assertNotebookWritable(panel);
    const session = panel.sessionContext.session;
    const kernel = session?.kernel;
    if (!kernel) {
      throw kernelUnavailableError(
        'No active kernel is attached to the notebook.'
      );
    }
    if (action === 'interrupt') {
      await kernel.interrupt();
    } else {
      await kernel.restart();
    }
    return {
      status: kernel.status,
      kernelName: kernel.name
    };
  }

  /**
   * Executes visible cells sequentially on the shared kernel.
   * Aborting the AbortSignal interrupts ONLY an execution currently owned by this call,
   * never human-initiated executions.
   */
  async executeVisibleCells(
    panel: NotebookPanel,
    cellIds: string[],
    signal?: AbortSignal
  ): Promise<
    Array<{
      cellId: string;
      status: 'ok' | 'error' | 'aborted' | 'skipped';
      executionCount: number | null;
      outputs: ISerializedOutput[];
    }>
  > {
    this._access.assertNotebookWritable(panel);
    await panel.sessionContext.ready;
    const kernel = panel.sessionContext.session?.kernel;
    if (!kernel) {
      throw kernelUnavailableError(
        'Kernel is unavailable. Start or select a kernel before running cells.'
      );
    }

    const results: Array<{
      cellId: string;
      status: 'ok' | 'error' | 'aborted' | 'skipped';
      executionCount: number | null;
      outputs: ISerializedOutput[];
    }> = [];

    for (const cellId of cellIds) {
      if (signal?.aborted) {
        results.push({
          cellId,
          status: 'aborted',
          executionCount: null,
          outputs: []
        });
        continue;
      }

      const cellInfo = this.resolveVisibleCell(panel, { cellId });
      this._access.assertCellWritable(panel, cellId);

      if (cellInfo.sharedCell.cell_type !== 'code') {
        results.push({
          cellId,
          status: 'skipped',
          executionCount: null,
          outputs: []
        });
        continue;
      }

      const cellWidget = this.getCellWidgetById(panel, cellId);
      if (!cellWidget || !(cellWidget instanceof CodeCell)) {
        throw cellNotFoundError(cellId);
      }

      const execToken = Symbol(`agent-exec-${cellId}`);
      this._activeAgentExecutions.add(execToken);

      const onAbort = (): void => {
        if (this._activeAgentExecutions.has(execToken)) {
          const currentKernel = panel.sessionContext.session?.kernel;
          if (currentKernel) {
            void currentKernel.interrupt();
          }
        }
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        const reply = await CodeCell.execute(cellWidget, panel.sessionContext, {
          deletedCells: []
        });
        const execCount = getSharedCellExecutionCount(cellInfo.sharedCell);
        const nowIso = new Date().toISOString();

        this._access.setExecutionAttribution(panel, cellId, {
          actor: 'agent',
          timestamp: nowIso,
          executionCount: execCount
        });
        this._access.recordAgentMutation(
          panel,
          cellId,
          'jupyter_run_cells',
          execCount
        );

        const replyStatus =
          reply &&
          'content' in reply &&
          reply.content &&
          'status' in reply.content
            ? reply.content.status
            : 'ok';

        results.push({
          cellId,
          status:
            signal?.aborted
              ? 'aborted'
              : replyStatus === 'error'
              ? 'error'
              : 'ok',
          executionCount: execCount,
          outputs: serializeCellOutputs(
            getSharedCellOutputs(cellInfo.sharedCell)
          )
        });
      } finally {
        this._activeAgentExecutions.delete(execToken);
        signal?.removeEventListener('abort', onAbort);
      }
    }

    return results;
  }

  exportMarkdown(panel: NotebookPanel, includeOutputs: boolean): string {
    const visible = this.getVisibleCells(panel);
    const chunks: string[] = [];

    for (const item of visible) {
      const src = item.sharedCell.getSource();
      if (item.sharedCell.cell_type === 'markdown') {
        chunks.push(src);
      } else if (item.sharedCell.cell_type === 'code') {
        chunks.push('```python\n' + src + '\n```');
        if (includeOutputs) {
          const outs = serializeCellOutputs(
            getSharedCellOutputs(item.sharedCell)
          );
          if (outs.length > 0) {
            chunks.push(
              '```text\n' + outs.map(o => o.text).join('\n') + '\n```'
            );
          }
        }
      } else {
        chunks.push('```\n' + src + '\n```');
      }
    }

    let markdown = chunks.join('\n\n');
    if (markdown.length > LIMITS.MAX_EXPORT_CHARS) {
      markdown =
        markdown.slice(0, LIMITS.MAX_EXPORT_CHARS) +
        '\n\n...[notebook export truncated]';
    }
    return markdown;
  }

  getSharedModel(panel: NotebookPanel): ISharedNotebook {
    if (!panel.model?.sharedModel) {
      throw notebookNotFoundError(panel.context.path);
    }
    return panel.model.sharedModel;
  }
}
