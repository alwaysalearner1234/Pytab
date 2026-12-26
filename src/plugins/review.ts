import { JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker } from '@jupyterlab/notebook';
import { ReviewManager } from '../services/reviewManager';
import { IAccessManager, IReviewManager } from '../tokens';

/**
 * Threaded review comments stored in `.ipynb` metadata with text/output
 * re-anchoring. Works with or without WebMCP.
 */
const reviewPlugin: JupyterFrontEndPlugin<IReviewManager> = {
  id: 'pytab-webmcp:review',
  description:
    'Threaded review comments in notebook metadata, cell markers, and text/output re-anchoring.',
  autoStart: true,
  provides: IReviewManager,
  requires: [INotebookTracker, IAccessManager],
  activate: (
    _app,
    tracker: INotebookTracker,
    access: IAccessManager
  ): IReviewManager => {
    const manager = new ReviewManager(access);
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

export default reviewPlugin;
