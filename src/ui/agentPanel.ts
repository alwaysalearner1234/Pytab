import { NotebookPanel } from '@jupyterlab/notebook';
import { Widget } from '@lumino/widgets';
import { NotebookAdapter } from '../jupyter/notebookAdapter';
import {
  IAccessManager,
  IActivityLog,
  IProposalManager,
  IReviewManager
} from '../tokens';
import { AccessLevel, AgentMode, IReviewComment } from '../types';
import { button, clear, el, formatDuration, formatTime } from './dom';

type PanelTab = 'activity' | 'comments' | 'access';

export interface IAgentPanelOptions {
  adapter: NotebookAdapter;
  access: IAccessManager;
  activity: IActivityLog;
  proposals: IProposalManager;
  review: IReviewManager;
  onFocusComment?: (panel: NotebookPanel, commentId: string) => void;
}

const TABS: Array<{ id: PanelTab; label: string }> = [
  { id: 'activity', label: 'Activity' },
  { id: 'comments', label: 'Comments' },
  { id: 'access', label: 'Access' }
];

const ACCESS_LEVELS: AccessLevel[] = ['write', 'read', 'none'];

export class AgentPanel extends Widget {
  private readonly _options: IAgentPanelOptions;
  private _tab: PanelTab = 'activity';
  private readonly _header: HTMLElement;
  private readonly _tabs: HTMLElement;
  private readonly _body: HTMLElement;
  private readonly _listeners: Array<() => void> = [];
  private _scheduled = false;

  constructor(options: IAgentPanelOptions) {
    super();
    this._options = options;
    this.addClass('webmcp-panel');
    this.title.label = 'Agent';
    this.title.closable = false;

    this._header = el('div', 'webmcp-panel-header');
    this._tabs = el('div', 'webmcp-tabs');
    this._body = el('div', 'webmcp-panel-body');
    this.node.appendChild(this._header);
    this.node.appendChild(this._tabs);
    this.node.appendChild(this._body);

    const schedule = (): void => this._scheduleRender();
    this._options.activity.changed.connect(schedule);
    this._options.proposals.changed.connect(schedule);
    this._options.access.changed.connect(schedule);
    this._options.review.changed.connect(schedule);
    this._listeners.push(() => {
      this._options.activity.changed.disconnect(schedule);
      this._options.proposals.changed.disconnect(schedule);
      this._options.access.changed.disconnect(schedule);
      this._options.review.changed.disconnect(schedule);
    });

    this._render();
  }

  dispose(): void {
    for (const remove of this._listeners.splice(0)) {
      remove();
    }
    super.dispose();
  }

  private _scheduleRender(): void {
    if (this._scheduled) {
      return;
    }
    this._scheduled = true;
    window.setTimeout(() => {
      this._scheduled = false;
      this._render();
    }, 0);
  }

  private _render(): void {
    if (this.isDisposed) {
      return;
    }
    this._renderHeader();
    this._renderTabs();
    clear(this._body);
    if (this._tab === 'activity') {
      this._renderActivity();
    } else if (this._tab === 'comments') {
      this._renderComments();
    } else {
      this._renderAccess();
    }
  }

  private _renderHeader(): void {
    clear(this._header);
    const titleRow = el('div', 'webmcp-panel-title-row');
    titleRow.appendChild(el('span', 'webmcp-panel-title', 'PyTab Agent'));

    const mode = this._options.proposals.getMode();
    const toggle = el('div', 'webmcp-mode-toggle');
    for (const candidate of ['direct', 'propose'] as AgentMode[]) {
      const label = candidate === 'direct' ? 'Direct' : 'Propose';
      const btn = button(
        label,
        `webmcp-mode-btn${mode === candidate ? ' active' : ''}`,
        () => this._options.proposals.setMode(candidate)
      );
      btn.title =
        candidate === 'direct'
          ? 'Apply agent mutations immediately'
          : 'Pause every mutation and execution for inline Accept/Deny';
      toggle.appendChild(btn);
    }
    titleRow.appendChild(toggle);
    this._header.appendChild(titleRow);

    const state = this._options.activity.getRegistrationState();
    const status = el(
      'div',
      'webmcp-muted',
      state.status === 'ready'
        ? `${state.registeredTools.length} WebMCP tools registered`
        : state.status === 'error'
          ? `WebMCP error: ${state.errorReason ?? 'registration failed'}`
          : 'WebMCP unavailable — notebook features still work'
    );
    this._header.appendChild(status);
  }

