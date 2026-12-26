import { Cell } from '@jupyterlab/cells';
import { NotebookPanel } from '@jupyterlab/notebook';
import { NotebookAdapter } from '../jupyter/notebookAdapter';
import {
  IAccessManager,
  IActivityLog,
  IProposalManager,
  IReviewManager
} from '../tokens';
import { AccessLevel, IActivityEntry, IPendingProposal } from '../types';
import { computeLineDiff } from '../utils/diff';
import { button, clear, el, formatDuration } from './dom';

export interface ICellDecorationsOptions {
  adapter: NotebookAdapter;
  access: IAccessManager;
  activity: IActivityLog;
  proposals: IProposalManager;
  review: IReviewManager;
  onFocusComment?: (panel: NotebookPanel, commentId: string) => void;
}

interface IPanelBindings {
  render: () => void;
}

const RING_CLASSES = [
  'webmcp-presence-read',
  'webmcp-presence-write',
  'webmcp-presence-run',
  'webmcp-presence-focus',
  'webmcp-presence-error',
  'webmcp-presence-propose',
  'webmcp-presence-active'
];

const ACCESS_LABELS: Record<AccessLevel, string> = {
  write: 'Agent: write',
  read: 'Agent: read-only',
  none: 'Agent: hidden'
};

export class CellDecorations {
  private readonly _options: ICellDecorationsOptions;
  private readonly _bindings = new WeakMap<NotebookPanel, IPanelBindings>();

  constructor(options: ICellDecorationsOptions) {
    this._options = options;
  }

  attach(panel: NotebookPanel): void {
    if (this._bindings.has(panel)) {
      return;
    }

    let scheduled = false;
    const render = (): void => {
      if (scheduled || panel.isDisposed) {
        return;
      }
      scheduled = true;
      window.setTimeout(() => {
        scheduled = false;
        this._render(panel);
      }, 0);
    };

    this._bindings.set(panel, { render });
    this._options.activity.changed.connect(render);
    this._options.proposals.changed.connect(render);
    this._options.access.changed.connect(render);
    this._options.review.changed.connect(render);

    void panel.context.ready.then(() => {
      panel.model?.sharedModel.changed.connect(render);
      panel.content.model?.cells.changed.connect(render);
      render();
    });
    panel.disposed.connect(() => {
      this._options.activity.changed.disconnect(render);
      this._options.proposals.changed.disconnect(render);
      this._options.access.changed.disconnect(render);
      this._options.review.changed.disconnect(render);
      this._bindings.delete(panel);
    });
  }

  render(panel: NotebookPanel): void {
    this._render(panel);
  }

  private _render(panel: NotebookPanel): void {
    if (panel.isDisposed || !panel.model) {
      return;
    }
    const notebookPath = panel.context.path;
    const pending = this._safePendingProposals(notebookPath);
    const visible = this._safeVisibleCells(panel);

    for (
      let rawIndex = 0;
      rawIndex < panel.content.widgets.length;
      rawIndex++
    ) {
      const widget = panel.content.widgets[rawIndex];
      if (!widget) {
        continue;
      }
      const cellId = widget.model.sharedModel.getId();
      const entry = visible.find(candidate => candidate.cellId === cellId);
      const cellProposals = pending.filter(proposal =>
        this._proposalTargetsCell(proposal, cellId, entry?.visibleIndex)
      );
      this._renderCell(
        panel,
        widget,
        cellId,
        entry?.visibleIndex,
        cellProposals
      );
    }

    this._renderUnanchoredProposals(panel, pending, visible);
  }

  private _safePendingProposals(notebookPath: string): IPendingProposal[] {
    try {
      return this._options.proposals.getPendingProposals(notebookPath);
    } catch {
      return [];
    }
  }

  private _safeVisibleCells(
    panel: NotebookPanel
  ): Array<{ cellId: string; visibleIndex: number }> {
    try {
      return this._options.adapter.getVisibleCells(panel).map(entry => ({
        cellId: entry.cellId,
        visibleIndex: entry.visibleIndex
      }));
    } catch {
      return [];
    }
  }

  private _proposalTargetsCell(
    proposal: IPendingProposal,
    cellId: string,
    _visibleIndex: number | undefined
  ): boolean {
    const payload = proposal.payload;
    if (payload.targetCellIds.includes(cellId)) {
      return true;
    }
    if (payload.kind === 'insert_cell') {
      return payload.anchorCellId === cellId;
    }
    return false;
  }

