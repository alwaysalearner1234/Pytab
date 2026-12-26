import { NotebookAdapter } from '../jupyter/notebookAdapter';
import {
  deleteCellOp,
  focusCellOp,
  getCellAccessOp,
  getCellsOp,
  insertCellOp,
  ICellOpsContext,
  runCellsOp,
  updateCellOp
} from '../operations/cellOps';
import {
  createNotebookOp,
  exportNotebookOp,
  getContextOp,
  kernelActionOp,
  listWorkspaceOp,
  openNotebookOp,
  saveNotebookOp
} from '../operations/contextOps';
import { getOutputSelectionOp } from '../operations/outputOps';
import {
  createCommentOp,
  focusCommentOp,
  getCommentOp,
  listCommentsOp,
  reopenCommentOp,
  replyCommentOp,
  resolveCommentOp
} from '../operations/reviewOps';
import {
  IAccessManager,
  IActivityLog,
  IOutputSelectionManager,
  IProposalManager,
  IReviewManager
} from '../tokens';
import { isProposalDeniedResult, ToolCategory } from '../types';
import {
  errorCodeOf,
  errorResult,
  isTruncatedResult,
  okResult,
  resolutionResult
} from './results';
import {
  IWebMCPToolAnnotations,
  IWebMCPToolDefinition,
  IWebMCPToolResult
} from './types';

export interface IToolDependencies {
  adapter: NotebookAdapter;
  access: IAccessManager;
  activity: IActivityLog;
  proposals: IProposalManager;
  review: IReviewManager;
  outputSelection: IOutputSelectionManager;
}

