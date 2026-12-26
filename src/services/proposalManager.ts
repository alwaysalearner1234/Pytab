import { Signal } from '@lumino/signaling';
import { proposalAlreadyPendingError } from '../errors';
import { IProposalManager } from '../tokens';
import {
  AgentMode,
  IPendingProposal,
  IProposalPayload,
  ProposalResolution
} from '../types';

interface IInternalProposal {
  proposal: IPendingProposal;
  executor: (editedSource?: string) => Promise<unknown>;
  resolve: (resolution: ProposalResolution) => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  abortListener?: () => void;
  settled: boolean;
}

export class ProposalManager implements IProposalManager {
  readonly changed: Signal<IProposalManager, void> = new Signal<
    IProposalManager,
    void
  >(this);

  private _mode: AgentMode = 'direct';
  private readonly _pending = new Map<string, IInternalProposal>();
  private _seq = 1;

  getMode(): AgentMode {
    return this._mode;
  }

  setMode(mode: AgentMode): void {
    if (this._mode === mode) {
      return;
    }
    this._mode = mode;
    this.changed.emit(undefined);
  }

  getPendingProposals(notebookPath?: string): IPendingProposal[] {
    const list: IPendingProposal[] = [];
    for (const item of this._pending.values()) {
      if (
        !notebookPath ||
        item.proposal.payload.notebookPath === notebookPath
      ) {
        list.push(item.proposal);
      }
    }
    return list;
  }

  getProposal(proposalId: string): IPendingProposal | null {
    return this._pending.get(proposalId)?.proposal ?? null;
  }

  updateProposalSource(proposalId: string, editedSource: string): void {
    const entry = this._pending.get(proposalId);
    if (!entry || entry.settled) {
      return;
    }
    entry.proposal.editedSource = editedSource;
    this.changed.emit(undefined);
  }

  revertProposalEdit(proposalId: string): void {
    const entry = this._pending.get(proposalId);
    if (!entry || entry.settled) {
      return;
    }
    delete entry.proposal.editedSource;
    this.changed.emit(undefined);
  }

  getProposalForCell(
    notebookPath: string,
    cellId: string
  ): IPendingProposal | null {
    for (const item of this._pending.values()) {
      const p = item.proposal.payload;
      if (
        p.notebookPath === notebookPath &&
        (p.targetCellIds.includes(cellId) || p.anchorCellId === cellId)
      ) {
        return item.proposal;
      }
    }
    return null;
  }

  async stageOrExecute(
    payload: IProposalPayload,
    executor: (editedSource?: string) => Promise<unknown>,
    signal?: AbortSignal
  ): Promise<ProposalResolution> {
    if (signal?.aborted) {
      return {
        status: 'denied',
        code: 'PROPOSAL_DENIED',
        reason: 'Tool invocation was aborted before execution.'
      };
    }

    if (this._mode === 'direct') {
      const result = await executor();
      return {
        status: 'accepted',
        result
      };
    }

    // Enforce at most one pending proposal per target cell
    for (const cellId of payload.targetCellIds) {
      const existing = this.getProposalForCell(payload.notebookPath, cellId);
      if (existing) {
        throw proposalAlreadyPendingError(cellId);
      }
    }
    if (payload.targetCellIds.length === 0 && payload.anchorCellId) {
      const existing = this.getProposalForCell(
        payload.notebookPath,
        payload.anchorCellId
      );
      if (existing) {
        throw proposalAlreadyPendingError(payload.anchorCellId);
      }
    }

    const id = `prop_${Date.now().toString(36)}_${this._seq++}`;
    const proposal: IPendingProposal = {
      id,
      payload,
      createdAt: new Date().toISOString()
    };

    return new Promise<ProposalResolution>((resolve, reject) => {
      const entry: IInternalProposal = {
        proposal,
        executor,
        resolve,
        reject,
        signal,
        settled: false
      };

      if (signal) {
        const onAbort = (): void => {
          this._settleDenied(
            id,
            'Proposal canceled because the tool call AbortSignal aborted.'
          );
        };
        entry.abortListener = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }

      this._pending.set(id, entry);
      this.changed.emit(undefined);
    });
  }

  async acceptProposal(
    proposalId: string,
    editedSource?: string
  ): Promise<void> {
    const entry = this._pending.get(proposalId);
    if (!entry || entry.settled) {
      return;
    }
    entry.settled = true;
    this._cleanupEntry(proposalId, entry);

    try {
      const finalSource =
        editedSource !== undefined ? editedSource : entry.proposal.editedSource;
      const result = await entry.executor(finalSource);
      entry.resolve({
        status: 'accepted',
        result,
        editedSource: finalSource,
        proposalId: entry.proposal.id
      });
    } catch (err) {
      entry.reject(err);
    } finally {
      this.changed.emit(undefined);
    }
  }

  denyProposal(proposalId: string, reason?: string): void {
    const cleanReason =
      reason && reason.trim().length > 0
        ? reason.trim()
        : 'User denied the proposed change.';
    this._settleDenied(proposalId, cleanReason);
  }

  handleCellDeleted(notebookPath: string, cellId: string): void {
    for (const [id, entry] of Array.from(this._pending.entries())) {
      const p = entry.proposal.payload;
      if (p.notebookPath !== notebookPath) {
        continue;
      }
      if (p.targetCellIds.includes(cellId)) {
        this._settleDenied(
          id,
          `Target cell "${cellId}" was deleted before proposal resolution.`
        );
      } else if (p.kind === 'insert_cell' && p.anchorCellId === cellId) {
        // Detach anchor so insert falls back to its last known index rather than hanging
        p.anchorCellId = null;
        this.changed.emit(undefined);
      }
    }
  }

  handleNotebookClosedOrRenamed(notebookPath: string, reason: string): void {
    for (const [id, entry] of Array.from(this._pending.entries())) {
      if (entry.proposal.payload.notebookPath === notebookPath) {
        this._settleDenied(id, reason);
      }
    }
  }

  private _settleDenied(proposalId: string, reason: string): void {
    const entry = this._pending.get(proposalId);
    if (!entry || entry.settled) {
      return;
    }
    entry.settled = true;
    this._cleanupEntry(proposalId, entry);
    entry.resolve({
      status: 'denied',
      code: 'PROPOSAL_DENIED',
      reason
    });
    this.changed.emit(undefined);
  }

  private _cleanupEntry(id: string, entry: IInternalProposal): void {
    this._pending.delete(id);
    if (entry.signal && entry.abortListener) {
      entry.signal.removeEventListener('abort', entry.abortListener);
    }
  }
}
