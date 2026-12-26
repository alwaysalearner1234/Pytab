import { JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker } from '@jupyterlab/notebook';
import { OutputSelectionManager } from '../services/outputSelectionManager';
import { IAccessManager, IOutputSelectionManager } from '../tokens';

/**
 * Captures rendered output selections with replacement fingerprints and shows
 * the "Ask about this output" handoff chip. Also provides the fallback path
 * for shims without live `focus.textSelection` hooks.
 */
const outputSelectionPlugin: JupyterFrontEndPlugin<IOutputSelectionManager> = {
  id: 'pytab-webmcp:output-selection',
  description:
    'Rendered output-selection capture with replacement fingerprints and the "Ask about this output" chip.',
  autoStart: true,
  provides: IOutputSelectionManager,
  requires: [INotebookTracker, IAccessManager],
  activate: (
    _app,
    tracker: INotebookTracker,
    access: IAccessManager
  ): IOutputSelectionManager => {
    const manager = new OutputSelectionManager(access);
    const attach = (): void => {
      const panel = tracker.currentWidget;
      if (panel) {
        manager.attachToNotebook(panel);
      }
    };
    tracker.currentChanged.connect(attach);
    tracker.forEach(panel => manager.attachToNotebook(panel));
    attach();
    return manager;
  }
};

export default outputSelectionPlugin;
