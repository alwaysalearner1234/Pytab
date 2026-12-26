import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IDocumentManager } from '@jupyterlab/docmanager';
import { INotebookTracker } from '@jupyterlab/notebook';
import { NotebookAdapter } from '../jupyter/notebookAdapter';
import {
  IAccessManager,
  IActivityLog,
  IOutputSelectionManager,
  IProposalManager,
  IReviewManager,
  IWebMCPRegistry
} from '../tokens';
import { WebMCPRegistry } from '../webmcp/register';
import { createToolDefinitions } from '../webmcp/toolDefinitions';

/**
 * The only plugin that touches `document.modelContext`. When registration is
 * unavailable or throws, the other six plugins continue normally.
 */
const toolsPlugin: JupyterFrontEndPlugin<IWebMCPRegistry> = {
  id: 'pytab-webmcp:tools',
  description:
    'Registers the 22 WebMCP notebook tools via document.modelContext.registerTool().',
  autoStart: true,
  provides: IWebMCPRegistry,
  requires: [
    IDocumentManager,
    INotebookTracker,
    IAccessManager,
    IActivityLog,
    IProposalManager,
    IReviewManager,
    IOutputSelectionManager
  ],
  activate: async (
    app: JupyterFrontEnd,
    docManager: IDocumentManager,
    tracker: INotebookTracker,
    access: IAccessManager,
    activity: IActivityLog,
    proposals: IProposalManager,
    review: IReviewManager,
    outputSelection: IOutputSelectionManager
  ): Promise<IWebMCPRegistry> => {
    const adapter = new NotebookAdapter(app, tracker, docManager, access);
    const tools = createToolDefinitions({
      adapter,
      access,
      activity,
      proposals,
      review,
      outputSelection
    });
    const registry = new WebMCPRegistry({ activity, tools });
    await registry.register();
    void app;
    return registry;
  }
};

export default toolsPlugin;