  private _renderCell(
    panel: NotebookPanel,
    widget: Cell,
    cellId: string,
    visibleIndex: number | undefined,
    proposals: IPendingProposal[]
  ): void {
    const cellNode = widget.node;
    if (!cellNode) {
      return;
    }

    let toolbar = cellNode.querySelector<HTMLElement>(
      ':scope > .webmcp-cell-toolbar'
    );
    if (!toolbar) {
      toolbar = el('div', 'webmcp-cell-toolbar');
      cellNode.insertBefore(toolbar, cellNode.firstChild);
    }
    this._renderToolbar(panel, toolbar, cellId, visibleIndex);

    const wantedIds = new Set(proposals.map(proposal => proposal.id));
    const existingIds = new Set<string>();

    for (const node of Array.from(
      cellNode.querySelectorAll<HTMLElement>(':scope > .webmcp-proposal-banner')
    )) {
      const id = node.dataset.proposalId ?? '';
      if (wantedIds.has(id)) {
        existingIds.add(id);
      } else {
        node.remove();
      }
    }

    let beforeAnchor: Element = toolbar;
    for (const proposal of proposals) {
      if (existingIds.has(proposal.id)) {
        continue;
      }
      const banner = this._buildProposalBanner(proposal, visibleIndex);
      if (this._isInsertAfter(proposal, visibleIndex)) {
        cellNode.appendChild(banner);
      } else {
        cellNode.insertBefore(banner, beforeAnchor.nextSibling);
        beforeAnchor = banner;
      }
    }

    this._applyRings(cellNode, panel, cellId, proposals);
    this._renderAttribution(cellNode, panel, cellId);
  }

  private _renderToolbar(
    panel: NotebookPanel,
    toolbar: HTMLElement,
    cellId: string,
    visibleIndex: number | undefined
  ): void {
    clear(toolbar);

    const accessLevel = this._options.access.getCellAccess(panel, cellId);
    const accessBadge = button(
      ACCESS_LABELS[accessLevel],
      `webmcp-badge webmcp-badge-clickable webmcp-badge-access-${accessLevel}`,
      () => this._toggleAccessPopover(panel, toolbar, cellId)
    );
    accessBadge.title = 'Human-only agent access control for this cell';
    toolbar.appendChild(accessBadge);

    const presence = this._options.activity.getCellPresence(
      panel.context.path,
      cellId
    );
    if (presence) {
      const stateClass =
        presence.status === 'in_flight'
          ? presence.category
          : presence.status === 'done'
            ? 'done'
            : 'failed';
      const badge = el(
        'span',
        `webmcp-badge webmcp-badge-${stateClass}`,
        `${presence.badgeLabel}${
          presence.durationMs !== undefined
            ? ` ${formatDuration(presence.durationMs)}`
            : ''
        }`
      );
      badge.title = `${presence.toolName} (${presence.category})`;
      toolbar.appendChild(badge);
    }

    const comments = this._openComments(panel, cellId);
    if (comments.length > 0) {
      const badge = button(
        `${comments.length} comment${comments.length === 1 ? '' : 's'}`,
        'webmcp-badge webmcp-badge-clickable webmcp-badge-comments',
        () => this._options.onFocusComment?.(panel, comments[0].id)
      );
      badge.title = 'Focus the first open review comment';
      toolbar.appendChild(badge);
    }

    const diff = this._options.activity.getCellDiff(panel.context.path, cellId);
    if (diff && (diff.addedLines > 0 || diff.removedLines > 0)) {
      const badge = button(
        `±${diff.addedLines} changed`,
        'webmcp-badge webmcp-badge-clickable webmcp-badge-diff',
        () =>
          this._toggleDiffPopover(toolbar, diff.beforeSource, diff.afterSource)
      );
      badge.title = 'Show the last agent line diff';
      toolbar.appendChild(badge);
    }

    if (visibleIndex !== undefined) {
      const indexBadge = el('span', 'webmcp-muted', `#${visibleIndex}`);
      toolbar.appendChild(indexBadge);
    }
  }

  private _openComments(panel: NotebookPanel, cellId: string) {
    try {
      return this._options.review.listComments(panel, {
        status: 'open',
        cellId
      });
    } catch {
      return [];
    }
  }

  private _toggleAccessPopover(
    panel: NotebookPanel,
    toolbar: HTMLElement,
    cellId: string
  ): void {
    const existing = toolbar.querySelector(':scope > .webmcp-popover');
    if (existing) {
      existing.remove();
      return;
    }
    const popover = el('div', 'webmcp-popover');
    popover.appendChild(
      el('div', 'webmcp-muted', 'Agent access for this cell')
    );
    for (const level of ['write', 'read', 'none'] as AccessLevel[]) {
      popover.appendChild(
        button(ACCESS_LABELS[level], 'webmcp-btn webmcp-btn-small', () => {
          this._options.access.setCellAccess(panel, cellId, level);
          popover.remove();
        })
      );
    }
    toolbar.appendChild(popover);
  }

