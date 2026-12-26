import { NotebookPanel } from '@jupyterlab/notebook';
import { Signal } from '@lumino/signaling';
import {
  cellNotFoundError,
  invalidArgumentError,
  notebookAccessDeniedError
} from '../errors';
import { getAllOutputTextForCell } from '../jupyter/cellOutput';
import { reanchorTextAnchor } from '../jupyter/reanchor';
import {
  readNotebookComments,
  writeNotebookComments
} from '../jupyter/reviewStore';
import { LIMITS } from '../limits';
import { IAccessManager, IReviewManager } from '../tokens';
import { IReviewComment } from '../types';

function createId(prefix: string): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

export class ReviewManager implements IReviewManager {
  readonly changed: Signal<IReviewManager, void> = new Signal<
    IReviewManager,
    void
  >(this);
  private readonly _observedPanels = new WeakSet<NotebookPanel>();

  constructor(private readonly _access: IAccessManager) {}

  listComments(
    panel: NotebookPanel,
    options?: { status?: 'open' | 'resolved' | 'all'; cellId?: string }
  ): IReviewComment[] {
    this._access.assertNotebookReadable(panel);
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return [];
    }
    const comments = readNotebookComments(shared);
    const statusFilter = options?.status ?? 'all';

    return comments
      .filter(comment => {
        if (
          this._access.getCellAccess(panel, comment.anchor.cellId) === 'none'
        ) {
          return false;
        }
        if (options?.cellId && comment.anchor.cellId !== options.cellId) {
          return false;
        }
        if (statusFilter !== 'all' && comment.status !== statusFilter) {
          return false;
        }
        return true;
      })
      .slice(0, LIMITS.MAX_COMMENTS_RETURNED);
  }

  getComment(panel: NotebookPanel, commentId: string): IReviewComment | null {
    this._access.assertNotebookReadable(panel);
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return null;
    }
    const comment = readNotebookComments(shared).find(c => c.id === commentId);
    if (!comment) {
      return null;
    }
    if (this._access.getCellAccess(panel, comment.anchor.cellId) === 'none') {
      return null;
    }
    return comment;
  }

  createComment(
    panel: NotebookPanel,
    input: {
      cellId: string;
      target: 'source' | 'output';
      quote?: string;
      startOffset?: number;
      endOffset?: number;
      body: string;
      author: 'human' | 'agent';
    }
  ): IReviewComment {
    if (input.author === 'agent') {
      const nbLevel = this._access.getNotebookAccess(panel);
      if (nbLevel === 'read') {
        throw notebookAccessDeniedError(panel.context.path);
      }
      this._access.assertCellReadable(panel, input.cellId);
    }

    const shared = panel.model?.sharedModel;
    if (!shared) {
      throw cellNotFoundError(input.cellId);
    }
    const cell = shared.cells.find(c => c.getId() === input.cellId);
    if (!cell) {
      throw cellNotFoundError(input.cellId);
    }

    const liveText =
      input.target === 'source'
        ? cell.getSource()
        : getAllOutputTextForCell(cell);

    let quote = input.quote ?? '';
    let startOffset = input.startOffset;
    let endOffset = input.endOffset;

    if (startOffset !== undefined) {
      if (startOffset < 0 || startOffset > liveText.length) {
        throw invalidArgumentError(
          'startOffset',
          `Offset ${startOffset} out of range [0, ${liveText.length}].`
        );
      }
      const resolvedEnd = endOffset ?? startOffset;
      if (resolvedEnd < startOffset || resolvedEnd > liveText.length) {
        throw invalidArgumentError(
          'endOffset',
          `Offset ${resolvedEnd} out of range [${startOffset}, ${liveText.length}].`
        );
      }
      endOffset = resolvedEnd;
      if (!quote && resolvedEnd > startOffset) {
        quote = liveText
          .slice(startOffset, resolvedEnd)
          .slice(0, LIMITS.MAX_ANCHOR_QUOTE_CHARS);
      }
    }

    if (!quote && liveText.length > 0) {
      quote = liveText.slice(0, Math.min(120, LIMITS.MAX_ANCHOR_QUOTE_CHARS));
      startOffset = 0;
      endOffset = quote.length;
    } else if (quote.length > LIMITS.MAX_ANCHOR_QUOTE_CHARS) {
      quote = quote.slice(0, LIMITS.MAX_ANCHOR_QUOTE_CHARS);
    }

    const anchor = reanchorTextAnchor(
      {
        cellId: input.cellId,
        target: input.target,
        quote,
        startOffset,
        endOffset,
        status: 'anchored'
      },
      liveText
    );

    const now = new Date().toISOString();
    const comment: IReviewComment = {
      id: createId('cmt'),
      notebookPath: panel.context.path,
      anchor,
      author: input.author,
      authorLabel: input.author === 'agent' ? 'Browser agent' : 'Human',
      body: input.body,
      status: 'open',
      createdAt: now,
      updatedAt: now,
      replies: []
    };

    const all = readNotebookComments(shared);
    all.push(comment);
    this._access.runWithAgentScope(() => {
      writeNotebookComments(shared, all);
    });
    this.changed.emit(undefined);
    return comment;
  }

  replyComment(
    panel: NotebookPanel,
    commentId: string,
    input: { body: string; author: 'human' | 'agent' }
  ): IReviewComment {
    if (input.author === 'agent') {
      const nbLevel = this._access.getNotebookAccess(panel);
      if (nbLevel === 'read') {
        throw notebookAccessDeniedError(panel.context.path);
      }
    }
    const shared = panel.model?.sharedModel;
    if (!shared) {
      throw invalidArgumentError(
        'commentId',
        `Comment "${commentId}" not found.`
      );
    }
    const all = readNotebookComments(shared);
    const idx = all.findIndex(c => c.id === commentId);
    if (idx === -1) {
      throw invalidArgumentError(
        'commentId',
        `Comment "${commentId}" not found.`
      );
    }
    const target = all[idx];
    if (
      input.author === 'agent' &&
      this._access.getCellAccess(panel, target.anchor.cellId) === 'none'
    ) {
      throw invalidArgumentError(
        'commentId',
        `Comment "${commentId}" not found.`
      );
    }

    const now = new Date().toISOString();
    const updated: IReviewComment = {
      ...target,
      updatedAt: now,
      replies: [
        ...target.replies,
        {
          id: createId('rep'),
          author: input.author,
          authorLabel: input.author === 'agent' ? 'Browser agent' : 'Human',
          body: input.body,
          createdAt: now
        }
      ]
    };

    all[idx] = updated;
    this._access.runWithAgentScope(() => {
      writeNotebookComments(shared, all);
    });
    this.changed.emit(undefined);
    return updated;
  }

  resolveComment(panel: NotebookPanel, commentId: string): IReviewComment {
    return this._setStatus(panel, commentId, 'resolved');
  }

  reopenComment(panel: NotebookPanel, commentId: string): IReviewComment {
    return this._setStatus(panel, commentId, 'open');
  }

  private _setStatus(
    panel: NotebookPanel,
    commentId: string,
    status: 'open' | 'resolved'
  ): IReviewComment {
    const shared = panel.model?.sharedModel;
    if (!shared) {
      throw invalidArgumentError(
        'commentId',
        `Comment "${commentId}" not found.`
      );
    }
    const all = readNotebookComments(shared);
    const idx = all.findIndex(c => c.id === commentId);
    if (idx === -1) {
      throw invalidArgumentError(
        'commentId',
        `Comment "${commentId}" not found.`
      );
    }
    if (this._access.getCellAccess(panel, all[idx].anchor.cellId) === 'none') {
      throw invalidArgumentError(
        'commentId',
        `Comment "${commentId}" not found.`
      );
    }

    const updated: IReviewComment = {
      ...all[idx],
      status,
      updatedAt: new Date().toISOString()
    };
    all[idx] = updated;
    this._access.runWithAgentScope(() => {
      writeNotebookComments(shared, all);
    });
    this.changed.emit(undefined);
    return updated;
  }

  reanchorNotebook(panel: NotebookPanel): void {
    const shared = panel.model?.sharedModel;
    if (!shared) {
      return;
    }
    const all = readNotebookComments(shared);
    if (all.length === 0) {
      return;
    }

    let modified = false;
    const next = all.map(comment => {
      const cell = shared.cells.find(c => c.getId() === comment.anchor.cellId);
      if (!cell) {
        if (comment.anchor.status !== 'orphaned') {
          modified = true;
          return {
            ...comment,
            anchor: { ...comment.anchor, status: 'orphaned' as const }
          };
        }
        return comment;
      }

      const liveText =
        comment.anchor.target === 'source'
          ? cell.getSource()
          : getAllOutputTextForCell(cell);
      const nextAnchor = reanchorTextAnchor(comment.anchor, liveText);

      if (
        nextAnchor.status !== comment.anchor.status ||
        nextAnchor.startOffset !== comment.anchor.startOffset ||
        nextAnchor.endOffset !== comment.anchor.endOffset
      ) {
        modified = true;
        return {
          ...comment,
          anchor: nextAnchor
        };
      }
      return comment;
    });

    if (modified) {
      this._access.runWithAgentScope(() => {
        writeNotebookComments(shared, next);
      });
      this.changed.emit(undefined);
    }
  }

  observePanel(panel: NotebookPanel): void {
    if (this._observedPanels.has(panel)) {
      return;
    }
    this._observedPanels.add(panel);

    void panel.context.ready.then(() => {
      panel.model?.sharedModel.changed.connect(() => {
        this.reanchorNotebook(panel);
      });
    });
  }
}