  private _renderTabs(): void {
    clear(this._tabs);
    for (const tab of TABS) {
      const btn = button(
        tab.label,
        `webmcp-tab${this._tab === tab.id ? ' active' : ''}`,
        () => {
          this._tab = tab.id;
          this._render();
        }
      );
      this._tabs.appendChild(btn);
    }
  }

  private _renderActivity(): void {
    const pending = this._options.proposals.getPendingProposals();
    if (pending.length > 0) {
      this._body.appendChild(
        el(
          'div',
          'webmcp-muted',
          `${pending.length} proposal(s) awaiting review`
        )
      );
      for (const proposal of pending) {
        const card = el('div', 'webmcp-card');
        const row = el('div', 'webmcp-card-row');
        row.appendChild(el('span', '', proposal.payload.toolName));
        row.appendChild(el('span', 'webmcp-badge', proposal.payload.kind));
        card.appendChild(row);
        card.appendChild(el('div', 'webmcp-muted', proposal.payload.summary));
        const actions = el('div', 'webmcp-proposal-actions');
        actions.appendChild(
          button(
            'Accept',
            'webmcp-btn webmcp-btn-small webmcp-btn-accept',
            () => {
              void this._options.proposals.acceptProposal(proposal.id);
            }
          )
        );
        actions.appendChild(
          button('Deny', 'webmcp-btn webmcp-btn-small webmcp-btn-deny', () => {
            this._options.proposals.denyProposal(proposal.id);
          })
        );
        card.appendChild(actions);
        this._body.appendChild(card);
      }
    }

    const entries = this._options.activity.getEntries();
    if (entries.length === 0) {
      this._body.appendChild(
        el('div', 'webmcp-muted', 'No tool invocations yet.')
      );
      return;
    }
    for (const entry of entries.slice(0, 25)) {
      const card = el('div', 'webmcp-card');
      const row = el('div', 'webmcp-card-row');
      row.appendChild(el('span', '', entry.toolName));
      row.appendChild(
        el(
          'span',
          `webmcp-badge webmcp-badge-${
            entry.status === 'success'
              ? 'done'
              : entry.status === 'in_flight'
                ? entry.category
                : 'failed'
          }`,
          entry.status
        )
      );
      card.appendChild(row);
      card.appendChild(
        el(
          'div',
          'webmcp-muted',
          [
            formatTime(entry.startedAt),
            formatDuration(entry.durationMs),
            entry.summary
          ]
            .filter(Boolean)
            .join(' · ')
        )
      );
      if (entry.errorCode) {
        card.appendChild(
          el('div', 'webmcp-muted', `Error: ${entry.errorCode}`)
        );
      }
      this._body.appendChild(card);
    }
  }