interface IToolSpec {
  name: string;
  description: string;
  category: ToolCategory;
  annotations: IWebMCPToolAnnotations;
  inputSchema: Record<string, unknown>;
  summarize: (args: Record<string, unknown>) => string;
  run: (
    args: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<unknown> | unknown;
}

function schema(
  properties: Record<string, unknown>,
  required: string[] = []
): Record<string, unknown> {
  return {
    type: 'object',
    properties,
    required,
    additionalProperties: false
  };
}

const NOTEBOOK_PATH = {
  type: 'string',
  description: 'Notebook path. Defaults to the active notebook.'
};
const CELL_ID = {
  type: 'string',
  description: 'Stable cell id from a prior jupyter_get_cells read.'
};
const CELL_INDEX = {
  type: 'integer',
  minimum: 0,
  description: 'Visible cell index (hidden cells are not counted).'
};
const SOURCE_HASH = {
  type: 'string',
  description: 'sourceHash returned by a prior read of the target cell.'
};
const COMMENT_ID = { type: 'string', description: 'Comment id.' };

function isToolEnvelope(value: unknown): value is IWebMCPToolResult {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<IWebMCPToolResult>;
  return (
    Array.isArray(candidate.content) &&
    typeof candidate.isError === 'boolean' &&
    'structuredContent' in candidate
  );
}

function resultCellIds(structured: unknown): string[] | undefined {
  if (typeof structured !== 'object' || structured === null) {
    return undefined;
  }
  const record = structured as Record<string, unknown>;
  if (Array.isArray(record.cellIds)) {
    const ids = record.cellIds.filter(
      (id): id is string => typeof id === 'string'
    );
    return ids.length > 0 ? ids : undefined;
  }
  if (typeof record.cellId === 'string') {
    return [record.cellId];
  }
  return undefined;
}

function presenceTargets(args: Record<string, unknown>): {
  notebookPath?: string;
  cellIds?: string[];
} {
  const notebookPath =
    typeof args.notebookPath === 'string' ? args.notebookPath : undefined;
  const cellIds: string[] = [];
  if (Array.isArray(args.cellIds)) {
    for (const id of args.cellIds) {
      if (typeof id === 'string') {
        cellIds.push(id);
      }
    }
  }
  if (typeof args.cellId === 'string') {
    cellIds.push(args.cellId);
  }
  return {
    notebookPath,
    cellIds: cellIds.length > 0 ? cellIds : undefined
  };
}

function makeTool(
  spec: IToolSpec,
  activity: IActivityLog
): IWebMCPToolDefinition {
  return {
    name: spec.name,
    description: spec.description,
    inputSchema: spec.inputSchema,
    annotations: spec.annotations,
    async execute(rawArgs, context) {
      const args = rawArgs ?? {};
      const presence = presenceTargets(args);
      const invocationId = activity.startInvocation({
        toolName: spec.name,
        category: spec.category,
        notebookPath: presence.notebookPath,
        cellIds: presence.cellIds,
        summary: spec.summarize(args)
      });

      try {
        const raw = await spec.run(args, context.signal);
        const envelope = isToolEnvelope(raw) ? raw : okResult(raw);
        const structured = isTruncatedResult(envelope.structuredContent)
          ? null
          : envelope.structuredContent;

        if (isProposalDeniedResult(structured)) {
          activity.finishInvocation(invocationId, {
            status: 'denied',
            errorCode: 'PROPOSAL_DENIED',
            summary: structured.reason,
            notebookPath: presence.notebookPath,
            cellIds: presence.cellIds
          });
          return envelope;
        }

        activity.finishInvocation(invocationId, {
          status: 'success',
          notebookPath: presence.notebookPath,
          cellIds: resultCellIds(structured) ?? presence.cellIds
        });
        return envelope;
      } catch (error) {
        activity.finishInvocation(invocationId, {
          status: 'error',
          errorCode: errorCodeOf(error),
          summary: error instanceof Error ? error.message : undefined,
          notebookPath: presence.notebookPath,
          cellIds: presence.cellIds
        });
        return errorResult(error);
      }
    }
  };
}

export function createToolDefinitions(
  deps: IToolDependencies
): IWebMCPToolDefinition[] {
  const { adapter, access, activity, proposals, review, outputSelection } =
    deps;
  const cellOps: ICellOpsContext = { adapter, access, activity, proposals };

  const specs: IToolSpec[] = [
    {
      name: 'jupyter_get_context',
      description:
        'Read the live workspace context: open notebooks, the active notebook and kernel status, and the focused cell with any text selection.',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      inputSchema: schema({}),
      summarize: () => 'Read workspace context',
      run: args => getContextOp(adapter, access, args)
    },
    {
      name: 'jupyter_list_workspace',
      description:
        'List notebook and file entries in the browser-local workspace (IndexedDB in JupyterLite).',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: false },
      inputSchema: schema({
        path: { type: 'string', description: 'Directory path; empty is root.' }
      }),
      summarize: args =>
        `List workspace at "${typeof args.path === 'string' ? args.path : '/'}"`,
      run: args => listWorkspaceOp(adapter, args)
    },
    {
      name: 'jupyter_get_cells',
      description:
        'Read visible cells with stable ids, live source, sourceHash, execution counts, and serialized outputs. Use the returned sourceHash before mutating.',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      inputSchema: schema({
        notebookPath: NOTEBOOK_PATH,
        startIndex: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 50 },
        includeOutputs: { type: 'boolean' }
      }),
      summarize: args =>
        `Read cells${typeof args.limit === 'number' ? ` (limit ${args.limit})` : ''}`,
      run: args => getCellsOp(adapter, args)
    },
    {
      name: 'jupyter_get_cell_access',
      description:
        'Read the effective access level, edit provenance, approved patches, and execution attribution for one cell.',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: false },
      inputSchema: schema({
        notebookPath: NOTEBOOK_PATH,
        cellId: CELL_ID,
        cellIndex: CELL_INDEX
      }),
      summarize: () => 'Read cell access and provenance',
      run: args => getCellAccessOp(adapter, access, args)
    },
    {
      name: 'jupyter_export_notebook',
      description:
        'Export visible notebook cells as Markdown, optionally including serialized outputs.',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      inputSchema: schema({
        notebookPath: NOTEBOOK_PATH,
        includeOutputs: { type: 'boolean' }
      }),
      summarize: () => 'Export notebook as Markdown',
      run: args => exportNotebookOp(adapter, args)
    },
    {
      name: 'jupyter_get_output_selection',
      description:
        'Read the rendered output text the human captured with the "Ask about this output" chip, including its replacement fingerprint.',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      inputSchema: schema({ notebookPath: NOTEBOOK_PATH }),
      summarize: () => 'Read captured output selection',
      run: args => getOutputSelectionOp(adapter, access, outputSelection, args)
    },
    {
      name: 'jupyter_open_notebook',
      description: 'Open an existing notebook in the current tab.',
      category: 'write',
      annotations: { readOnlyHint: false },
      inputSchema: schema(
        { path: { type: 'string', description: 'Notebook path to open.' } },
        ['path']
      ),
      summarize: args => `Open notebook "${String(args.path ?? '')}"`,
      run: args => openNotebookOp(adapter, args)
    },
    {
      name: 'jupyter_create_notebook',
      description:
        'Create a new notebook at a path. Fails with PATH_EXISTS if the path is taken.',
      category: 'write',
      annotations: { readOnlyHint: false },
      inputSchema: schema(
        { path: { type: 'string', description: 'New notebook path.' } },
        ['path']
      ),
      summarize: args => `Create notebook "${String(args.path ?? '')}"`,
      run: args => createNotebookOp(adapter, args)
    },
    {
      name: 'jupyter_focus_cell',
      description:
        'Move the human-visible focus to a cell, optionally selecting a source range or entering edit mode.',
      category: 'focus',
      annotations: { readOnlyHint: false },
      inputSchema: schema({
        notebookPath: NOTEBOOK_PATH,
        cellId: CELL_ID,
        cellIndex: CELL_INDEX,
        startOffset: { type: 'integer', minimum: 0 },
        endOffset: { type: 'integer', minimum: 0 },
        editMode: { type: 'boolean' }
      }),
      summarize: () => 'Focus a cell',
      run: args => focusCellOp(adapter, args)
    },
    {
      name: 'jupyter_focus_comment',
      description:
        'Focus the cell and source range anchored to a review comment.',
      category: 'focus',
      annotations: { readOnlyHint: false },
      inputSchema: schema(
        { notebookPath: NOTEBOOK_PATH, commentId: COMMENT_ID },
        ['commentId']
      ),
      summarize: args => `Focus comment "${String(args.commentId ?? '')}"`,
      run: args => focusCommentOp(adapter, review, args)
    },
    {
      name: 'jupyter_save_notebook',
      description: 'Save the notebook to the workspace.',
      category: 'write',
      annotations: { readOnlyHint: false },
      inputSchema: schema({ notebookPath: NOTEBOOK_PATH }),
      summarize: () => 'Save notebook',
      run: args => saveNotebookOp(adapter, args)
    },
    {
      name: 'jupyter_kernel_action',
      description:
        'Interrupt or restart the notebook kernel. Only affects the notebook kernel, never other tabs.',
      category: 'write',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: schema(
        {
          action: { type: 'string', enum: ['interrupt', 'restart'] },
          notebookPath: NOTEBOOK_PATH
        },
        ['action']
      ),
      summarize: args => `Kernel ${String(args.action ?? 'action')}`,
      run: args => kernelActionOp(adapter, args)
    },
    {
      name: 'jupyter_insert_cell',
      description:
        'Insert a new cell at a visible index or after a cell id. In Propose mode this pauses for human Accept/Deny with an inline insertion preview.',
      category: 'write',
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: schema({
        notebookPath: NOTEBOOK_PATH,
        cellType: { type: 'string', enum: ['code', 'markdown', 'raw'] },
        source: { type: 'string' },
        index: { type: 'integer', minimum: 0 },
        afterCellId: CELL_ID
      }),
      summarize: args =>
        `Insert ${typeof args.cellType === 'string' ? args.cellType : 'code'} cell`,
      run: async (args, signal) =>
        resolutionResult(await insertCellOp(cellOps, args, signal))
    },
    {
      name: 'jupyter_update_cell',
      description:
        'Replace a cell source after verifying expectedSourceHash. In Propose mode this pauses for human Accept/Deny with an inline diff.',
      category: 'write',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: schema(
        {
          notebookPath: NOTEBOOK_PATH,
          cellId: CELL_ID,
          cellIndex: CELL_INDEX,
          source: { type: 'string' },
          expectedSourceHash: SOURCE_HASH
        },
        ['source', 'expectedSourceHash']
      ),
      summarize: args =>
        `Update cell${
          typeof args.cellId === 'string' ? ` "${args.cellId}"` : ''
        }`,
      run: async (args, signal) =>
        resolutionResult(await updateCellOp(cellOps, args, signal))
    },
    {
      name: 'jupyter_delete_cell',
      description:
        'Delete a cell after verifying expectedSourceHash. In Propose mode this pauses for human Accept/Deny with a deletion highlight.',
      category: 'write',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: schema(
        {
          notebookPath: NOTEBOOK_PATH,
          cellId: CELL_ID,
          cellIndex: CELL_INDEX,
          expectedSourceHash: SOURCE_HASH
        },
        ['expectedSourceHash']
      ),
      summarize: () => 'Delete cell',
      run: async (args, signal) =>
        resolutionResult(await deleteCellOp(cellOps, args, signal))
    },
    {
      name: 'jupyter_run_cells',
      description:
        'Run visible code cells on the shared kernel in order. In Propose mode this pauses for human Accept/Deny before execution.',
      category: 'run',
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: schema(
        {
          notebookPath: NOTEBOOK_PATH,
          cellIds: {
            type: 'array',
            items: { type: 'string' },
            minItems: 1
          }
        },
        ['cellIds']
      ),
      summarize: args =>
        `Run ${Array.isArray(args.cellIds) ? args.cellIds.length : 0} cell(s)`,
      run: async (args, signal) =>
        resolutionResult(await runCellsOp(cellOps, args, signal))
    },
    {
      name: 'jupyter_list_comments',
      description:
        'List review comments in a notebook, optionally filtered by status or cell.',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      inputSchema: schema({
        notebookPath: NOTEBOOK_PATH,
        status: { type: 'string', enum: ['open', 'resolved', 'all'] },
        cellId: CELL_ID
      }),
      summarize: () => 'List review comments',
      run: args => listCommentsOp(adapter, review, args)
    },
    {
      name: 'jupyter_get_comment',
      description: 'Read a single review comment with its replies and anchor.',
      category: 'read',
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      inputSchema: schema(
        { notebookPath: NOTEBOOK_PATH, commentId: COMMENT_ID },
        ['commentId']
      ),
      summarize: args => `Read comment "${String(args.commentId ?? '')}"`,
      run: args => getCommentOp(adapter, review, args)
    },
    {
      name: 'jupyter_create_comment',
      description:
        'Create a review comment anchored to a cell source range or output text.',
      category: 'write',
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      inputSchema: schema(
        {
          notebookPath: NOTEBOOK_PATH,
          cellId: CELL_ID,
          target: { type: 'string', enum: ['source', 'output'] },
          quote: { type: 'string' },
          startOffset: { type: 'integer', minimum: 0 },
          endOffset: { type: 'integer', minimum: 0 },
          body: { type: 'string' }
        },
        ['cellId', 'body']
      ),
      summarize: () => 'Create review comment',
      run: args => createCommentOp(adapter, review, args)
    },
    {
      name: 'jupyter_reply_comment',
      description: 'Reply to an existing review comment thread.',
      category: 'write',
      annotations: { readOnlyHint: false, untrustedContentHint: true },
      inputSchema: schema(
        {
          notebookPath: NOTEBOOK_PATH,
          commentId: COMMENT_ID,
          body: { type: 'string' }
        },
        ['commentId', 'body']
      ),
      summarize: args => `Reply to comment "${String(args.commentId ?? '')}"`,
      run: args => replyCommentOp(adapter, review, args)
    },
    {
      name: 'jupyter_resolve_comment',
      description: 'Mark a review comment thread resolved.',
      category: 'write',
      annotations: { readOnlyHint: false },
      inputSchema: schema(
        { notebookPath: NOTEBOOK_PATH, commentId: COMMENT_ID },
        ['commentId']
      ),
      summarize: args => `Resolve comment "${String(args.commentId ?? '')}"`,
      run: args => resolveCommentOp(adapter, review, args)
    },
    {
      name: 'jupyter_reopen_comment',
      description: 'Reopen a resolved review comment thread.',
      category: 'write',
      annotations: { readOnlyHint: false },
      inputSchema: schema(
        { notebookPath: NOTEBOOK_PATH, commentId: COMMENT_ID },
        ['commentId']
      ),
      summarize: args => `Reopen comment "${String(args.commentId ?? '')}"`,
      run: args => reopenCommentOp(adapter, review, args)
    }
  ];

  return specs.map(spec => makeTool(spec, activity));
}
