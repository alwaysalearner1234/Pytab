import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { INotebookTracker } from '@jupyterlab/notebook';
import { AccessManager } from '../services/accessManager';
import { IAccessManager } from '../tokens';

/**
 * Human-only access control. Runs without WebMCP so permissions, provenance,
 * and approved patches stay available in every browser.
 */
const accessPlugin: JupyterFrontEndPlugin<IAccessManager> = {
  id: 'pytab-webmcp:access',
  description:
    'Per-cell and per-notebook write/read/none access levels, policy templates, and edit provenance.',
  autoStart: true,
  provides: IAccessManager,
  requires: [INotebookTracker],
  activate: (
    _app: JupyterFrontEnd,
    tracker: INotebookTracker
  ): IAccessManager => {
    const manager = new AccessManager();
    const observe = (): void => {
      const panel = tracker.currentWidget;
      if (panel) {
        manager.observePanel(panel);
      }
    };
    tracker.currentChanged.connect(observe);
    tracker.forEach(panel => manager.observePanel(panel));
    observe();
    return manager;
  }
};

export default accessPlugin;