  private _renderComments(): void {
    const panel = this._activePanel();
    if (!panel) {
      this._body.appendChild(
        el('div', 'webmcp-muted', 'Open a notebook to review comments.')
      );
      return;
    }
    let comments: IReviewComment[] = [];
    try {
      comments = this._options.review.listComments(panel, { status: 'all' });
    } catch {
      comments = [];
    }
    if (comments.length === 0) {
      this._body.appendChild(
        el('div', 'webmcp-muted', 'No review comments yet.')
      );
      return;
    }
    for (const comment of comments) {
      const card = el('div', 'webmcp-card');
      const row = el('div', 'webmcp-card-row');
      row.appendChild(
        el('span', '', `${comment.authorLabel} · ${comment.status}`)
      );
      row.appendChild(el('span', 'webmcp-badge', comment.anchor.status));
      card.appendChild(row);
      card.appendChild(el('div', '', comment.body));
      if (comment.anchor.quote) {
        card.appendChild(
          el('div', 'webmcp-muted', `“${comment.anchor.quote}”`)
        );
      }
      card.appendChild(
        el(
          'div',
          'webmcp-muted',
          `${comment.replies.length} repl${comment.replies.length === 1 ? 'y' : 'ies'} · ${formatTime(comment.createdAt)}`
        )
      );
      const actions = el('div', 'webmcp-proposal-actions');
      actions.appendChild(
        button('Focus', 'webmcp-btn webmcp-btn-small', () => {
          this._options.onFocusComment?.(panel, comment.id);
        })
      );
      actions.appendChild(
        button(
          comment.status === 'open' ? 'Resolve' : 'Reopen',
          'webmcp-btn webmcp-btn-small',
          () => {
            try {
              if (comment.status === 'open') {
                this._options.review.resolveComment(panel, comment.id);
              } else {
                this._options.review.reopenComment(panel, comment.id);
              }
            } catch {
              // Comment may have been removed by another participant.
            }
          }
        )
      );
      card.appendChild(actions);
      this._body.appendChild(card);
    }
  }

  private _renderAccess(): void {
    const panel = this._activePanel();
    if (!panel) {
      this._body.appendChild(
        el('div', 'webmcp-muted', 'Open a notebook to manage access.')
      );
      return;
    }

    const notebookLevel = this._options.access.getNotebookAccess(panel);
    const notebookCard = el('div', 'webmcp-card');
    notebookCard.appendChild(
      el('div', 'webmcp-card-row', `Notebook access: ${notebookLevel}`)
    );
    const notebookActions = el('div', 'webmcp-proposal-actions');
    for (const level of ACCESS_LEVELS) {
      notebookActions.appendChild(
        button(
          level,
          `webmcp-btn webmcp-btn-small${
            notebookLevel === level ? ' webmcp-btn-accept' : ''
          }`,
          () => this._options.access.setNotebookAccess(panel, level)
        )
      );
    }
    notebookCard.appendChild(notebookActions);
    this._body.appendChild(notebookCard);

    const templates = this._options.access.getPolicyTemplates();
    const templateCard = el('div', 'webmcp-card');
    templateCard.appendChild(el('div', 'webmcp-muted', 'Policy template'));
    const select = el('select', 'webmcp-proposal-input') as HTMLSelectElement;
    const placeholder = el('option', '', 'Apply a preset…');
    (placeholder as HTMLOptionElement).value = '';
    select.appendChild(placeholder);
    for (const template of templates) {
      const option = el('option', '', template.label) as HTMLOptionElement;
      option.value = template.id;
      option.title = template.description;
      select.appendChild(option);
    }
    select.addEventListener('change', () => {
      if (select.value) {
        this._options.access.applyPolicyTemplate(panel, select.value);
      }
    });
    templateCard.appendChild(select);
    this._body.appendChild(templateCard);

    let cells: Array<{
      cellId: string;
      visibleIndex: number;
      accessLevel: 'write' | 'read';
    }> = [];
    try {
      cells = this._options.adapter.getVisibleCells(panel);
    } catch {
      cells = [];
    }
    for (const cell of cells) {
      const card = el('div', 'webmcp-card');
      const row = el('div', 'webmcp-card-row');
      row.appendChild(el('span', '', `#${cell.visibleIndex}`));
      row.appendChild(el('span', 'webmcp-muted', cell.cellId.slice(0, 12)));
      row.appendChild(el('span', 'webmcp-badge', cell.accessLevel));
      card.appendChild(row);
      const actions = el('div', 'webmcp-proposal-actions');
      for (const level of ACCESS_LEVELS) {
        actions.appendChild(
          button(
            level,
            `webmcp-btn webmcp-btn-small${
              cell.accessLevel === level ? ' webmcp-btn-accept' : ''
            }`,
            () => this._options.access.setCellAccess(panel, cell.cellId, level)
          )
        );
      }
      card.appendChild(actions);
      this._body.appendChild(card);
    }
  }

  private _activePanel(): NotebookPanel | null {
    return this._options.adapter.getActivePanel();
  }
}
