import { Token } from '@lumino/coreutils';
import { ISignal } from '@lumino/signaling';
import {
  AccessLevel,
  AgentMode,
  IAccessPolicyTemplate,
  IActivityEntry,
  IApprovedPatch,
  ICellDiffRecord,
  ICellPresenceState,
  IExecutionAttribution,
  IOutputSelectionSnapshot,
  IPendingProposal,
  IProposalPayload,
  IProvenanceEntry,
  IReviewComment,
  IToolExecutionEnvelope,
  IWebMCPRegistrationState,
  ProposalResolution,
  ToolCategory,
  WebMCPErrorCode
} from './types';
import { NotebookPanel } from '@jupyterlab/notebook';
import { NotebookAdapter } from './jupyter/notebookAdapter';

export const INotebookAdapter = new Token<NotebookAdapter>(
  'pytab-webmcp:INotebookAdapter',
  'Live notebook adapter reading NotebookPanel, sharedModel, and kernel state.'
);

export interface IWebMCPRegistry {
  register(): Promise<IWebMCPRegistrationState>;
  getState(): IWebMCPRegistrationState;
  executeTool(
    name: string,
    rawArgs: unknown,
    options?: { signal?: AbortSignal }
  ): Promise<IToolExecutionEnvelope>;
  dispose(): void;
}

export const IWebMCPRegistry = new Token<IWebMCPRegistry>(
  'pytab-webmcp:IWebMCPRegistry',
  'Shim-resilient registry that owns document.modelContext tool registration.'
);

export interface IAccessManager {
  readonly changed: ISignal<IAccessManager, void>;

  getNotebookAccess(panel: NotebookPanel): AccessLevel;
  setNotebookAccess(panel: NotebookPanel, level: AccessLevel): void;

  getCellAccess(panel: NotebookPanel, cellId: string): AccessLevel;
  setCellAccess(panel: NotebookPanel, cellId: string, level: AccessLevel): void;

  getPolicyTemplates(): IAccessPolicyTemplate[];
  applyPolicyTemplate(panel: NotebookPanel, templateId: string): void;

  /**
   * Returns effective cell access for visible cells; throws NOTEBOOK_NOT_FOUND
   * or CELL_NOT_FOUND when the target has 'none' access.
   */
  assertCellReadable(panel: NotebookPanel, cellId: string): void;
  assertCellWritable(panel: NotebookPanel, cellId: string): void;
  assertNotebookReadable(panel: NotebookPanel): void;
  assertNotebookWritable(panel: NotebookPanel): void;

  getCellProvenance(panel: NotebookPanel, cellId: string): IProvenanceEntry[];
  recordAgentMutation(
    panel: NotebookPanel,
    cellId: string,
    toolName: string,
    executionCount?: number | null
  ): void;

  getCellApprovedPatches(
    panel: NotebookPanel,
    cellId: string
  ): IApprovedPatch[];
  recordApprovedPatch(
    panel: NotebookPanel,
    cellId: string,
    patch: IApprovedPatch
  ): void;

  runWithAgentScope<T>(fn: () => T): T;

  setExecutionAttribution(
    panel: NotebookPanel,
    cellId: string,
    attribution: IExecutionAttribution
  ): void;
  getExecutionAttribution(
    panel: NotebookPanel,
    cellId: string
  ): IExecutionAttribution | null;

  observePanel(panel: NotebookPanel): void;
}

export const IAccessManager = new Token<IAccessManager>(
  'pytab-webmcp:IAccessManager',
  'Manages human-only cell/notebook access levels and edit provenance.'
);

export interface IReviewManager {
  readonly changed: ISignal<IReviewManager, void>;

  listComments(
    panel: NotebookPanel,
    options?: { status?: 'open' | 'resolved' | 'all'; cellId?: string }
  ): IReviewComment[];

