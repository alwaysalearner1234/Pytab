import { Signal } from '@lumino/signaling';
import { LIMITS } from '../limits';
import { IActivityLog } from '../tokens';
import {
  IActivityEntry,
  ICellDiffRecord,
  ICellPresenceState,
  IWebMCPRegistrationState,
  ToolCategory,
  WebMCPErrorCode
} from '../types';

export class ActivityLog implements IActivityLog {
  readonly changed: Signal<IActivityLog, void> = new Signal<IActivityLog, void>(
    this
  );

  private readonly _entries: IActivityEntry[] = [];
  private readonly _cellPresence = new Map<string, ICellPresenceState>();
  private readonly _cellDiffs = new Map<string, ICellDiffRecord>();
  private _inFlightCount = 0;
  private _lastCompletedAt: number | null = null;
  private _nextSeq = 1;
  private _registrationState: IWebMCPRegistrationState = {
    status: 'unavailable',
    registeredTools: []
  };

  private _cellKey(notebookPath: string, cellId: string): string {
    return `${notebookPath}::${cellId}`;
  }

  getEntries(): IActivityEntry[] {
    return [...this._entries];
  }

  getInFlightCount(): number {
    return this._inFlightCount;
  }

  getLastCompletedAt(): number | null {
    return this._lastCompletedAt;
  }

  getCellPresence(
    notebookPath: string,
    cellId: string
  ): ICellPresenceState | null {
    return this._cellPresence.get(this._cellKey(notebookPath, cellId)) ?? null;
  }

  getCellDiff(notebookPath: string, cellId: string): ICellDiffRecord | null {
    return this._cellDiffs.get(this._cellKey(notebookPath, cellId)) ?? null;
  }

  getRegistrationState(): IWebMCPRegistrationState {
    return {
      ...this._registrationState,
      registeredTools: [...this._registrationState.registeredTools]
    };
  }

  setRegistrationState(state: IWebMCPRegistrationState): void {
    this._registrationState = {
      ...state,
      registeredTools: [...state.registeredTools]
    };
    this.changed.emit(undefined);
  }

  startInvocation(input: {
    toolName: string;
    category: ToolCategory;
    notebookPath?: string;
    cellIds?: string[];
    summary: string;
  }): string {
    const id = `act_${Date.now().toString(36)}_${this._nextSeq++}`;
    const now = Date.now();
    this._inFlightCount++;

    const entry: IActivityEntry = {
      id,
      toolName: input.toolName,
      category: input.category,
      startedAt: now,
      status: 'in_flight',
      notebookPath: input.notebookPath,
      cellIds: input.cellIds,
      summary: input.summary
    };
    this._entries.unshift(entry);
    if (this._entries.length > LIMITS.MAX_ACTIVITY_LOG_ENTRIES) {
      this._entries.length = LIMITS.MAX_ACTIVITY_LOG_ENTRIES;
    }

    if (input.notebookPath && input.cellIds) {
      const badgeLabel =
        input.category === 'read'
          ? 'Reading…'
          : input.category === 'write'
            ? 'Applying…'
            : input.category === 'run'
              ? 'Running…'
              : 'Focusing…';

      for (const cellId of input.cellIds) {
        this._cellPresence.set(this._cellKey(input.notebookPath, cellId), {
          notebookPath: input.notebookPath,
          cellId,
          category: input.category,
          status: 'in_flight',
          badgeLabel,
          toolName: input.toolName,
          updatedAt: now
        });
      }
    }

    this.changed.emit(undefined);
    return id;
  }

  finishInvocation(
    id: string,
    outcome: {
      status: 'success' | 'denied' | 'error';
      errorCode?: WebMCPErrorCode | string;
      summary?: string;
      notebookPath?: string;
      cellIds?: string[];
    }
  ): void {
    const now = Date.now();
    if (this._inFlightCount > 0) {
      this._inFlightCount--;
    }
    this._lastCompletedAt = now;

    const entry = this._entries.find(e => e.id === id);
    const durationMs = entry ? Math.max(0, now - entry.startedAt) : 0;

    if (entry) {
      entry.finishedAt = now;
      entry.durationMs = durationMs;
      entry.status = outcome.status;
      entry.errorCode = outcome.errorCode;
      if (outcome.summary) {
        entry.summary = outcome.summary;
      }
      if (outcome.notebookPath) {
        entry.notebookPath = outcome.notebookPath;
      }
      if (outcome.cellIds) {
        entry.cellIds = outcome.cellIds;
      }
    }

    const nbPath = outcome.notebookPath ?? entry?.notebookPath;
    const cells = outcome.cellIds ?? entry?.cellIds;
    if (nbPath && cells && entry) {
      for (const cellId of cells) {
        this._cellPresence.set(this._cellKey(nbPath, cellId), {
          notebookPath: nbPath,
          cellId,
          category: entry.category,
          status: outcome.status === 'success' ? 'done' : 'failed',
          badgeLabel:
            outcome.status === 'success'
              ? 'Done'
              : outcome.status === 'denied'
                ? 'Denied'
                : 'Failed',
          toolName: entry.toolName,
          durationMs,
          errorCode: outcome.errorCode as WebMCPErrorCode | undefined,
          updatedAt: now
        });
      }
    }

    this.changed.emit(undefined);
  }

  recordCellDiff(record: ICellDiffRecord): void {
    this._cellDiffs.set(
      this._cellKey(record.notebookPath, record.cellId),
      record
    );
    this.changed.emit(undefined);
  }

  clearPresenceForCell(notebookPath: string, cellId: string): void {
    if (this._cellPresence.delete(this._cellKey(notebookPath, cellId))) {
      this.changed.emit(undefined);
    }
  }
}
