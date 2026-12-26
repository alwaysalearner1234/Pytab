import { WebMCPError } from '../../src/errors';
import { reanchorTextAnchor } from '../../src/jupyter/reanchor';
import { AccessManager } from '../../src/services/accessManager';
import { ReviewManager } from '../../src/services/reviewManager';
import { ICommentAnchor } from '../../src/types';
import { createFakeNotebook, createFakePanel } from '../helpers/mockNotebook';

function anchor(overrides: Partial<ICommentAnchor> = {}): ICommentAnchor {
  return {
    cellId: 'cell-1',
    target: 'source',
    quote: 'value = 1',
    startOffset: 0,
    endOffset: 9,
    status: 'anchored',
    ...overrides
  };
}

describe('comment re-anchoring', () => {
  it('keeps exact offsets anchored', () => {
    const result = reanchorTextAnchor(anchor(), 'value = 1\nprint(value)');
    expect(result.status).toBe('anchored');
    expect(result.startOffset).toBe(0);
  });

  it('re-anchors when the quote moved', () => {
    const result = reanchorTextAnchor(anchor(), 'x = 0\nvalue = 1');
    expect(result.status).toBe('reanchored');
    expect(result.startOffset).toBe(6);
  });

  it('matches trimmed quotes', () => {
    const result = reanchorTextAnchor(
      anchor({ quote: '  value = 1  ' }),
      'x\nvalue = 1\n'
    );
    expect(result.status).toBe('reanchored');
    expect(result.quote).toBe('value = 1');
  });

  it('marks the anchor orphaned when the quote disappears', () => {
    const result = reanchorTextAnchor(anchor(), 'totally different');
    expect(result.status).toBe('orphaned');
  });
});

describe('ReviewManager', () => {
  function setup() {
    const shared = createFakeNotebook(['value = 1\nprint(value)']);
    const panel = createFakePanel('demo.ipynb', shared);
    const access = new AccessManager();
    const review = new ReviewManager(access);
    const cellId = shared.cells[0].getId();
    return { shared, panel, access, review, cellId };
  }

  it('creates, lists, replies to, and resolves comments', () => {
    const { panel, review, cellId } = setup();

    const comment = review.createComment(panel as never, {
      cellId,
      target: 'source',
      startOffset: 0,
      endOffset: 9,
      body: 'Why 1?',
      author: 'agent'
    });
    expect(comment.anchor.quote).toBe('value = 1');
    expect(comment.author).toBe('agent');

    expect(
      review.listComments(panel as never, { status: 'open' })
    ).toHaveLength(1);

    const replied = review.replyComment(panel as never, comment.id, {
      body: 'Because.',
      author: 'human'
    });
    expect(replied.replies).toHaveLength(1);

    const resolved = review.resolveComment(panel as never, comment.id);
    expect(resolved.status).toBe('resolved');
    expect(
      review.listComments(panel as never, { status: 'open' })
    ).toHaveLength(0);
    expect(
      review.listComments(panel as never, { status: 'resolved' })
    ).toHaveLength(1);

    expect(review.reopenComment(panel as never, comment.id).status).toBe(
      'open'
    );
  });

  it('hides comments on cells the human marked hidden', () => {
    const { panel, review, access, cellId } = setup();

    const comment = review.createComment(panel as never, {
      cellId,
      target: 'source',
      body: 'Note',
      author: 'human'
    });

    access.setCellAccess(panel as never, cellId, 'none');
    expect(review.listComments(panel as never, { status: 'all' })).toHaveLength(
      0
    );
    expect(review.getComment(panel as never, comment.id)).toBeNull();
  });

  it('rejects agent comments on read-only notebooks', () => {
    const { panel, review, access, cellId } = setup();
    access.setNotebookAccess(panel as never, 'read');

    expect(() =>
      review.createComment(panel as never, {
        cellId,
        target: 'source',
        body: 'Blocked',
        author: 'agent'
      })
    ).toThrow(WebMCPError);
  });

  it('re-anchors comments when the cell source changes', () => {
    const { shared, panel, review, cellId } = setup();
    const comment = review.createComment(panel as never, {
      cellId,
      target: 'source',
      startOffset: 0,
      endOffset: 9,
      body: 'Anchor me',
      author: 'human'
    });

    shared.cells[0].setSource('x = 0\nvalue = 1\nprint(value)');
    review.reanchorNotebook(panel as never);

    const updated = review.getComment(panel as never, comment.id);
    expect(updated?.anchor.status).toBe('reanchored');
    expect(updated?.anchor.startOffset).toBe(6);
  });
});