  private _toggleDiffPopover(
    toolbar: HTMLElement,
    beforeSource: string,
    afterSource: string
  ): void {
    const existing = toolbar.querySelector(':scope > .webmcp-popover');
    if (existing) {
      existing.remove();
      return;
    }
    const popover = el('div', 'webmcp-popover');
    const diff = computeLineDiff(beforeSource, afterSource);
    popover.appendChild(
      el(
        'div',
        'webmcp-muted',
        `${diff.addedCount} added, ${diff.removedCount} removed`
      )
    );
    const lines = el('div', 'webmcp-diff-lines');
    for (const line of diff.lines.slice(0, 120)) {
      const prefix =
        line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  ';
      lines.appendChild(
        el(
          'div',
          `webmcp-diff-line webmcp-diff-${
            line.type === 'add' ? 'add' : line.type === 'remove' ? 'del' : 'ctx'
          }`,
          prefix + line.text
        )
      );
    }
    popover.appendChild(lines);
    toolbar.appendChild(popover);
  }

  private _buildProposalBanner(
    proposal: IPendingProposal,
    visibleIndex: number | undefined
  ): HTMLElement {
    const payload = proposal.payload;
    const banner = el('div', 'webmcp-proposal-banner');
    banner.dataset.proposalId = proposal.id;

    const header = el('div', 'webmcp-proposal-header');
    header.appendChild(
      el('span', '', this._proposalTitle(proposal, visibleIndex))
    );
    header.appendChild(el('span', 'webmcp-muted', payload.summary));
    banner.appendChild(header);

    const editor =
      payload.kind === 'update_cell' || payload.kind === 'insert_cell'
        ? this._buildProposalEditor(proposal)
        : null;
    if (editor) {
      banner.appendChild(editor);
    }

    if (payload.kind === 'update_cell') {
      const diff = computeLineDiff(
        payload.previousSource ?? '',
        proposal.editedSource ?? payload.proposedSource ?? ''
      );
      const preview = el('div', 'webmcp-diff-lines');
      for (const line of diff.lines.slice(0, 40)) {
        const prefix =
          line.type === 'add' ? '+ ' : line.type === 'remove' ? '- ' : '  ';
        preview.appendChild(
          el(
            'div',
            `webmcp-diff-line webmcp-diff-${
              line.type === 'add'
                ? 'add'
                : line.type === 'remove'
                  ? 'del'
                  : 'ctx'
            }`,
            prefix + line.text
          )
        );
      }
      banner.appendChild(preview);
    }

    if (payload.kind === 'run_cells') {
      banner.appendChild(
        el(
          'div',
          'webmcp-muted',
          `This will execute ${payload.targetCellIds.length} cell(s) on the shared kernel.`
        )
      );
    }

    const actions = el('div', 'webmcp-proposal-actions');
    const reason = el('input', 'webmcp-proposal-input') as HTMLInputElement;
    reason.type = 'text';
    reason.placeholder = 'Optional reason if you deny';

    const accept = button('Accept', 'webmcp-btn webmcp-btn-accept', () => {
      const edited = editor ? editor.value : undefined;
      if (edited !== undefined && edited !== payload.proposedSource) {
        this._options.proposals.updateProposalSource(proposal.id, edited);
      }
      this._settle(() =>
        this._options.proposals.acceptProposal(proposal.id, edited)
      );
    });
    accept.title = 'Run exactly the same code path as Direct mode';

    const deny = button('Deny', 'webmcp-btn webmcp-btn-deny', () => {
      this._options.proposals.denyProposal(proposal.id, reason.value);
    });
    deny.title = 'Resolve as a non-error PROPOSAL_DENIED result';

    actions.appendChild(accept);
    actions.appendChild(deny);
    if (editor) {
      actions.appendChild(
        button('Undo edits', 'webmcp-btn webmcp-btn-small', () => {
          editor.value = payload.proposedSource ?? '';
          this._options.proposals.revertProposalEdit(proposal.id);
        })
      );
    }
    actions.appendChild(reason);
    banner.appendChild(actions);

    return banner;
  }

  private _buildProposalEditor(
    proposal: IPendingProposal
  ): HTMLTextAreaElement {
    const editor = el(
      'textarea',
      'webmcp-proposal-editor'
    ) as HTMLTextAreaElement;
    editor.value =
      proposal.editedSource ?? proposal.payload.proposedSource ?? '';
    editor.spellcheck = false;
    editor.addEventListener('change', () => {
      this._options.proposals.updateProposalSource(proposal.id, editor.value);
    });
    return editor;
  }

