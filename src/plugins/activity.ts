import { JupyterFrontEndPlugin } from '@jupyterlab/application';
import { ActivityLog } from '../services/activityLog';
import { IActivityLog } from '../tokens';

/**
 * Bounded in-memory activity log driving presence rings, badges, and the
 * honest status bar. Independent of WebMCP availability.
 */
const activityPlugin: JupyterFrontEndPlugin<IActivityLog> = {
  id: 'pytab-webmcp:activity',
  description:
    'Bounded in-memory log of WebMCP tool invocations, timings, cell presence, and registration state.',
  autoStart: true,
  provides: IActivityLog,
  activate: (): IActivityLog => new ActivityLog()
};

export default activityPlugin;
