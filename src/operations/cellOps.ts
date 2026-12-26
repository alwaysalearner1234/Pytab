import { NotebookPanel } from '@jupyterlab/notebook';
import { ISharedCell, ISharedNotebook, SharedCell } from '@jupyter/ydoc';
import { staleCellError } from '../errors';
import { NotebookAdapter } from '../jupyter/notebookAdapter';
import { LIMITS } from '../limits';
import { IAccessManager, IActivityLog, IProposalManager } from '../tokens';
import { CellType, IProposalPayload, ProposalResolution } from '../types';
import { computeLineDiff } from '../utils/diff';
import { computeSourceHash } from '../utils/hash';
import {
  assertObject,
  optionalBoolean,
  optionalEnum,
  optionalInteger,
  optionalString,
  requireString,
  validateStringArray
} from '../utils/validation';

export interface ICellOpsContext {
  adapter: NotebookAdapter;
  access: IAccessManager;
  activity: IActivityLog;
  proposals: IProposalManager;
}

const CELL_TYPES: readonly CellType[] = ['code', 'markdown', 'raw'];

function assertLiveSourceHash(cell: ISharedCell, expectedHash: string): void {
  const actualHash = computeSourceHash(cell.getSource());
  if (actualHash !== expectedHash) {
    throw staleCellError(cell.getId(), expectedHash, actualHash);
  }
}

function recordMutation(
  ctx: ICellOpsContext,
  panel: NotebookPanel,
  cellId: string,
  toolName: string,
  beforeSource: string,
  afterSource: string,
  executionCount?: number | null
): { addedLines: number; removedLines: number } {
  ctx.access.recordAgentMutation(panel, cellId, toolName, executionCount);
  const diff = computeLineDiff(beforeSource, afterSource);
  ctx.activity.recordCellDiff({
    notebookPath: panel.context.path,
    cellId,
    beforeSource,
    afterSource,
    addedLines: diff.addedCount,
    removedLines: diff.removedCount,
    timestamp: new Date().toISOString()
  });
  return { addedLines: diff.addedCount, removedLines: diff.removedCount };
}

/**
 * Records the approved patch once a staged proposal resolves. Direct-mode
 * executions carry no proposal id and are tracked by provenance alone.
 */
function recordApprovedPatch(
  ctx: ICellOpsContext,
  payload: IProposalPayload,
  resolution: ProposalResolution
): void {
  if (resolution.status !== 'accepted' || !resolution.proposalId) {
    return;
  }
  if (payload.kind === 'run_cells' || payload.kind === 'delete_cell') {
    return;
  }
  const result = resolution.result as {
    cellId?: string;
    sourceHash?: string;
    executionCount?: number | null;
  } | null;
  const cellId = result?.cellId;
  if (!cellId) {
    return;
  }
  let panel: NotebookPanel;
  try {
    panel = ctx.adapter.resolvePanel(payload.notebookPath);
  } catch {
    return;
  }
  const finalSource = resolution.editedSource ?? payload.proposedSource ?? '';
  ctx.access.recordApprovedPatch(panel, cellId, {
    proposalId: resolution.proposalId,
    kind: payload.kind,
    toolName: payload.toolName,
    cellIds:
      payload.targetCellIds.length > 0 ? payload.targetCellIds : [cellId],
    approvedAt: new Date().toISOString(),
    edited:
      payload.proposedSource !== undefined &&
      finalSource !== payload.proposedSource,
    previousSourceHash: payload.expectedSourceHash,
    appliedSourceHash: result?.sourceHash ?? computeSourceHash(finalSource),
    executionCount: result?.executionCount ?? null
  });
}

export function getCellsOp(adapter: NotebookAdapter, rawInput: unknown) {
  const input = assertObject(rawInput ?? {});
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const startIndex = optionalInteger(input, 'startIndex', { min: 0 }) ?? 0;
  const limit =
    optionalInteger(input, 'limit', {
      min: 1,
      max: LIMITS.MAX_CELLS_RETURNED
    }) ?? LIMITS.MAX_CELLS_RETURNED;
  const includeOutputs = optionalBoolean(input, 'includeOutputs') ?? true;

  const panel = adapter.resolvePanel(notebookPath);
  const visible = adapter.getVisibleCells(panel);

  if (visible.length > 0 && startIndex > visible.length) {
    return {
      notebookPath: panel.context.path,
      totalCells: visible.length,
      startIndex,
      cells: []
    };
  }

  const slice = visible.slice(startIndex, startIndex + limit);
  const cells = slice.map(entry =>
    adapter.toCellInfo(
      entry.sharedCell,
      entry.visibleIndex,
      entry.accessLevel,
      includeOutputs
    )
  );

  return {
    notebookPath: panel.context.path,
    totalCells: visible.length,
    startIndex,
    cells
  };
}

