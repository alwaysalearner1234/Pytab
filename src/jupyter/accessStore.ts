import { ISharedCell, ISharedNotebook } from '@jupyter/ydoc';
import { PartialJSONObject } from '@lumino/coreutils';
import { LIMITS } from '../limits';
import {
  AccessLevel,
  IApprovedPatch,
  IExecutionAttribution,
  IProvenanceEntry
} from '../types';

export const WEBMCP_META_KEY = 'pytab-webmcp';
/** Metadata namespace used before the package was renamed to pytab-webmcp. */
export const LEGACY_WEBMCP_META_KEY = 'jupyterlite-webmcp';

interface INotebookAccessMeta {
  accessLevel?: AccessLevel;
}

interface ICellAccessMeta {
  accessLevel?: AccessLevel;
  provenance?: IProvenanceEntry[];
  executionAttribution?: IExecutionAttribution;
  approvedPatches?: IApprovedPatch[];
}

function isAccessLevel(value: unknown): value is AccessLevel {
  return value === 'write' || value === 'read' || value === 'none';
}

function readMetaObject(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  return {};
}

/**
 * Merges the legacy metadata namespace with the current one so notebooks
 * authored before the rename keep their access levels and comments.
 */
export function readMergedMeta(
  getMeta: (key: string) => unknown
): Record<string, unknown> {
  return {
    ...readMetaObject(getMeta(LEGACY_WEBMCP_META_KEY)),
    ...readMetaObject(getMeta(WEBMCP_META_KEY))
  };
}

export function readNotebookAccessLevel(
  sharedModel: ISharedNotebook
): AccessLevel {
  const meta = readMergedMeta(key =>
    sharedModel.getMetadata(key)
  ) as INotebookAccessMeta;
  return isAccessLevel(meta.accessLevel) ? meta.accessLevel : 'write';
}

export function writeNotebookAccessLevel(
  sharedModel: ISharedNotebook,
  level: AccessLevel
): void {
  const meta = readMetaObject(sharedModel.getMetadata(WEBMCP_META_KEY));
  meta.accessLevel = level;
  sharedModel.setMetadata(WEBMCP_META_KEY, meta as PartialJSONObject);
}

export function readCellAccessLevel(cell: ISharedCell): AccessLevel {
  const meta = readMergedMeta(key => cell.getMetadata(key)) as ICellAccessMeta;
  return isAccessLevel(meta.accessLevel) ? meta.accessLevel : 'write';
}

export function writeCellAccessLevel(
  cell: ISharedCell,
  level: AccessLevel
): void {
  const meta = readMetaObject(cell.getMetadata(WEBMCP_META_KEY));
  meta.accessLevel = level;
  cell.setMetadata(WEBMCP_META_KEY, meta as PartialJSONObject);
}

export function readCellProvenance(cell: ISharedCell): IProvenanceEntry[] {
  const meta = readMergedMeta(key => cell.getMetadata(key)) as ICellAccessMeta;
  if (!Array.isArray(meta.provenance)) {
    return [];
  }
  return meta.provenance.filter(
    entry =>
      typeof entry === 'object' &&
      entry !== null &&
      (entry.actor === 'human' || entry.actor === 'agent') &&
      typeof entry.timestamp === 'string' &&
      typeof entry.count === 'number'
  );
}

/**
 * Records an edit provenance event, coalescing consecutive edits by the same actor
 * (and same toolName if agent) so metadata remains compact in .ipynb and Yjs docs.
 */
export function appendCellProvenance(
  cell: ISharedCell,
  entry: Omit<IProvenanceEntry, 'count'>
): IProvenanceEntry[] {
  const meta = readMetaObject(cell.getMetadata(WEBMCP_META_KEY));
  const current = readCellProvenance(cell);
  const last = current[current.length - 1];

  if (last && last.actor === entry.actor && last.toolName === entry.toolName) {
    current[current.length - 1] = {
      ...last,
      timestamp: entry.timestamp,
      count: last.count + 1,
      executionCount:
        entry.executionCount !== undefined
          ? entry.executionCount
          : last.executionCount
    };
  } else {
    current.push({
      ...entry,
      count: 1
    });
  }

  const bounded =
    current.length > LIMITS.MAX_PROVENANCE_ENTRIES_PER_CELL
      ? current.slice(current.length - LIMITS.MAX_PROVENANCE_ENTRIES_PER_CELL)
      : current;

  meta.provenance = bounded;
  cell.setMetadata(WEBMCP_META_KEY, meta as PartialJSONObject);
  return bounded;
}

export function readCellExecutionAttribution(
  cell: ISharedCell
): IExecutionAttribution | null {
  const meta = readMergedMeta(key => cell.getMetadata(key)) as ICellAccessMeta;
  const attr = meta.executionAttribution;
  if (
    typeof attr === 'object' &&
    attr !== null &&
    (attr.actor === 'human' || attr.actor === 'agent') &&
    typeof attr.timestamp === 'string'
  ) {
    return attr;
  }
  return null;
}

export function writeCellExecutionAttribution(
  cell: ISharedCell,
  attribution: IExecutionAttribution
): void {
  const meta = readMetaObject(cell.getMetadata(WEBMCP_META_KEY));
  meta.executionAttribution = attribution;
  cell.setMetadata(WEBMCP_META_KEY, meta as PartialJSONObject);
}

export function readCellApprovedPatches(cell: ISharedCell): IApprovedPatch[] {
  const meta = readMergedMeta(key => cell.getMetadata(key)) as ICellAccessMeta;
  if (!Array.isArray(meta.approvedPatches)) {
    return [];
  }
  return meta.approvedPatches.filter(
    patch =>
      typeof patch === 'object' &&
      patch !== null &&
      typeof patch.proposalId === 'string' &&
      typeof patch.approvedAt === 'string'
  );
}

export function appendCellApprovedPatch(
  cell: ISharedCell,
  patch: IApprovedPatch
): IApprovedPatch[] {
  const meta = readMetaObject(cell.getMetadata(WEBMCP_META_KEY));
  const current = readCellApprovedPatches(cell);
  current.push(patch);
  const bounded =
    current.length > LIMITS.MAX_APPROVED_PATCHES_PER_CELL
      ? current.slice(current.length - LIMITS.MAX_APPROVED_PATCHES_PER_CELL)
      : current;
  meta.approvedPatches = bounded;
  cell.setMetadata(WEBMCP_META_KEY, meta as PartialJSONObject);
  return bounded;
}
