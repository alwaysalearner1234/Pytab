import { getAllOutputTextForCell } from '../jupyter/cellOutput';
import { NotebookAdapter } from '../jupyter/notebookAdapter';
import { LIMITS } from '../limits';
import { IAccessManager, IOutputSelectionManager } from '../tokens';
import { computeOutputFingerprint } from '../utils/hash';
import { assertObject, optionalString } from '../utils/validation';

export function getOutputSelectionOp(
  adapter: NotebookAdapter,
  access: IAccessManager,
  outputSelection: IOutputSelectionManager,
  rawInput: unknown
) {
  const input = assertObject(rawInput ?? {});
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  const panel = adapter.resolvePanel(notebookPath);
  const snapshot = outputSelection.getLatestSelection();

  const unavailable = {
    available: false,
    notebookPath: panel.context.path,
    selection: null,
    hint: 'No rendered output selection is available. Ask the human to select output text and use the "Ask about this output" chip.'
  };

  if (!snapshot || snapshot.notebookPath !== panel.context.path) {
    return unavailable;
  }
  if (access.getCellAccess(panel, snapshot.cellId) === 'none') {
    return unavailable;
  }

  const shared = panel.model?.sharedModel;
  const cell = shared?.cells.find(c => c.getId() === snapshot.cellId);
  if (!cell) {
    return unavailable;
  }

  const liveFingerprint = computeOutputFingerprint(
    getAllOutputTextForCell(cell)
  );
  const visible = adapter.getVisibleCells(panel);
  const entry = visible.find(c => c.cellId === snapshot.cellId);

  return {
    available: true,
    notebookPath: panel.context.path,
    cellId: snapshot.cellId,
    cellIndex: entry?.visibleIndex ?? snapshot.cellIndex,
    selection: {
      text: snapshot.text,
      fingerprint: snapshot.fingerprint,
      stale: liveFingerprint !== snapshot.fingerprint,
      capturedAt: snapshot.capturedAt,
      sharedWithAgent: snapshot.sharedWithAgent,
      sharedAt: snapshot.sharedAt ?? null
    }
  };
}
