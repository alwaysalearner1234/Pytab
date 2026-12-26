import { JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { ProposalManager } from '../services/proposalManager';
import { IProposalManager } from '../tokens';

interface IPanelWatch {
  path: string;
  cellIds: Set<string>;
}

/**
 * Direct/Propose mode plus the unified Promise-pause queue. Pending proposals
 * are auto-denied when their target cell disappears or the notebook closes or
 * is renamed, so agent Promises never hang.
 */
const proposePlugin: JupyterFrontEndPlugin<IProposalManager> = {
  id: 'pytab-webmcp:propose',
  description:
    'Human-only Direct/Propose toggle and inline staged proposals for update, insert, delete, and run.',
  autoStart: true,
  provides: IProposalManager,
  requires: [INotebookTracker],
  activate: (_app, tracker: INotebookTracker): IProposalManager => {
    const manager = new ProposalManager();
    const watched = new WeakMap<NotebookPanel, IPanelWatch>();

    const watch = (panel: NotebookPanel): void => {
      if (watched.has(panel)) {
        return;
      }
      const record: IPanelWatch = {
        path: panel.context.path,
        cellIds: new Set()
      };
      watched.set(panel, record);

      const syncCells = (): void => {
        const shared = panel.model?.sharedModel;
        if (!shared) {
          return;
        }
        const next = new Set(shared.cells.map(cell => cell.getId()));
        for (const cellId of record.cellIds) {
          if (!next.has(cellId)) {
            manager.handleCellDeleted(record.path, cellId);
          }
        }
        record.cellIds = next;
      };

      void panel.context.ready.then(() => {
        syncCells();
        panel.model?.sharedModel.changed.connect(syncCells);
      });

      panel.context.pathChanged.connect((_sender, nextPath) => {
        if (nextPath !== record.path) {
          manager.handleNotebookClosedOrRenamed(
            record.path,
            `Notebook was renamed from "${record.path}" to "${nextPath}" before the proposal was resolved.`
          );
          record.path = nextPath;
          record.cellIds = new Set();
          syncCells();
        }
      });

      panel.disposed.connect(() => {
        manager.handleNotebookClosedOrRenamed(
          record.path,
          `Notebook "${record.path}" was closed before the proposal was resolved.`
        );
      });
    };

    tracker.currentChanged.connect(() => {
      const panel = tracker.currentWidget;
      if (panel) {
        watch(panel);
      }
    });
    tracker.forEach(watch);

    return manager;
  }
};

export default proposePlugin;