  getComment(panel: NotebookPanel, commentId: string): IReviewComment | null;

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
  ): IReviewComment;

  replyComment(
    panel: NotebookPanel,
    commentId: string,
    input: { body: string; author: 'human' | 'agent' }
  ): IReviewComment;

  resolveComment(panel: NotebookPanel, commentId: string): IReviewComment;
  reopenComment(panel: NotebookPanel, commentId: string): IReviewComment;
  reanchorNotebook(panel: NotebookPanel): void;
  observePanel(panel: NotebookPanel): void;
}

export const IReviewManager = new Token<IReviewManager>(
  'pytab-webmcp:IReviewManager',
  'Manages threaded review comments stored in notebook metadata.'
);

export interface IActivityLog {
  readonly changed: ISignal<IActivityLog, void>;

  getEntries(): IActivityEntry[];
  getInFlightCount(): number;
  getLastCompletedAt(): number | null;
  getCellPresence(
    notebookPath: string,
    cellId: string
  ): ICellPresenceState | null;
  getCellDiff(notebookPath: string, cellId: string): ICellDiffRecord | null;
  getRegistrationState(): IWebMCPRegistrationState;

  setRegistrationState(state: IWebMCPRegistrationState): void;
  startInvocation(input: {
    toolName: string;
    category: ToolCategory;
    notebookPath?: string;
    cellIds?: string[];
    summary: string;
  }): string;
  finishInvocation(
    id: string,
    outcome: {
      status: 'success' | 'denied' | 'error';
      errorCode?: WebMCPErrorCode | string;
      summary?: string;
      notebookPath?: string;
      cellIds?: string[];
    }
  ): void;
  recordCellDiff(record: ICellDiffRecord): void;
  clearPresenceForCell(notebookPath: string, cellId: string): void;
}

export const IActivityLog = new Token<IActivityLog>(
  'pytab-webmcp:IActivityLog',
  'In-memory bounded log of WebMCP tool invocations, timings, and cell presence.'
);

export interface IProposalManager {
  readonly changed: ISignal<IProposalManager, void>;

  getMode(): AgentMode;
  setMode(mode: AgentMode): void;

  getPendingProposals(notebookPath?: string): IPendingProposal[];
  getProposal(proposalId: string): IPendingProposal | null;
  getProposalForCell(
    notebookPath: string,
    cellId: string
  ): IPendingProposal | null;

  stageOrExecute(
    payload: IProposalPayload,
    executor: (editedSource?: string) => Promise<unknown>,
    signal?: AbortSignal
  ): Promise<ProposalResolution>;

  /** Records an inline edit made by the human before accepting a proposal. */
  updateProposalSource(proposalId: string, editedSource: string): void;
  /** Discards the inline edit and restores the agent's original proposed source. */
  revertProposalEdit(proposalId: string): void;

  acceptProposal(proposalId: string, editedSource?: string): Promise<void>;
  denyProposal(proposalId: string, reason?: string): void;

  /**
   * Auto-denies pending proposals if their target cell disappears or the notebook closes/renames.
   */
  handleCellDeleted(notebookPath: string, cellId: string): void;
  handleNotebookClosedOrRenamed(notebookPath: string, reason: string): void;
}

export const IProposalManager = new Token<IProposalManager>(
  'pytab-webmcp:IProposalManager',
  'Manages Direct/Propose mode and inline staged tool proposals.'
);

export interface IOutputSelectionManager {
  readonly changed: ISignal<IOutputSelectionManager, void>;

  getLatestSelection(): IOutputSelectionSnapshot | null;
  setSelection(snapshot: IOutputSelectionSnapshot | null): void;
  markSharedWithAgent(): IOutputSelectionSnapshot | null;
  attachToNotebook(panel: NotebookPanel): void;
}

export const IOutputSelectionManager = new Token<IOutputSelectionManager>(
  'pytab-webmcp:IOutputSelectionManager',
  'Captures rendered output selections with replacement fingerprints and handoff chip.'
);
