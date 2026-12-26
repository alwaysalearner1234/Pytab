import { JupyterFrontEndPlugin } from '@jupyterlab/application';
import accessPlugin from './plugins/access';
import activityPlugin from './plugins/activity';
import outputSelectionPlugin from './plugins/outputSelection';
import panelPlugin from './plugins/panel';
import proposePlugin from './plugins/propose';
import reviewPlugin from './plugins/review';
import toolsPlugin from './plugins/tools';

export { AccessManager, POLICY_TEMPLATES } from './services/accessManager';
export { ActivityLog } from './services/activityLog';
export { OutputSelectionManager } from './services/outputSelectionManager';
export { ProposalManager } from './services/proposalManager';
export { ReviewManager } from './services/reviewManager';
export { NotebookAdapter } from './jupyter/notebookAdapter';
export { WebMCPRegistry } from './webmcp/register';
export { createToolDefinitions } from './webmcp/toolDefinitions';
export {
  normalizeArguments,
  normalizeToolResult,
  detectTransport,
  getModelContext
} from './webmcp/normalize';
export {
  boundJson,
  deniedResult,
  errorResult,
  okResult,
  resolutionResult
} from './webmcp/results';
export * from './types';
export {
  IAccessManager,
  IActivityLog,
  INotebookAdapter,
  IOutputSelectionManager,
  IProposalManager,
  IReviewManager,
  IWebMCPRegistry
} from './tokens';

/**
 * Plugin order matters only for readability: JupyterLab resolves the actual
 * dependency graph from each plugin's `requires` list.
 */
const plugins: JupyterFrontEndPlugin<any>[] = [
  accessPlugin,
  activityPlugin,
  proposePlugin,
  reviewPlugin,
  outputSelectionPlugin,
  panelPlugin,
  toolsPlugin
];

export default plugins;
