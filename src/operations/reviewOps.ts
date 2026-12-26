import { NotebookAdapter } from '../jupyter/notebookAdapter';
import { LIMITS } from '../limits';
import { IReviewManager } from '../tokens';
import { IReviewComment } from '../types';
import {
  assertObject,
  optionalEnum,
  optionalInteger,
  optionalString,
  requireString
} from '../utils/validation';

const TARGETS = ['source', 'output'] as const;
const STATUSES = ['open', 'resolved', 'all'] as const;

function resolveNotebookPath(
  adapter: NotebookAdapter,
  rawInput: unknown
): { notebookPath?: string; input: Record<string, unknown> } {
  const input = assertObject(rawInput ?? {});
  const notebookPath = optionalString(input, 'notebookPath', {
    maxLength: LIMITS.MAX_PATH_CHARS
  });
  return { notebookPath, input };
}

export function listCommentsOp(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown
) {
  const { notebookPath, input } = resolveNotebookPath(adapter, rawInput);
  const panel = adapter.resolvePanel(notebookPath);
  const status = optionalEnum(input, 'status', STATUSES) ?? 'all';
  const cellId = optionalString(input, 'cellId');
  const comments = review.listComments(panel, { status, cellId });
  return {
    notebookPath: panel.context.path,
    status,
    totalReturned: comments.length,
    comments
  };
}

export function getCommentOp(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown
) {
  const { notebookPath, input } = resolveNotebookPath(adapter, rawInput);
  const commentId = requireString(input, 'commentId', { maxLength: 200 });
  const panel = adapter.resolvePanel(notebookPath);
  const comment = review.getComment(panel, commentId);
  if (!comment) {
    return {
      notebookPath: panel.context.path,
      commentId,
      found: false,
      comment: null
    };
  }
  return {
    notebookPath: panel.context.path,
    commentId,
    found: true,
    comment
  };
}

export function createCommentOp(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown
) {
  const { notebookPath, input } = resolveNotebookPath(adapter, rawInput);
  const panel = adapter.resolvePanel(notebookPath);
  const cellId = requireString(input, 'cellId', { maxLength: 200 });
  const target = optionalEnum(input, 'target', TARGETS) ?? 'source';
  const body = requireString(input, 'body', {
    maxLength: LIMITS.MAX_COMMENT_CHARS
  });
  const quote = optionalString(input, 'quote', {
    allowEmpty: true,
    maxLength: LIMITS.MAX_ANCHOR_QUOTE_CHARS
  });
  const startOffset = optionalInteger(input, 'startOffset', { min: 0 });
  const endOffset = optionalInteger(input, 'endOffset', { min: 0 });

  const comment = review.createComment(panel, {
    cellId,
    target,
    quote,
    startOffset,
    endOffset,
    body,
    author: 'agent'
  });

  return {
    notebookPath: panel.context.path,
    comment
  };
}

export function replyCommentOp(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown
) {
  const { notebookPath, input } = resolveNotebookPath(adapter, rawInput);
  const commentId = requireString(input, 'commentId', { maxLength: 200 });
  const body = requireString(input, 'body', {
    maxLength: LIMITS.MAX_COMMENT_CHARS
  });
  const panel = adapter.resolvePanel(notebookPath);
  const comment = review.replyComment(panel, commentId, {
    body,
    author: 'agent'
  });
  return {
    notebookPath: panel.context.path,
    comment
  };
}

function setCommentStatus(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown,
  status: 'open' | 'resolved'
) {
  const { notebookPath, input } = resolveNotebookPath(adapter, rawInput);
  const commentId = requireString(input, 'commentId', { maxLength: 200 });
  const panel = adapter.resolvePanel(notebookPath);
  const comment =
    status === 'resolved'
      ? review.resolveComment(panel, commentId)
      : review.reopenComment(panel, commentId);
  return {
    notebookPath: panel.context.path,
    comment
  };
}

export function resolveCommentOp(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown
) {
  return setCommentStatus(adapter, review, rawInput, 'resolved');
}

export function reopenCommentOp(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown
) {
  return setCommentStatus(adapter, review, rawInput, 'open');
}

export function focusCommentOp(
  adapter: NotebookAdapter,
  review: IReviewManager,
  rawInput: unknown
) {
  const { notebookPath, input } = resolveNotebookPath(adapter, rawInput);
  const commentId = requireString(input, 'commentId', { maxLength: 200 });
  const panel = adapter.resolvePanel(notebookPath);
  const comment: IReviewComment | null = review.getComment(panel, commentId);
  if (!comment) {
    return {
      notebookPath: panel.context.path,
      commentId,
      focused: false,
      comment: null
    };
  }

  const selection =
    comment.anchor.target === 'source' &&
    comment.anchor.startOffset !== undefined &&
    comment.anchor.endOffset !== undefined
      ? {
          startOffset: comment.anchor.startOffset,
          endOffset: comment.anchor.endOffset,
          editMode: false
        }
      : undefined;

  adapter.focusCell(panel, comment.anchor.cellId, selection);

  const visible = adapter.getVisibleCells(panel);
  const entry = visible.find(c => c.cellId === comment.anchor.cellId);

  return {
    notebookPath: panel.context.path,
    commentId,
    focused: true,
    cellId: comment.anchor.cellId,
    cellIndex: entry?.visibleIndex ?? null,
    anchorStatus: comment.anchor.status,
    comment
  };
}
