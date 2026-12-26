export type AccessLevel = 'write' | 'read' | 'none';

export type AgentMode = 'direct' | 'propose';

export type WebMCPErrorCode =
  | 'STALE_CELL'
  | 'CELL_NOT_FOUND'
  | 'NOTEBOOK_NOT_FOUND'
  | 'CELL_ACCESS_DENIED'
  | 'NOTEBOOK_ACCESS_DENIED'
  | 'KERNEL_UNAVAILABLE'
  | 'INVALID_ARGUMENT'
  | 'PATH_EXISTS'
  | 'PROPOSAL_ALREADY_PENDING'
  | 'PROPOSAL_DENIED';

export type CellType = 'code' | 'markdown' | 'raw';

export type ToolCategory = 'read' | 'write' | 'run' | 'focus';

export type ActorKind = 'human' | 'agent';

export interface IProvenanceEntry {
  actor: ActorKind;
  timestamp: string;
  count: number;
  toolName?: string;
  executionCount?: number | null;
}

export interface IExecutionAttribution {
  actor: ActorKind;
  timestamp: string;
  executionCount: number | null;
}

export interface IAccessPolicyTemplate {
  id: string;
  label: string;
  description: string;
  notebookLevel: AccessLevel;
  cellLevel: AccessLevel;
}

export interface IApprovedPatch {
  proposalId: string;
  kind: ProposalKind;
  toolName: string;
  cellIds: string[];
  approvedAt: string;
  edited: boolean;
  previousSourceHash?: string;
  appliedSourceHash?: string;
  executionCount?: number | null;
}

export interface ITextSelectionSnapshot {
  text: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
}

export interface ICellInfo {
  cellId: string;
  cellIndex: number;
  cellType: CellType;
  source: string;
  sourceHash: string;
  executionCount: number | null;
  outputs: ISerializedOutput[];
  accessLevel: Exclude<AccessLevel, 'none'>;
  truncated?: boolean;
}

export interface ISerializedOutput {
  outputType: string;
  text: string;
  mimeTypes: string[];
  truncated?: boolean;
}

export interface ICommentAnchor {
  cellId: string;
  target: 'source' | 'output';
  quote: string;
  startOffset?: number;
  endOffset?: number;
  status: 'anchored' | 'reanchored' | 'orphaned';
}

export interface ICommentReply {
  id: string;
  author: ActorKind;
  authorLabel: string;
  body: string;
  createdAt: string;
}

export interface IReviewComment {
  id: string;
  notebookPath: string;
  anchor: ICommentAnchor;
  author: ActorKind;
  authorLabel: string;
  body: string;
  status: 'open' | 'resolved';
  createdAt: string;
  updatedAt: string;
  replies: ICommentReply[];
}

export type ProposalKind =
  'update_cell' | 'insert_cell' | 'delete_cell' | 'run_cells';

export interface IProposalPayload {
  kind: ProposalKind;
  notebookPath: string;
  /** Target cell IDs for update_cell, delete_cell, run_cells. */
  targetCellIds: string[];
  /** Primary display cell ID (or anchor cell ID for insert_cell). */
  anchorCellId: string | null;
  /** Relative placement for insert_cell when anchorCellId exists. */
  insertPlacement?: 'before' | 'after' | 'index';
  insertIndex?: number;
  cellType?: CellType;
  previousSource?: string;
  proposedSource?: string;
  expectedSourceHash?: string;
  toolName: string;
  summary: string;
}

export interface IPendingProposal {
  id: string;
  payload: IProposalPayload;
  createdAt: string;
  editedSource?: string;
}

export type ProposalResolution =
  | {
      status: 'accepted';
      result: unknown;
      editedSource?: string;
      proposalId?: string;
    }
  | {
      status: 'denied';
      code: 'PROPOSAL_DENIED';
      reason: string;
    };

export interface ICellPresenceState {
  notebookPath: string;
  cellId: string;
  category: ToolCategory;
  status: 'in_flight' | 'done' | 'failed';
  badgeLabel: string;
  toolName: string;
  durationMs?: number;
  errorCode?: WebMCPErrorCode;
  updatedAt: number;
}

export interface ICellDiffRecord {
  notebookPath: string;
  cellId: string;
  beforeSource: string;
  afterSource: string;
  addedLines: number;
  removedLines: number;
  timestamp: string;
}

export interface IActivityEntry {
  id: string;
  toolName: string;
  category: ToolCategory;
  startedAt: number;
  finishedAt?: number;
  durationMs?: number;
  status: 'in_flight' | 'success' | 'denied' | 'error';
  errorCode?: WebMCPErrorCode | string;
  notebookPath?: string;
  cellIds?: string[];
  summary: string;
}

export type WebMCPTransportStatus = 'ready' | 'unavailable' | 'error';

export interface IWebMCPRegistrationState {
  status: WebMCPTransportStatus;
  errorReason?: string;
  registeredTools: Array<{
    name: string;
    description: string;
    readOnlyHint: boolean;
    untrustedContentHint: boolean;
  }>;
}

export interface IOutputSelectionSnapshot {
  notebookPath: string;
  cellId: string;
  cellIndex: number;
  text: string;
  fingerprint: string;
  capturedAt: string;
  sharedWithAgent: boolean;
  sharedAt?: string;
}

export interface IToolExecutionEnvelope<T = unknown> {
  content: Array<{ type: 'text'; text: string }>;
  structuredContent: T;
  isError: boolean;
}

export interface IProposalDeniedResult {
  status: 'denied';
  code: 'PROPOSAL_DENIED';
  reason: string;
}

export function isProposalDeniedResult(
  value: unknown
): value is IProposalDeniedResult {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Partial<IProposalDeniedResult>;
  return candidate.status === 'denied' && candidate.code === 'PROPOSAL_DENIED';
}
