import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IDocumentManager } from '@jupyterlab/docmanager';
import { INotebookTracker, NotebookPanel } from '@jupyterlab/notebook';
import { IStatusBar } from '@jupyterlab/statusbar';
import { NotebookAdapter } from '../jupyter/notebookAdapter';
import { focusCommentOp } from '../operations/reviewOps';
import {
  IAccessManager,
  IActivityLog,
  IOutputSelectionManager,
  IProposalManager,
  IReviewManager
} from '../tokens';
import { AgentPanel } from '../ui/agentPanel';
import { CellDecorations } from '../ui/cellDecorations';
import { WebMCPStatusBarItem } from '../ui/statusBarItem';

const PANEL_ID = 'pytab-webmcp-agent-panel';

/**
 * Right-sidebar Agent panel, inline cell decorations, and the status bar item.
 * All of these keep working when WebMCP is unavailable.
 */
const panelPlugin: JupyterFrontEndPlugin<void> = {
  id: 'pytab-webmcp:panel',
  description:
    'Right-sidebar Agent panel (Activity, Comments, Access), presence badges, inline banners, and status bar.',
  autoStart: true,
  requires: [
    IDocumentManager,
    INotebookTracker,
    IAccessManager,
    IActivityLog,
    IProposalManager,
    IReviewManager,
    IOutputSelectionManager
  ],
  optional: [IStatusBar],
  activate: (
    app: JupyterFrontEnd,
    docManager: IDocumentManager,
    tracker: INotebookTracker,
    access: IAccessManager,
    activity: IActivityLog,
    proposals: IProposalManager,
    review: IReviewManager,
    outputSelection: IOutputSelectionManager,
    statusBar: IStatusBar | null
  ): void => {
    const adapter = new NotebookAdapter(app, tracker, docManager, access);

    const focusComment = (panel: NotebookPanel, commentId: string): void => {
      try {
        focusCommentOp(adapter, review, {
          notebookPath: panel.context.path,
          commentId
        });
      } catch {
        // The comment or cell may have been removed by another participant.
      }
    };

    const agentPanel = new AgentPanel({
      adapter,
      access,
      activity,
      proposals,
      review,
      onFocusComment: focusComment
    });
    agentPanel.id = PANEL_ID;
    app.shell.add(agentPanel, 'right', { rank: 600 });

    const decorations = new CellDecorations({
      adapter,
      access,
      activity,
      proposals,
      review,
      onFocusComment: focusComment
    });

    const attach = (): void => {
      const panel = tracker.currentWidget;
      if (panel) {
        decorations.attach(panel);
      }
    };
    tracker.currentChanged.connect(attach);
    tracker.forEach(panel => decorations.attach(panel));
    attach();

    app.commands.addCommand('pytab-webmcp:open-panel', {
      label: 'Open PyTab Agent Panel',
      execute: () => {
        void app.shell.activateById(agentPanel.id);
      }
    });
    app.commands.addCommand('pytab-webmcp:capture-output-selection', {
      label: 'Capture Output Selection for Agent',
      isEnabled: () => outputSelection.getLatestSelection() !== null,
      execute: () => {
        const snapshot = outputSelection.markSharedWithAgent();
        if (!snapshot) {
          return;
        }
        void navigator.clipboard
          ?.writeText(snapshot.text)
          .catch(() => undefined);
      }
    });

    if (statusBar) {
      const item = new WebMCPStatusBarItem(
        activity,
        () => 'document.modelContext'
      );
      statusBar.registerStatusItem('pytab-webmcp-status', {
        item,
        align: 'right',
        rank: 100
      });
    }
  }
};

export default panelPlugin;
