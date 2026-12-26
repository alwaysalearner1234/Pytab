import { NotebookPanel } from '@jupyterlab/notebook';
import { Signal } from '@lumino/signaling';
import { getAllOutputTextForCell } from '../jupyter/cellOutput';
import { LIMITS } from '../limits';
import { IAccessManager, IOutputSelectionManager } from '../tokens';
import { IOutputSelectionSnapshot } from '../types';
import { computeOutputFingerprint } from '../utils/hash';

export class OutputSelectionManager implements IOutputSelectionManager {
  readonly changed: Signal<IOutputSelectionManager, void> = new Signal<
    IOutputSelectionManager,
    void
  >(this);

  private _latest: IOutputSelectionSnapshot | null = null;
  private readonly _attachedPanels = new WeakSet<NotebookPanel>();
  private _chipElement: HTMLElement | null = null;

  constructor(private readonly _access: IAccessManager) {}

  getLatestSelection(): IOutputSelectionSnapshot | null {
    return this._latest ? { ...this._latest } : null;
  }

  setSelection(snapshot: IOutputSelectionSnapshot | null): void {
    this._latest = snapshot;
    this.changed.emit(undefined);
  }

  markSharedWithAgent(): IOutputSelectionSnapshot | null {
    if (!this._latest) {
      return null;
    }
    this._latest = {
      ...this._latest,
      sharedWithAgent: true,
      sharedAt: new Date().toISOString()
    };
    this.changed.emit(undefined);
    return { ...this._latest };
  }

  attachToNotebook(panel: NotebookPanel): void {
    if (this._attachedPanels.has(panel)) {
      return;
    }
    this._attachedPanels.add(panel);

    if (typeof document === 'undefined') {
      return;
    }

    const handleSelection = (): void => {
      if (panel.isDisposed) {
        this._hideChip();
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        this._hideChip();
        return;
      }
      const selectedText = sel.toString();
      if (!selectedText || selectedText.trim().length === 0) {
        this._hideChip();
        return;
      }

      const anchorNode = sel.anchorNode;
      if (!anchorNode) {
        this._hideChip();
        return;
      }

      const el =
        anchorNode.nodeType === Node.ELEMENT_NODE
          ? (anchorNode as Element)
          : anchorNode.parentElement;
      if (!el || !panel.node.contains(el)) {
        return;
      }

      const outputArea = el.closest('.jp-OutputArea');
      const cellNode = el.closest('.jp-Cell');
      if (!outputArea || !cellNode) {
        this._hideChip();
        return;
      }

      const cellWidget = panel.content.widgets.find(w => w.node === cellNode);
      if (!cellWidget) {
        this._hideChip();
        return;
      }

      const cellId = cellWidget.model.sharedModel.getId();
      if (this._access.getCellAccess(panel, cellId) === 'none') {
        this._hideChip();
        return;
      }

      const shared = panel.model?.sharedModel;
      const cellIndex = shared
        ? shared.cells.findIndex(c => c.getId() === cellId)
        : 0;

      const boundedText =
        selectedText.length > LIMITS.MAX_OUTPUT_SELECTION_CHARS
          ? selectedText.slice(0, LIMITS.MAX_OUTPUT_SELECTION_CHARS)
          : selectedText;

      const fullOutputText = getAllOutputTextForCell(
        cellWidget.model.sharedModel
      );
      const fingerprint = computeOutputFingerprint(fullOutputText);

      this.setSelection({
        notebookPath: panel.context.path,
        cellId,
        cellIndex: Math.max(0, cellIndex),
        text: boundedText,
        fingerprint,
        capturedAt: new Date().toISOString(),
        sharedWithAgent: false
      });

      const range = sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
      if (range) {
        const rect = range.getBoundingClientRect();
        this._showChip(rect);
      }
    };

    panel.node.addEventListener('mouseup', () => {
      setTimeout(handleSelection, 0);
    });
    panel.node.addEventListener('keyup', () => {
      setTimeout(handleSelection, 0);
    });
  }

  private _showChip(rect: DOMRect): void {
    if (typeof document === 'undefined') {
      return;
    }
    this._hideChip();

    const chip = document.createElement('div');
    chip.className = 'webmcp-output-chip';
    chip.style.top = `${Math.max(8, rect.bottom + 8)}px`;
    chip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 360))}px`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'webmcp-btn webmcp-btn-small';
    btn.textContent = 'Ask about this output';

    const note = document.createElement('span');
    note.className = 'webmcp-output-chip-note';
    note.textContent = 'Snapshot ready for next prompt';

    btn.addEventListener('click', ev => {
      ev.preventDefault();
      ev.stopPropagation();
      const snapshot = this.markSharedWithAgent();
      if (!snapshot) {
        return;
      }

      const verbatimHandoff = [
        `Selected output from ${snapshot.notebookPath} (cell ${snapshot.cellId}, fingerprint ${snapshot.fingerprint}):`,
        '```text',
        snapshot.text,
        '```',
        'Note: Preparing this context does not wake or notify an agent automatically.'
      ].join('\n');

      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      ) {
        void navigator.clipboard
          .writeText(verbatimHandoff)
          .catch(() => undefined);
      }

      btn.textContent = 'Quoted & copied';
      note.textContent = 'Preparing context does not wake or notify an agent.';
    });

    chip.appendChild(btn);
    chip.appendChild(note);
    document.body.appendChild(chip);
    this._chipElement = chip;
  }

  private _hideChip(): void {
    if (this._chipElement && this._chipElement.parentNode) {
      this._chipElement.parentNode.removeChild(this._chipElement);
    }
    this._chipElement = null;
  }
}