export function getCellAccessOp(
  adapter: NotebookAdapter,
  access: IAccessManager,
  rawInput: unknown
) {
  const input = assertObject(rawInput);
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const cellId = optionalString(input, 'cellId');
  const cellIndex = optionalInteger(input, 'cellIndex', { min: 0 });

  const panel = adapter.resolvePanel(notebookPath);
  const target = adapter.resolveVisibleCell(panel, { cellId, cellIndex });
  const provenance = access.getCellProvenance(panel, target.cellId);
  const executionAttribution = access.getExecutionAttribution(
    panel,
    target.cellId
  );

  return {
    notebookPath: panel.context.path,
    cellId: target.cellId,
    cellIndex: target.visibleIndex,
    notebookAccessLevel: access.getNotebookAccess(panel),
    cellAccessLevel: target.accessLevel,
    provenance,
    approvedPatches: access.getCellApprovedPatches(panel, target.cellId),
    executionAttribution
  };
}

export function focusCellOp(adapter: NotebookAdapter, rawInput: unknown) {
  const input = assertObject(rawInput);
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const cellId = optionalString(input, 'cellId');
  const cellIndex = optionalInteger(input, 'cellIndex', { min: 0 });
  const startOffset = optionalInteger(input, 'startOffset', { min: 0 });
  const endOffset = optionalInteger(input, 'endOffset', { min: 0 });
  const editMode = optionalBoolean(input, 'editMode') ?? false;

  const panel = adapter.resolvePanel(notebookPath);
  const target = adapter.resolveVisibleCell(panel, { cellId, cellIndex });
  adapter.focusCell(panel, target.cellId, {
    startOffset,
    endOffset,
    editMode
  });

  return {
    notebookPath: panel.context.path,
    cellId: target.cellId,
    cellIndex: target.visibleIndex,
    focused: true
  };
}

function insertCellAt(
  shared: ISharedNotebook,
  rawIndex: number,
  cellType: CellType,
  source: string
): ISharedCell {
  const cell: SharedCell.Cell = {
    cell_type: cellType,
    source,
    metadata: {}
  };
  if (cellType === 'code') {
    (cell as Partial<SharedCell.Cell>).outputs = [];
    (cell as Partial<SharedCell.Cell>).execution_count = null;
  }
  shared.insertCell(rawIndex, cell);
  const inserted = shared.cells[rawIndex];
  if (!inserted) {
    throw new Error(`Failed to insert cell at index ${rawIndex}.`);
  }
  return inserted;
}