  /**
   * Insert banners sit at the insertion point: before the anchor cell for
   * indexed inserts, and at the anchor cell's bottom for "after" inserts.
   */
  private _isInsertAfter(
    proposal: IPendingProposal,
    visibleIndex: number | undefined
  ): boolean {
    const payload = proposal.payload;
    if (payload.kind !== 'insert_cell') {
      return false;
    }
    if (payload.insertIndex === undefined || visibleIndex === undefined) {
      return payload.insertPlacement === 'after';
    }
    return payload.insertIndex > visibleIndex;
  }

  private _proposalTitle(
    proposal: IPendingProposal,
    visibleIndex: number | undefined
  ): string {
    const payload = proposal.payload;
    switch (payload.kind) {
      case 'update_cell':
        return 'Browser agent proposes to update this cell';
      case 'delete_cell':
        return 'Browser agent proposes to delete this cell';
      case 'run_cells':
        return 'Browser agent proposes to run these cells';
      case 'insert_cell': {
        const placement = this._isInsertAfter(proposal, visibleIndex)
          ? 'after'
          : 'before';
        return `Browser agent proposes to insert a ${
          payload.cellType ?? 'code'
        } cell ${placement} this cell`;
      }
      default:
        return 'Browser agent proposes a change';
    }
  }

  private _settle(action: () => Promise<void>): void {
    void action().catch(() => undefined);
  }

  private _applyRings(
    cellNode: HTMLElement,
    panel: NotebookPanel,
    cellId: string,
    proposals: IPendingProposal[]
  ): void {
    for (const ring of RING_CLASSES) {
      cellNode.classList.remove(ring);
    }
    if (proposals.length > 0) {
      cellNode.classList.add('webmcp-presence-propose');
      return;
    }
    const presence = this._options.activity.getCellPresence(
      panel.context.path,
      cellId
    );
    if (!presence) {
      return;
    }
    cellNode.classList.add(`webmcp-presence-${presence.category}`);
    if (presence.status === 'failed') {
      cellNode.classList.add('webmcp-presence-error');
    } else if (presence.status === 'in_flight') {
      cellNode.classList.add('webmcp-presence-active');
    }
  }

  private _renderAttribution(
    cellNode: HTMLElement,
    panel: NotebookPanel,
    cellId: string
  ): void {
    const existing = cellNode.querySelector<HTMLElement>(
      ':scope > .webmcp-output-attribution'
    );
    const attribution = this._options.access.getExecutionAttribution(
      panel,
      cellId
    );
    if (!attribution || attribution.actor !== 'agent') {
      existing?.remove();
      return;
    }
    const label = `Run by Browser agent${
      attribution.executionCount !== null
        ? ` [${attribution.executionCount}]`
        : ''
    }`;
    if (existing) {
      existing.textContent = label;
      return;
    }
    cellNode.appendChild(el('div', 'webmcp-output-attribution', label));
  }

  private _renderUnanchoredProposals(
    panel: NotebookPanel,
    pending: IPendingProposal[],
    visible: Array<{ cellId: string; visibleIndex: number }>
  ): void {
    const container = panel.content.node;
    if (!container) {
      return;
    }
    const unanchored = pending.filter(
      proposal =>
        proposal.payload.kind === 'insert_cell' &&
        (proposal.payload.anchorCellId === null ||
          !visible.some(
            entry => entry.cellId === proposal.payload.anchorCellId
          ))
    );

    const existing = new Map<string, HTMLElement>();
    for (const node of Array.from(
      container.querySelectorAll<HTMLElement>(
        ':scope > .webmcp-proposal-banner'
      )
    )) {
      existing.set(node.dataset.proposalId ?? '', node);
    }

    const wanted = new Set(unanchored.map(proposal => proposal.id));
    for (const [id, node] of existing) {
      if (!wanted.has(id)) {
        node.remove();
      }
    }
    for (const proposal of unanchored) {
      if (existing.has(proposal.id)) {
        continue;
      }
      const banner = this._buildProposalBanner(proposal, undefined);
      container.insertBefore(banner, container.firstChild);
    }
  }
}

export function activityStatusLabel(entry: IActivityEntry): string {
  if (entry.status === 'in_flight') {
    return 'In flight';
  }
  return entry.status === 'success'
    ? 'Done'
    : entry.status === 'denied'
      ? 'Denied'
      : 'Failed';
}
