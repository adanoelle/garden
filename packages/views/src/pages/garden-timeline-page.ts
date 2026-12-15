import { html, css, CSSResultGroup, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { GardenView } from '../GardenView.js';
import type { Channel, TimeBucket, TimeClock } from '@garden/types';
import { garden } from '@garden/types';
import { errorText } from '../lib/sorting.js';
import type { ContextMenuItem } from '@garden/components';

import '@garden/components';

/** The menu entry that stands for every channel at once. */
const ALL = 'all';

/** The two clocks offered by name. The third, `connected`, is what `added`
 *  means once a channel is chosen. */
export type TimelineClock = 'added' | 'made';

/** What the timeline is showing: a clock, and all blocks or one channel's. */
export interface TimelineView {
  clock: TimelineClock;
  channelId: string | null;
}

/** One period of the timeline, as asked of the archive. */
export interface TimelinePeriod {
  clock: TimeClock;
  channelId: string | null;
  year: number;
  /** 1 to 12, or null when the period is a whole year. */
  month: number | null;
}

export const MONTHS = [
  'jan', 'feb', 'mar', 'apr', 'may', 'jun',
  'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
];

/** The clock the archive is asked about for a view. */
export function effectiveClock(view: TimelineView): TimeClock {
  if (view.clock === 'made') return 'made';
  return view.channelId ? 'connected' : 'added';
}

interface Cell {
  label: string;
  year: number;
  month: number | null;
  count: number;
}

interface Row {
  label: string;
  total: number;
  cells: Cell[];
}

/**
 * The archive along time: a row for each year with a cell for each month,
 * or, for when things were made, a row for each decade with a cell for each
 * year. A cell says how many blocks fall in it and opens them.
 *
 * @fires garden:timeline-change - The clock or the channel was changed
 * @fires garden:navigate-period - A period was chosen
 */
@customElement('garden-timeline-page')
export class GardenTimelinePage extends GardenView {
  static override styles: CSSResultGroup = [
    GardenView.sharedStyles,
    css`
      :host {
        display: block;
      }

      .header {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: var(--garden-space-3) var(--garden-space-6);
        margin-bottom: var(--garden-space-6);
        padding-bottom: var(--garden-space-4);
        border-bottom: 1px solid var(--garden-line);
      }

      .title {
        margin: 0;
        font-size: var(--garden-text-3xl);
        font-weight: 500;
        line-height: var(--garden-leading-tight);
        text-transform: lowercase;
      }

      .says {
        margin: var(--garden-space-1) 0 0;
        font-size: var(--garden-text-sm);
        color: var(--garden-fg-muted);
      }

      .controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--garden-space-2) var(--garden-space-4);
        font-size: var(--garden-text-sm);
      }

      .clocks {
        display: flex;
      }

      .clock {
        font: inherit;
        color: var(--garden-fg-muted);
        background: transparent;
        border: 0;
        padding: var(--garden-space-1) var(--garden-space-2);
        cursor: pointer;
        text-transform: lowercase;
      }

      .clock:hover {
        color: var(--garden-fg);
        box-shadow: inset 0 0 0 1px var(--garden-line);
      }

      .clock[aria-pressed='true'] {
        color: var(--garden-fg);
        background: var(--garden-bg-selected);
      }

      .clock:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .clock:focus-visible,
      .pick:focus-visible,
      .cell:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }

      .of {
        display: flex;
        align-items: center;
        gap: var(--garden-space-2);
        color: var(--garden-fg-muted);
      }

/* Whose blocks: a word with a small mark, which opens the app's own
         menu. A thing with a border, so hovering darkens the border. */
      .pick {
        display: inline-flex;
        align-items: center;
        gap: var(--garden-space-2);
        max-width: 16rem;
        font: inherit;
        color: var(--garden-fg);
        background: transparent;
        border: 1px solid var(--garden-line);
        padding: var(--garden-space-1) var(--garden-space-2);
        cursor: pointer;
      }

      .pick-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .pick svg {
        flex-shrink: 0;
        color: var(--garden-fg-muted);
      }

      .pick:hover {
        border-color: var(--garden-fg-muted);
      }

      .pick:active,
      .pick[aria-expanded='true'] {
        color: var(--garden-bg);
        background: var(--garden-fg);
        border-color: var(--garden-fg);
      }

      .pick:active svg,
      .pick[aria-expanded='true'] svg {
        color: inherit;
      }

      .rows {
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-2);
      }

      .row {
        display: grid;
        grid-template-columns: 4.5rem minmax(0, 1fr) 3.5rem;
        align-items: stretch;
        gap: var(--garden-space-3);
      }

      .row-label,
      .row-total {
        font-family: var(--garden-font-mono);
        font-size: var(--garden-text-sm);
        align-self: center;
      }

      .row-total {
        text-align: right;
        color: var(--garden-fg-muted);
      }

      .cells {
        display: grid;
        gap: var(--garden-space-1);
      }

      .cells.months {
        grid-template-columns: repeat(12, minmax(0, 1fr));
      }

      .cells.years {
        grid-template-columns: repeat(10, minmax(0, 1fr));
      }

      /* A period. One with blocks is a button; an empty one only keeps its
         place, so that the months of every year line up. */
      .cell {
        position: relative;
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
        min-height: 3.25rem;
        padding: var(--garden-space-1) var(--garden-space-2) var(--garden-space-2);
        border: 1px solid var(--garden-line);
        background: transparent;
        font: inherit;
        color: var(--garden-fg);
        text-align: left;
        box-sizing: border-box;
      }

      button.cell {
        cursor: pointer;
      }

      button.cell:hover {
        border-color: var(--garden-fg-muted);
      }

      button.cell:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .cell.empty {
        border-color: transparent;
        box-shadow: inset 0 -1px 0 var(--garden-line);
      }

      .cell-label {
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
        white-space: nowrap;
      }

      .cell.empty .cell-label {
        color: var(--garden-fg-disabled);
      }

      button.cell:active .cell-label {
        color: inherit;
      }

      .cell-count {
        font-family: var(--garden-font-mono);
        font-size: var(--garden-text-sm);
      }

      /* How full the period is beside the fullest: a line along the foot */
      .cell-weight {
        position: absolute;
        left: 0;
        bottom: 0;
        height: 2px;
        background: var(--garden-fg);
      }

      button.cell:active .cell-weight {
        background: var(--garden-bg);
      }

      .quiet {
        color: var(--garden-fg-muted);
        font-size: var(--garden-text-sm);
      }

      .error {
        padding: var(--garden-space-2) var(--garden-space-3);
        background: var(--garden-fg);
        color: var(--garden-bg);
        font-size: var(--garden-text-sm);
        margin-bottom: var(--garden-space-4);
      }

      @media (max-width: 768px) {
        .row {
          grid-template-columns: 3.5rem minmax(0, 1fr);
        }

        .row-total {
          display: none;
        }

        .cells.months {
          grid-template-columns: repeat(6, minmax(0, 1fr));
        }

        .cells.years {
          grid-template-columns: repeat(5, minmax(0, 1fr));
        }
      }
    `,
  ];

  /** Every channel, for the choice of whose blocks to show. */
  @property({ type: Array })
  channels: Channel[] = [];

  /** The clock and the channel on show. */
  @property({ type: Object })
  view: TimelineView = { clock: 'added', channelId: null };

  @state()
  private _buckets: TimeBucket[] | null = null;

  @state()
  private _error: string | null = null;

  @state()
  private _menuOpen = false;

  @state()
  private _menuX = 0;

  @state()
  private _menuY = 0;

  /** Counts each load, so that a slow answer to an old question is dropped. */
  private _ask = 0;

  override willUpdate(changed: Map<string, unknown>) {
    if (changed.has('view')) void this._load();
  }

  private async _load() {
    const ask = ++this._ask;
    const view = this.view;
    try {
      const buckets = await garden.timeline.periods(
        effectiveClock(view),
        view.channelId ?? undefined
      );
      if (ask !== this._ask) return;
      this._buckets = buckets;
      this._error = null;
    } catch (e) {
      if (ask !== this._ask) return;
      this._buckets = [];
      this._error = errorText(e);
    }
  }

  private _setClock = (e: Event) => {
    const clock = (e.currentTarget as HTMLElement).dataset.clock as TimelineClock;
    if (clock !== this.view.clock) {
      this.emit('timeline-change', { ...this.view, clock });
    }
  };

/** Open the menu of channels under the button, on its left edge. */
  private _openMenu = (e: Event) => {
    // The menu closes on any click that reaches the document, and it is
    // open by the time this one would get there: keep the click here.
    e.stopPropagation();
    if (this._menuOpen) {
      this._menuOpen = false;
      return;
    }
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this._menuX = box.left;
    this._menuY = box.bottom + 4;
    this._menuOpen = true;
  };

  private _closeMenu = () => {
    this._menuOpen = false;
  };

  private _pickChannel = (e: CustomEvent<{ itemId: string }>) => {
    this._menuOpen = false;
    const channelId = e.detail.itemId === ALL ? null : e.detail.itemId;
    if (channelId !== this.view.channelId) {
      this.emit('timeline-change', { ...this.view, channelId });
    }
  };

  /** All of Garden, then each channel; the one on show carries a mark. */
  private get _menuItems(): ContextMenuItem[] {
    const mark = (on: boolean) => (on ? { icon: '•' } : {});
    return [
      { id: ALL, label: 'all of garden', ...mark(!this.view.channelId) },
      ...(this.channels.length > 0 ? [{ id: 'rule', label: '', separator: true }] : []),
      ...this.channels.map((c) => ({
        id: c.id,
        label: c.title,
        ...mark(c.id === this.view.channelId),
      })),
    ];
  }

  private _open = (e: Event) => {
    const data = (e.currentTarget as HTMLElement).dataset;
    const period: TimelinePeriod = {
      clock: effectiveClock(this.view),
      channelId: this.view.channelId,
      year: Number(data.year),
      month: data.month ? Number(data.month) : null,
    };
    this.emit('navigate-period', period);
  };

  /** Years, newest first, each with its twelve months. */
  private _monthRows(buckets: TimeBucket[]): Row[] {
    const counts = new Map<string, number>();
    for (const b of buckets) counts.set(`${b.year}-${b.month}`, b.count);
    const years = buckets.map((b) => b.year);
    const first = Math.min(...years);
    const last = Math.max(...years);
    const rows: Row[] = [];
    for (let year = last; year >= first; year--) {
      const cells = MONTHS.map((label, i) => ({
        label,
        year,
        month: i + 1,
        count: counts.get(`${year}-${i + 1}`) ?? 0,
      }));
      rows.push({
        label: String(year),
        total: cells.reduce((sum, c) => sum + c.count, 0),
        cells,
      });
    }
    return rows;
  }

  /** Decades that hold something, newest first, each with its ten years. */
  private _yearRows(buckets: TimeBucket[]): Row[] {
    const counts = new Map<number, number>();
    for (const b of buckets) counts.set(b.year, b.count);
    const decades = [...new Set(buckets.map((b) => Math.floor(b.year / 10) * 10))];
    decades.sort((a, b) => b - a);
    return decades.map((decade) => {
      const cells = Array.from({ length: 10 }, (_, i) => ({
        label: String(decade + i),
        year: decade + i,
        month: null,
        count: counts.get(decade + i) ?? 0,
      }));
      return {
        label: `${decade}s`,
        total: cells.reduce((sum, c) => sum + c.count, 0),
        cells,
      };
    });
  }

  private _says(): string {
    const channel = this.channels.find((c) => c.id === this.view.channelId);
    if (this.view.clock === 'made') {
      return channel
        ? `When the things in ${channel.title} were made, by year.`
        : 'When the things were made, by year. A block with no year in its date is not shown.';
    }
    return channel
      ? `When blocks were put into ${channel.title}, by month.`
      : 'When blocks were added to Garden, by month.';
  }

  private _renderCell(cell: Cell, most: number) {
    if (cell.count === 0) {
      return html`<div class="cell empty"><span class="cell-label">${cell.label}</span></div>`;
    }
    const noun = cell.count === 1 ? 'block' : 'blocks';
    const name = cell.month ? `${MONTHS[cell.month - 1]} ${cell.year}` : String(cell.year);
    return html`
      <button
        class="cell"
        data-year=${cell.year}
        data-month=${cell.month ?? ''}
        aria-label="${name}, ${cell.count} ${noun}"
        @click=${this._open}
      >
        <span class="cell-label">${cell.label}</span>
        <span class="cell-count">${cell.count}</span>
        <span class="cell-weight" style="width: ${Math.max(4, (cell.count / most) * 100)}%"></span>
      </button>
    `;
  }

  private _renderRows() {
    if (this._buckets === null) return nothing;
    if (this._buckets.length === 0) {
      return html`<p class="quiet">
        ${this.view.clock === 'made'
          ? 'Nothing here has a year yet. Give a block a date, such as 1905 or c. 1890, and it will appear.'
          : 'Nothing here yet.'}
      </p>`;
    }
    const made = this.view.clock === 'made';
    const rows = made ? this._yearRows(this._buckets) : this._monthRows(this._buckets);
    const most = Math.max(...this._buckets.map((b) => b.count));
    return html`
      <div class="rows">
        ${rows.map(
          (row) => html`
            <div class="row">
              <span class="row-label">${row.label}</span>
              <div class="cells ${made ? 'years' : 'months'}">
                ${row.cells.map((cell) => this._renderCell(cell, most))}
              </div>
              <span class="row-total">${row.total > 0 ? row.total : ''}</span>
            </div>
          `
        )}
      </div>
    `;
  }

  override render() {
    const chosen = this.channels.find((c) => c.id === this.view.channelId);
    return html`
      <div class="header">
        <div>
          <h1 class="title">Time</h1>
          <p class="says">${this._says()}</p>
        </div>
        <div class="controls">
          <div class="clocks" role="group" aria-label="Which date">
            <button
              class="clock"
              data-clock="added"
              aria-pressed=${this.view.clock === 'added'}
              @click=${this._setClock}
            >
              ${this.view.channelId ? 'Put in' : 'Added'}
            </button>
            <button
              class="clock"
              data-clock="made"
              aria-pressed=${this.view.clock === 'made'}
              @click=${this._setClock}
            >
              Made
            </button>
          </div>
          <div class="of">
            <span>in</span>
            <button
              class="pick"
              aria-haspopup="menu"
              aria-expanded=${this._menuOpen}
              aria-label="Whose blocks: ${chosen?.title ?? 'all of garden'}"
              @click=${this._openMenu}
            >
              <span class="pick-name">${chosen?.title ?? 'all of garden'}</span>
              <svg width="8" height="5" viewBox="0 0 8 5" aria-hidden="true">
                <path d="M0.5 0.5 4 4 7.5 0.5" fill="none" stroke="currentColor" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      <garden-context-menu
        ?open=${this._menuOpen}
        .items=${this._menuItems}
        .x=${this._menuX}
        .y=${this._menuY}
        @garden:menu-select=${this._pickChannel}
        @garden:menu-close=${this._closeMenu}
      ></garden-context-menu>

      ${this._error ? html`<div class="error">${this._error}</div>` : nothing}
      ${this._renderRows()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'garden-timeline-page': GardenTimelinePage;
  }
}