export async function insertCellOp(
  ctx: ICellOpsContext,
  rawInput: unknown,
  signal?: AbortSignal
): Promise<ProposalResolution> {
  const input = assertObject(rawInput);
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const cellType = optionalEnum(input, 'cellType', CELL_TYPES) ?? 'code';
  const source =
    optionalString(input, 'source', {
      allowEmpty: true,
      maxLength: LIMITS.MAX_CELL_SOURCE_WRITE_CHARS
    }) ?? '';
  const visibleIndex = optionalInteger(input, 'index', { min: 0 });
  const afterCellId = optionalString(input, 'afterCellId');

  const panel = ctx.adapter.resolvePanel(notebookPath);
  ctx.access.assertNotebookWritable(panel);
  const visible = ctx.adapter.getVisibleCells(panel);

  let anchorCellId: string | null = null;
  let resolvedVisibleIndex: number;

  if (afterCellId) {
    const anchor = ctx.adapter.resolveVisibleCell(panel, {
      cellId: afterCellId
    });
    anchorCellId = anchor.cellId;
    resolvedVisibleIndex = anchor.visibleIndex + 1;
  } else if (visibleIndex !== undefined) {
    ctx.adapter.resolveRawInsertIndex(panel, visibleIndex);
    resolvedVisibleIndex = visibleIndex;
    anchorCellId =
      visibleIndex < visible.length
        ? visible[visibleIndex].cellId
        : visible.length > 0
          ? visible[visible.length - 1].cellId
          : null;
  } else {
    ctx.adapter.resolveRawInsertIndex(panel, undefined);
    resolvedVisibleIndex = visible.length;
    anchorCellId =
      visible.length > 0 ? visible[visible.length - 1].cellId : null;
  }

  const payload: IProposalPayload = {
    kind: 'insert_cell',
    notebookPath: panel.context.path,
    targetCellIds: [],
    anchorCellId,
    insertPlacement: afterCellId ? 'after' : 'index',
    insertIndex: resolvedVisibleIndex,
    cellType,
    proposedSource: source,
    toolName: 'jupyter_insert_cell',
    summary: `Insert a ${cellType} cell at index ${resolvedVisibleIndex}`
  };

  const resolution = await ctx.proposals.stageOrExecute(
    payload,
    async editedSource => {
      const livePanel = ctx.adapter.resolvePanel(payload.notebookPath);
      ctx.access.assertNotebookWritable(livePanel);
      const shared = ctx.adapter.getSharedModel(livePanel);
      const finalSource = editedSource ?? source;

      let liveRawIndex: number;
      if (afterCellId) {
        const anchorIdx = shared.cells.findIndex(
          c => c.getId() === afterCellId
        );
        liveRawIndex =
          anchorIdx === -1
            ? Math.min(resolvedVisibleIndex, shared.cells.length)
            : anchorIdx + 1;
      } else {
        liveRawIndex = ctx.adapter.resolveRawInsertIndex(
          livePanel,
          resolvedVisibleIndex
        );
      }

      const inserted = insertCellAt(
        shared,
        liveRawIndex,
        cellType,
        finalSource
      );
      const cellId = inserted.getId();
      ctx.access.recordAgentMutation(livePanel, cellId, 'jupyter_insert_cell');

      const liveVisible = ctx.adapter.getVisibleCells(livePanel);
      const entry = liveVisible.find(c => c.cellId === cellId);
      return {
        notebookPath: livePanel.context.path,
        cellId,
        cellIndex: entry?.visibleIndex ?? resolvedVisibleIndex,
        cellType,
        sourceHash: computeSourceHash(finalSource),
        inserted: true
      };
    },
    signal
  );
  recordApprovedPatch(ctx, payload, resolution);
  return resolution;
}

export async function updateCellOp(
  ctx: ICellOpsContext,
  rawInput: unknown,
  signal?: AbortSignal
): Promise<ProposalResolution> {
  const input = assertObject(rawInput);
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const cellId = optionalString(input, 'cellId');
  const cellIndex = optionalInteger(input, 'cellIndex', { min: 0 });
  const source = requireString(input, 'source', {
    allowEmpty: true,
    maxLength: LIMITS.MAX_CELL_SOURCE_WRITE_CHARS
  });
  const expectedSourceHash = requireString(input, 'expectedSourceHash', {
    maxLength: 200
  });

  const panel = ctx.adapter.resolvePanel(notebookPath);
  const target = ctx.adapter.resolveVisibleCell(panel, { cellId, cellIndex });
  ctx.access.assertCellWritable(panel, target.cellId);

  const previousSource = target.sharedCell.getSource();
  assertLiveSourceHash(target.sharedCell, expectedSourceHash);

  const payload: IProposalPayload = {
    kind: 'update_cell',
    notebookPath: panel.context.path,
    targetCellIds: [target.cellId],
    anchorCellId: target.cellId,
    previousSource,
    proposedSource: source,
    expectedSourceHash,
    toolName: 'jupyter_update_cell',
    summary: `Update cell ${target.visibleIndex} (${source.length} chars)`
  };

  const resolution = await ctx.proposals.stageOrExecute(
    payload,
    async editedSource => {
      const finalSource = editedSource ?? source;
      const livePanel = ctx.adapter.resolvePanel(payload.notebookPath);
      const live = ctx.adapter.resolveVisibleCell(livePanel, {
        cellId: target.cellId
      });
      ctx.access.assertCellWritable(livePanel, target.cellId);
      assertLiveSourceHash(live.sharedCell, expectedSourceHash);

      const before = live.sharedCell.getSource();
      live.sharedCell.setSource(finalSource);
      const diff = recordMutation(
        ctx,
        livePanel,
        target.cellId,
        'jupyter_update_cell',
        before,
        finalSource
      );
      return {
        notebookPath: livePanel.context.path,
        cellId: target.cellId,
        cellIndex: live.visibleIndex,
        cellType: live.sharedCell.cell_type as CellType,
        sourceHash: computeSourceHash(finalSource),
        executionCount: null,
        diff,
        updated: true
      };
    },
    signal
  );
  recordApprovedPatch(ctx, payload, resolution);
  return resolution;
}

