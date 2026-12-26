import { NotebookAdapter } from '../jupyter/notebookAdapter';
import { LIMITS } from '../limits';
import { IAccessManager } from '../tokens';
import {
  assertObject,
  optionalBoolean,
  optionalString,
  requireEnum,
  requireString,
  validateNotebookPath
} from '../utils/validation';

export function getContextOp(
  adapter: NotebookAdapter,
  access: IAccessManager,
  rawInput: unknown
) {
  assertObject(rawInput ?? {});
  const openNotebooks = adapter
    .getOpenPanels()
    .filter(p => access.getNotebookAccess(p) !== 'none')
    .map(p => ({
      path: p.context.path,
      name: p.title.label,
      dirty: p.model?.dirty ?? false,
      accessLevel: access.getNotebookAccess(p)
    }));

  const active = adapter.getActivePanel();
  let activeNotebook: Record<string, unknown> | null = null;
  let focus: Record<string, unknown> | null = null;

  if (active && access.getNotebookAccess(active) !== 'none') {
    const visibleCells = adapter.getVisibleCells(active);
    const kernel = active.sessionContext.session?.kernel;
    activeNotebook = {
      path: active.context.path,
      name: active.title.label,
      dirty: active.model?.dirty ?? false,
      totalCells: visibleCells.length,
      accessLevel: access.getNotebookAccess(active),
      kernel: kernel
        ? {
            name: kernel.name,
            status: kernel.status,
            connectionStatus: kernel.connectionStatus
          }
        : null
    };
    focus = adapter.getFocusState(active);
  }

  return {
    workspace: {
      openNotebooks
    },
    activeNotebook,
    focus
  };
}

export async function listWorkspaceOp(
  adapter: NotebookAdapter,
  rawInput: unknown
) {
  const input = assertObject(rawInput ?? {});
  const path =
    optionalString(input, 'path', {
      maxLength: LIMITS.MAX_PATH_CHARS,
      allowEmpty: true
    }) ?? '';
  const entries = await adapter.listWorkspace(path);
  return {
    path,
    entries,
    totalReturned: entries.length
  };
}

export async function openNotebookOp(
  adapter: NotebookAdapter,
  rawInput: unknown
) {
  const input = assertObject(rawInput);
  const path = validateNotebookPath(
    requireString(input, 'path', { maxLength: LIMITS.MAX_PATH_CHARS })
  );
  const panel = await adapter.openNotebook(path);
  return {
    path: panel.context.path,
    name: panel.title.label,
    totalCells: adapter.getVisibleCells(panel).length
  };
}

export async function createNotebookOp(
  adapter: NotebookAdapter,
  rawInput: unknown
) {
  const input = assertObject(rawInput);
  const path = validateNotebookPath(
    requireString(input, 'path', { maxLength: LIMITS.MAX_PATH_CHARS })
  );
  const panel = await adapter.createNotebook(path);
  return {
    path: panel.context.path,
    name: panel.title.label,
    totalCells: adapter.getVisibleCells(panel).length
  };
}

export async function saveNotebookOp(
  adapter: NotebookAdapter,
  rawInput: unknown
) {
  const input = assertObject(rawInput ?? {});
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const panel = adapter.resolvePanel(notebookPath);
  await adapter.saveNotebook(panel);
  return {
    path: panel.context.path,
    saved: true,
    dirty: panel.model?.dirty ?? false
  };
}

export async function kernelActionOp(
  adapter: NotebookAdapter,
  rawInput: unknown
) {
  const input = assertObject(rawInput);
  const action = requireEnum(input, 'action', [
    'interrupt',
    'restart'
  ] as const);
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const panel = adapter.resolvePanel(notebookPath);
  const res = await adapter.kernelAction(panel, action);
  return {
    path: panel.context.path,
    action,
    ...res
  };
}

export function exportNotebookOp(adapter: NotebookAdapter, rawInput: unknown) {
  const input = assertObject(rawInput ?? {});
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const includeOutputs = optionalBoolean(input, 'includeOutputs') ?? false;
  const panel = adapter.resolvePanel(notebookPath);
  const markdown = adapter.exportMarkdown(panel, includeOutputs);
  return {
    path: panel.context.path,
    format: 'markdown',
    markdown
  };
}
