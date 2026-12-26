import { WebMCPErrorCode } from './types';

export class WebMCPError extends Error {
  readonly code: WebMCPErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: WebMCPErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'WebMCPError';
    this.code = code;
    this.details = details;
    Object.setPrototypeOf(this, WebMCPError.prototype);
  }
}

export function isWebMCPError(value: unknown): value is WebMCPError {
  return value instanceof WebMCPError;
}

export function staleCellError(
  cellId: string,
  expectedHash: string,
  actualHash: string
): WebMCPError {
  return new WebMCPError(
    'STALE_CELL',
    `Cell "${cellId}" changed since it was read (expected ${expectedHash}, live ${actualHash}). Re-read the cell before mutating.`,
    { cellId, expectedSourceHash: expectedHash, currentSourceHash: actualHash }
  );
}

export function cellNotFoundError(target: string): WebMCPError {
  return new WebMCPError(
    'CELL_NOT_FOUND',
    `Cell "${target}" was not found in the active notebook.`,
    { target }
  );
}

export function notebookNotFoundError(target: string): WebMCPError {
  return new WebMCPError(
    'NOTEBOOK_NOT_FOUND',
    `Notebook "${target}" was not found or is not available.`,
    { target }
  );
}

export function cellAccessDeniedError(cellId: string): WebMCPError {
  return new WebMCPError(
    'CELL_ACCESS_DENIED',
    `Cell "${cellId}" is marked read-only for agent edits.`,
    { cellId }
  );
}

export function notebookAccessDeniedError(path: string): WebMCPError {
  return new WebMCPError(
    'NOTEBOOK_ACCESS_DENIED',
    `Notebook "${path}" is marked read-only for agent edits.`,
    { path }
  );
}

export function kernelUnavailableError(reason: string): WebMCPError {
  return new WebMCPError('KERNEL_UNAVAILABLE', reason);
}

export function invalidArgumentError(
  argument: string,
  reason: string
): WebMCPError {
  return new WebMCPError(
    'INVALID_ARGUMENT',
    `Invalid argument "${argument}": ${reason}`,
    { argument }
  );
}

export function pathExistsError(path: string): WebMCPError {
  return new WebMCPError(
    'PATH_EXISTS',
    `A file already exists at path "${path}".`,
    { path }
  );
}

export function proposalAlreadyPendingError(cellId: string): WebMCPError {
  return new WebMCPError(
    'PROPOSAL_ALREADY_PENDING',
    `A staged proposal is already pending for cell "${cellId}". Wait for human Accept/Deny before proposing another change.`,
    { cellId }
  );
}