export async function deleteCellOp(
  ctx: ICellOpsContext,
  rawInput: unknown,
  signal?: AbortSignal
): Promise<ProposalResolution> {
  const input = assertObject(rawInput);
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const cellId = optionalString(input, 'cellId');
  const cellIndex = optionalInteger(input, 'cellIndex', { min: 0 });
  const expectedSourceHash = requireString(input, 'expectedSourceHash', {
    maxLength: 200
  });

  const panel = ctx.adapter.resolvePanel(notebookPath);
  const target = ctx.adapter.resolveVisibleCell(panel, { cellId, cellIndex });
  ctx.access.assertCellWritable(panel, target.cellId);

  const previousSource = target.sharedCell.getSource();
  assertLiveSourceHash(target.sharedCell, expectedSourceHash);

  const payload: IProposalPayload = {
    kind: 'delete_cell',
    notebookPath: panel.context.path,
    targetCellIds: [target.cellId],
    anchorCellId: target.cellId,
    previousSource,
    expectedSourceHash,
    toolName: 'jupyter_delete_cell',
    summary: `Delete cell ${target.visibleIndex}`
  };

  const resolution = await ctx.proposals.stageOrExecute(
    payload,
    async () => {
      const livePanel = ctx.adapter.resolvePanel(payload.notebookPath);
      const live = ctx.adapter.resolveVisibleCell(livePanel, {
        cellId: target.cellId
      });
      ctx.access.assertCellWritable(livePanel, target.cellId);
      assertLiveSourceHash(live.sharedCell, expectedSourceHash);

      const shared = ctx.adapter.getSharedModel(livePanel);
      const rawIndex = shared.cells.findIndex(c => c.getId() === target.cellId);
      if (rawIndex === -1) {
        throw staleCellError(
          target.cellId,
          expectedSourceHash,
          '(cell removed)'
        );
      }
      shared.deleteCell(rawIndex);
      ctx.activity.clearPresenceForCell(livePanel.context.path, target.cellId);

      return {
        notebookPath: livePanel.context.path,
        cellId: target.cellId,
        cellIndex: live.visibleIndex,
        deleted: true
      };
    },
    signal
  );
  recordApprovedPatch(ctx, payload, resolution);
  return resolution;
}

export async function runCellsOp(
  ctx: ICellOpsContext,
  rawInput: unknown,
  signal?: AbortSignal
): Promise<ProposalResolution> {
  const input = assertObject(rawInput);
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const cellIds = validateStringArray(input, 'cellIds', {
    minItems: 1,
    maxItems: LIMITS.MAX_CELLS_RETURNED
  });

  const panel = ctx.adapter.resolvePanel(notebookPath);
  ctx.access.assertNotebookWritable(panel);
  const resolved = cellIds.map(cellId => {
    const target = ctx.adapter.resolveVisibleCell(panel, { cellId });
    ctx.access.assertCellWritable(panel, cellId);
    return target;
  });

  const payload: IProposalPayload = {
    kind: 'run_cells',
    notebookPath: panel.context.path,
    targetCellIds: resolved.map(r => r.cellId),
    anchorCellId: resolved[0]?.cellId ?? null,
    toolName: 'jupyter_run_cells',
    summary: `Run ${resolved.length} cell(s)`
  };

  const resolution = await ctx.proposals.stageOrExecute(
    payload,
    async () => {
      const livePanel = ctx.adapter.resolvePanel(payload.notebookPath);
      ctx.access.assertNotebookWritable(livePanel);
      for (const cellId of payload.targetCellIds) {
        ctx.access.assertCellWritable(livePanel, cellId);
      }
      const results = await ctx.adapter.executeVisibleCells(
        livePanel,
        payload.targetCellIds,
        signal
      );
      return {
        notebookPath: livePanel.context.path,
        cellIds: payload.targetCellIds,
        results,
        aborted: signal?.aborted ?? false
      };
    },
    signal
  );
  recordApprovedPatch(ctx, payload, resolution);
  return resolution;
}
