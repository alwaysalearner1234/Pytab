import { ISharedNotebook } from '@jupyter/ydoc';
import { PartialJSONObject } from '@lumino/coreutils';
import { IReviewComment } from '../types';
import { readMergedMeta, WEBMCP_META_KEY } from './accessStore';

function readMetaObject(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return {};
}

export function readNotebookComments(
  sharedModel: ISharedNotebook
): IReviewComment[] {
  const meta = readMergedMeta(key => sharedModel.getMetadata(key));
  if (!Array.isArray(meta.comments)) {
    return [];
  }
  return (meta.comments as IReviewComment[]).filter(
    c =>
      typeof c === 'object' &&
      c !== null &&
      typeof c.id === 'string' &&
      typeof c.body === 'string' &&
      typeof c.anchor === 'object' &&
      c.anchor !== null
  );
}

export function writeNotebookComments(
  sharedModel: ISharedNotebook,
  comments: IReviewComment[]
): void {
  const meta = readMetaObject(sharedModel.getMetadata(WEBMCP_META_KEY));
  meta.comments = comments;
  sharedModel.setMetadata(WEBMCP_META_KEY, meta as PartialJSONObject);
}
