import { ICommentAnchor } from '../types';

/**
 * Re-anchors a comment anchor against the latest cell source or serialized output text.
 * Attempts exact offset match first, then exact substring search, then normalized whitespace match,
 * and marks the anchor 'orphaned' if the quoted text is no longer present.
 */
export function reanchorTextAnchor(
  anchor: ICommentAnchor,
  liveText: string
): ICommentAnchor {
  if (!anchor.quote) {
    return {
      ...anchor,
      status: liveText.length > 0 ? 'anchored' : 'orphaned'
    };
  }

  if (
    anchor.startOffset !== undefined &&
    anchor.endOffset !== undefined &&
    anchor.startOffset >= 0 &&
    anchor.endOffset <= liveText.length &&
    liveText.slice(anchor.startOffset, anchor.endOffset) === anchor.quote
  ) {
    return {
      ...anchor,
      status: 'anchored'
    };
  }

  const exactIdx = liveText.indexOf(anchor.quote);
  if (exactIdx !== -1) {
    const moved =
      anchor.startOffset !== undefined && exactIdx !== anchor.startOffset;
    return {
      ...anchor,
      startOffset: exactIdx,
      endOffset: exactIdx + anchor.quote.length,
      status: moved ? 'reanchored' : 'anchored'
    };
  }

  const normalizedQuote = anchor.quote.trim();
  if (normalizedQuote.length >= 3) {
    const trimmedIdx = liveText.indexOf(normalizedQuote);
    if (trimmedIdx !== -1) {
      return {
        ...anchor,
        quote: normalizedQuote,
        startOffset: trimmedIdx,
        endOffset: trimmedIdx + normalizedQuote.length,
        status: 'reanchored'
      };
    }
  }

  return {
    ...anchor,
    status: 'orphaned'
  };
}
