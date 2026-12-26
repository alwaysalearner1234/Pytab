import { Widget } from '@lumino/widgets';
import { IActivityLog } from '../tokens';
import { IWebMCPRegistrationState } from '../types';
import { button, clear, el, formatDuration, formatTime } from './dom';

function statusLabel(state: IWebMCPRegistrationState): string {
  switch (state.status) {
    case 'ready':
      return 'WebMCP ready';
    case 'error':
      return 'WebMCP error';
    default:
      return 'WebMCP unavailable';
  }
}

function dotClass(state: IWebMCPRegistrationState): string {
  switch (state.status) {
    case 'ready':
      return 'webmcp-status-dot webmcp-status-dot-ready';
    case 'error':
      return 'webmcp-status-dot webmcp-status-dot-error';
    default:
      return 'webmcp-status-dot webmcp-status-dot-unavailable';
  }
}

/**
 * Honest transport status: never claims readiness when registration failed,
 * and surfaces the failure reason on hover and in the popover.
 */
export class WebMCPStatusBarItem extends Widget {
  private readonly _activity: IActivityLog;
  private readonly _transportName: () => string;
  private readonly _dot: HTMLElement;
  private readonly _label: HTMLElement;
  private _popover: HTMLElement | null = null;
  private readonly _onChanged: () => void;

  constructor(activity: IActivityLog, transportName: () => string) {
    super();
    this._activity = activity;
    this._transportName = transportName;
    this.addClass('webmcp-statusbar-item');
    this.node.title = 'PyTab WebMCP transport status';

    this._dot = el('span', 'webmcp-status-dot');
    this._label = el('span', '', 'WebMCP unavailable');
    this.node.appendChild(this._dot);
    this.node.appendChild(this._label);

    this._onChanged = () => this._update();
    activity.changed.connect(this._onChanged);
    this.node.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      this._togglePopover();
    });
    this._update();
  }

  dispose(): void {
    this._activity.changed.disconnect(this._onChanged);
    this._closePopover();
    super.dispose();
  }

  private _update(): void {
    const state = this._activity.getRegistrationState();
    this._dot.className = dotClass(state);
    const inFlight = this._activity.getInFlightCount();
    this._label.textContent =
      inFlight > 0 ? `WebMCP · ${inFlight} in flight` : statusLabel(state);
    this.node.title =
      state.status === 'error' && state.errorReason
        ? `WebMCP error: ${state.errorReason}`
        : `${statusLabel(state)} (${this._transportName()})`;
    if (this._popover) {
      this._renderPopover(this._popover);
    }
  }

  private _togglePopover(): void {
    if (this._popover) {
      this._closePopover();
      return;
    }
    const popover = el('div', 'webmcp-statusbar-popover');
    this._renderPopover(popover);
    document.body.appendChild(popover);
    this._popover = popover;
  }

  private _closePopover(): void {
    this._popover?.remove();
    this._popover = null;
  }

  private _renderPopover(popover: HTMLElement): void {
    clear(popover);
    const state = this._activity.getRegistrationState();

    const header = el('div', 'webmcp-card-row');
    header.appendChild(el('strong', '', statusLabel(state)));
    header.appendChild(el('span', 'webmcp-muted', this._transportName()));
    popover.appendChild(header);

    if (state.errorReason) {
      popover.appendChild(el('div', 'webmcp-muted', state.errorReason));
    }

    popover.appendChild(
      el(
        'div',
        'webmcp-muted',
        `${state.registeredTools.length} tool(s) exposed via document.modelContext.registerTool()`
      )
    );

    const entries = this._activity.getEntries().slice(0, 8);
    if (entries.length === 0) {
      popover.appendChild(el('div', 'webmcp-muted', 'No tool activity yet.'));
    }
    for (const entry of entries) {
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
      popover.appendChild(card);
    }

    popover.appendChild(
      button('Close', 'webmcp-btn webmcp-btn-small', () => this._closePopover())
    );
  }
}
