import { html, css, nothing, CSSResultGroup } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { GardenView } from '../GardenView.js';
import { setGround, storedGround, type Ground } from '../lib/ground.js';
import { errorText } from '../lib/sorting.js';
import {
  garden,
  GardenError,
  needsWindowControls,
  isFullscreen,
  minimizeWindow,
  toggleMaximizeWindow,
  closeWindow,
  startWindowDrag,
} from '@garden/types';
import type { Channel, Block, BlockUpdate } from '@garden/types';
import type { MetadataValues } from '@garden/components';
import { MONTHS } from '../pages/garden-timeline-page.js';
import type { TimelineView, TimelinePeriod } from '../pages/garden-timeline-page.js';

/** The most blocks one period's page asks for at once. */
const PERIOD_LIMIT = 1000;

// Import components for side effects (custom element registration)
import '@garden/components';

export type Route =
  | { name: 'home' }
  | { name: 'channel'; id: string }
  | { name: 'unsorted' }
  | { name: 'time' }
  | { name: 'period'; period: TimelinePeriod }
  | { name: 'block'; id: string };

/** Payload of the backend's `inbox:imported` event. */
interface InboxImported {
  channel_id: string;
  files: number;
  blocks: number;
}

/**
 * Main application shell that handles routing and layout.
 *
 * The app shell provides:
 * - A header with navigation
 * - A main content area that renders the appropriate page
 * - Route-based navigation
 */
@customElement('garden-app-shell')
export class GardenAppShell extends GardenView {
  static override styles: CSSResultGroup = [
    GardenView.sharedStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        min-height: 100vh;
        box-sizing: border-box;
        padding: var(--garden-space-3);
        font-size: var(--garden-text-sm);
      }

      /* One hairline frame around the whole application */
      .frame {
        flex: 1;
        display: flex;
        flex-direction: column;
        min-height: 0;
        border: 1px solid var(--garden-line);
      }

      header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--garden-space-2) var(--garden-space-6);
        padding: var(--garden-space-2) var(--garden-space-5);
        border-bottom: 1px solid var(--garden-line);
      }

      /* Where the header stands in for a title bar, dragging it moves the
         window and must not select its words. */
      header.draggable {
        user-select: none;
        -webkit-user-select: none;
      }

      .logo {
        font-weight: 500;
        color: var(--garden-fg);
      }

      nav {
        display: flex;
        flex-wrap: wrap;
        gap: var(--garden-space-1);
      }

      .tab,
      .side-link {
        font: inherit;
        color: var(--garden-fg-muted);
        background: transparent;
        border: 0;
        cursor: pointer;
        text-align: left;
      }

      .tab {
        padding: var(--garden-space-1) var(--garden-space-3);
      }

      /* The ground choice sits at the far end of the header */
      .ground {
        display: flex;
        align-items: center;
        gap: var(--garden-space-3);
        margin-left: auto;
      }

/* Each ground is offered as a small disc of its own colour, with no
         words: something to come upon. The colours are fixed, not tokens, so
         a disc shows its ground whichever one the page is on. The one in use
         is ringed in ink. */
      .swatch {
        width: 12px;
        height: 12px;
        padding: 0;
        border: 1px solid var(--garden-line);
        border-radius: 50%;
        cursor: pointer;
        /* A larger target than the disc, without moving it */
        position: relative;
      }

      .swatch::after {
        content: '';
        position: absolute;
        inset: -7px;
      }

      .swatch.toned {
        background: #cdcac4;
      }

      .swatch.neutral {
        background: #cccac8;
      }

      .swatch:hover {
        border-color: var(--garden-fg-muted);
      }

      .swatch[aria-pressed='true'] {
        border-color: var(--garden-fg);
      }

      .swatch:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }


      /* Window controls, drawn by the app where the system gives the window
         no title bar. Three hairline glyphs in cells the height of a tab,
         set off from the rest of the header by a short vertical hairline. */
      .window-controls {
        display: flex;
        align-items: stretch;
        align-self: stretch;
        gap: var(--garden-space-1);
        padding-left: var(--garden-space-4);
        border-left: 1px solid var(--garden-line);
      }

      /* The tooltip wrapper takes the cell's place in the row, so the
         button inside it fills the wrapper. */
      .window-controls garden-tooltip {
        display: flex;
      }

      .ground garden-tooltip {
        display: flex;
      }

      .window-control {
        display: inline-flex;
        height: 100%;
        align-items: center;
        justify-content: center;
        width: 28px;
        min-height: 24px;
        padding: 0;
        color: var(--garden-fg-muted);
        background: transparent;
        border: 0;
        cursor: pointer;
      }

      .window-control svg {
        display: block;
        fill: none;
        stroke: currentColor;
        stroke-width: 1;
      }

      .window-control:hover {
        color: var(--garden-fg);
        box-shadow: inset 0 0 0 1px var(--garden-line);
      }

      /* Close inverts on hover; it does not turn red. */
      .window-control:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .window-control:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: -2px;
      }

      .tab[aria-pressed='true'] {
        color: var(--garden-fg);
        background: var(--garden-bg-selected);
      }

      .tab:hover {
        color: var(--garden-fg);
        box-shadow: inset 0 0 0 1px var(--garden-line);
      }

      /* A channel's name under the pointer is boxed in a hairline, not
         filled: the fill in this list means "the channel you are in". */
      .side-link:hover {
        color: var(--garden-fg);
        border-color: var(--garden-line);
      }

      .side-link:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
        border-color: var(--garden-fg);
      }

      .tab[aria-current='page'],
      .side-link[aria-current='page'] {
        color: var(--garden-fg);
        background: var(--garden-bg-selected);
      }

      .tab:focus-visible,
      .side-link:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: -2px;
      }

      .body {
        flex: 1;
        display: flex;
        flex-wrap: wrap;
        min-height: 0;
      }

      aside {
        flex: 1 1 200px;
        max-width: 260px;
        box-sizing: border-box;
        padding: var(--garden-space-4) var(--garden-space-3) var(--garden-space-4)
          var(--garden-space-5);
        border-right: 1px solid var(--garden-line);
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .side-title {
        padding: 0 var(--garden-space-2) var(--garden-space-2);
        font-weight: 500;
      }

      .side-link {
        display: block;
        width: 100%;
        box-sizing: border-box;
        /* The border is there at rest, unseen, so the box on hover does
           not move the name. The padding gives up the pixel it takes. */
        border: 1px solid transparent;
        padding: calc(var(--garden-space-1) - 1px) calc(var(--garden-space-2) - 1px);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .side-empty {
        padding: var(--garden-space-1) var(--garden-space-2);
        color: var(--garden-fg-disabled);
      }

      main {
        flex: 999 1 480px;
        min-width: 0;
        box-sizing: border-box;
        padding: var(--garden-space-6) var(--garden-space-8) var(--garden-space-8);
      }

      @media (max-width: 640px) {
        aside {
          max-width: none;
          border-right: 0;
          border-bottom: 1px solid var(--garden-line);
        }
      }

      .error {
        padding: var(--garden-space-3);
        background: var(--garden-fg);
        color: var(--garden-bg);
        margin-bottom: var(--garden-space-4);
      }

      .loading {
        color: var(--garden-fg-muted);
      }
    `,
  ];

  @state()
  private route: Route = { name: 'home' };

  @state()
  private channels: Channel[] = [];

  @state()
  private currentChannel: Channel | null = null;

  @state()
  private currentBlock: Block | null = null;

  @state()
  private channelsForBlock: Channel[] = [];

  @state()
  private blocksInChannel: Block[] = [];

  /** Blocks that are in no channel */
  @state()
  private unsortedBlocks: Block[] = [];

  /** The channel the user navigated from when viewing a block */
  @state()
  private sourceChannel: Channel | null = null;

  @state()
  private loading = true;

  @state()
  private error: string | null = null;

  /** The ground the application sits on: toned paper or neutral grey */
  @state()
  private ground: Ground = storedGround();

  /** Whether the block on show was opened from the unsorted view */
  private openedFromUnsorted = false;

  /** What the timeline shows: which clock, and whose blocks */
  @state()
  private timelineView: TimelineView = { clock: 'added', channelId: null };

  /** The blocks of the period on show */
  @state()
  private periodBlocks: Block[] = [];

  /** The period the block on show was opened from, if it was */
  private openedFromPeriod: TimelinePeriod | null = null;

  /** Stops listening for inbox imports. */
  private unlistenInbox: UnlistenFn | null = null;

  private chooseGround(ground: Ground) {
    this.ground = ground;
    setGround(ground);
  }

  /** Whether to draw minimise, maximise and close: only where the system does not */
  @state()
  private windowControls = false;

  /**
   * Whether the window is fullscreen. Kept up to date as the window changes
   * size, so a press on the header can be judged without waiting.
   */
  private fullscreen = false;

  private handleWindowResize = () => {
    void isFullscreen()
      .then((fullscreen) => {
        this.fullscreen = fullscreen;
      })
      .catch(() => {
        this.fullscreen = false;
      });
  };

  /** Run a window action, and say so if the window refuses it. */
  private windowAction(what: string, action: () => Promise<void>) {
    action().catch((e: unknown) => {
      this.error = `Could not ${what} the window: ${errorText(e)}`;
    });
  }

  private handleMinimize = () => this.windowAction('minimise', minimizeWindow);

  private handleMaximize = () => this.windowAction('maximise', toggleMaximizeWindow);

  private handleClose = () => this.windowAction('close', closeWindow);

  /**
   * The empty part of the header stands in for a title bar: a press drags the
   * window and a double-click maximises it. Tauri's own drag-region attribute
   * is not used, because its listener sits on the document and cannot see
   * which element inside this shadow root was pressed.
   */
  private handleHeaderMouseDown = (e: MouseEvent) => {
    // A fullscreen window is neither dragged nor maximised.
    if (!this.windowControls || this.fullscreen || e.button !== 0) return;
    const pressed = e.composedPath()[0];
    if (pressed instanceof Element && pressed.closest('button, a, input, select, textarea')) return;
    // The press is left to do what a press does (a focused field elsewhere
    // still loses focus); the header's text is kept from being selected by
    // the drag in CSS.
    if (e.detail === 2) this.windowAction('maximise', toggleMaximizeWindow);
    else this.windowAction('move', startWindowDrag);
  };

  private chooseToned = () => this.chooseGround('toned');

  private chooseNeutral = () => this.chooseGround('neutral');

  override connectedCallback() {
    super.connectedCallback();
    this.addEventListener('garden:navigate', this.handleNavigate as EventListener);
    this.addEventListener('garden:navigate-back', this.handleNavigateBack);
    this.loadInitialData();
    this.listenForInbox();
    void needsWindowControls().then((needed) => {
      this.windowControls = needed;
    });
    window.addEventListener('resize', this.handleWindowResize);
    this.handleWindowResize();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeEventListener('garden:navigate', this.handleNavigate as EventListener);
    this.removeEventListener('garden:navigate-back', this.handleNavigateBack);
    window.removeEventListener('resize', this.handleWindowResize);
    this.unlistenInbox?.();
    this.unlistenInbox = null;
  }

  /**
   * Refresh the view when the backend imports files from the inbox folder.
   * Outside Tauri (tests, the component demo) there is nothing to listen to.
   */
  private async listenForInbox() {
    try {
      this.unlistenInbox = await listen<InboxImported>('inbox:imported', (event) => {
        this.handleInboxImported(event.payload);
      });
    } catch {
      this.unlistenInbox = null;
    }
  }

  private handleInboxImported(imported: InboxImported) {
    if (this.route.name === 'home') {
      this.loadInitialData();
    } else if (this.route.name === 'channel' && this.route.id === imported.channel_id) {
      this.loadChannel(this.route.id);
    }
  }

  private handleNavigate = (e: CustomEvent<{ route: string; params?: Record<string, string> }>) => {
    const { route, params } = e.detail;
    this.navigateTo(route, params);
  };

  private handleNavigateBack = () => {
    // Simple back navigation - go to home if on a detail page
    if (this.route.name !== 'home') {
      this.route = { name: 'home' };
      this.loadInitialData();
    }
  };

  private navigateTo(route: string, params?: Record<string, string>) {
    switch (route) {
      case 'home':
        this.route = { name: 'home' };
        this.loadInitialData();
        break;
      case 'channel':
        if (params?.id) {
          this.route = { name: 'channel', id: params.id };
          this.loadChannel(params.id);
        }
        break;
      case 'unsorted':
        this.route = { name: 'unsorted' };
        this.loadUnsorted();
        break;
      case 'time':
        this.error = null;
        this.route = { name: 'time' };
        break;
      case 'block':
        if (params?.id) {
          // Save the current channel as the source channel when navigating to a block
          this.sourceChannel = this.route.name === 'channel' ? this.currentChannel : null;
          this.openedFromUnsorted = this.route.name === 'unsorted';
          this.openedFromPeriod = this.route.name === 'period' ? this.route.period : null;
          this.route = { name: 'block', id: params.id };
          this.loadBlock(params.id);
        }
        break;
    }
  }

  private async loadInitialData() {
    this.loading = true;
    this.error = null;

    try {
      const [page, unsorted] = await Promise.all([
        garden.channels.list({ limit: 50 }),
        garden.blocks.listUnconnected(),
      ]);
      this.channels = page.items;
      this.unsortedBlocks = unsorted;
    } catch (e) {
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    } finally {
      this.loading = false;
    }
  }

  private async loadChannel(id: string) {
    this.loading = true;
    this.error = null;

    try {
      const [channel, blocks] = await Promise.all([
        garden.channels.get(id),
        garden.connections.getBlocksInChannel(id),
      ]);
      this.currentChannel = channel;
      this.blocksInChannel = blocks;
    } catch (e) {
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    } finally {
      this.loading = false;
    }
  }

  private async loadUnsorted() {
    this.loading = true;
    this.error = null;
    this.currentChannel = null;

    try {
      this.unsortedBlocks = await garden.blocks.listUnconnected();
    } catch (e) {
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    } finally {
      this.loading = false;
    }
  }

  /** Open one period of the timeline as a page of blocks. */
  private async openPeriod(period: TimelinePeriod) {
    this.route = { name: 'period', period };
    this.loading = true;
    this.error = null;
    this.currentChannel = null;

    try {
      const page = await garden.timeline.blocks(period.clock, period.year, period.month, {
        channelId: period.channelId ?? undefined,
        limit: PERIOD_LIMIT,
      });
      this.periodBlocks = page.items;
      if (page.total > page.items.length) {
        this.error = `Showing the first ${page.items.length} of ${page.total} blocks.`;
      }
    } catch (e) {
      this.periodBlocks = [];
      this.error = errorText(e);
    } finally {
      this.loading = false;
    }
  }

  private handleTimeSelected = () => {
    this.navigateTo('time');
  };

  private handleTimelineChange = (e: CustomEvent<TimelineView>) => {
    this.timelineView = e.detail;
  };

  private handlePeriodSelected = (e: CustomEvent<TimelinePeriod>) => {
    void this.openPeriod(e.detail);
  };

  /** A period's name, and a line saying what gathers its blocks. */
  private periodWords(period: TimelinePeriod): { heading: string; note: string } {
    const heading = period.month
      ? `${MONTHS[period.month - 1]} ${period.year}`
      : String(period.year);
    const channel = this.channels.find((c) => c.id === period.channelId)?.title;
    const span = period.month ? 'month' : 'year';
    let note: string;
    if (period.clock === 'made') {
      note = channel ? `Made this ${span}, in ${channel}.` : `Made this ${span}.`;
    } else if (period.clock === 'connected') {
      note = `Put into ${channel ?? 'the channel'} this ${span}.`;
    } else {
      note = `Added to Garden this ${span}.`;
    }
    return { heading, note: `${note} In date order, earliest first.` };
  }

  private async loadBlock(id: string) {
    this.loading = true;
    this.error = null;

    try {
      const [block, channels] = await Promise.all([
        garden.blocks.get(id),
        garden.connections.getChannelsForBlock(id),
      ]);
      this.currentBlock = block;
      this.channelsForBlock = channels;
    } catch (e) {
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    } finally {
      this.loading = false;
    }
  }

  private handleChannelCreated = async (_e: CustomEvent<{ channel: Channel }>) => {
    await this.loadInitialData();
  };

  private handleChannelDeleted = async (_e: CustomEvent<{ id: string }>) => {
    await this.loadInitialData();
  };

  private handleChannelSelected = (e: CustomEvent<{ id: string }>) => {
    this.navigateTo('channel', { id: e.detail.id });
  };

  private handleBlockCreated = async () => {
    if (this.route.name === 'channel') {
      await this.loadChannel(this.route.id);
    } else if (this.route.name === 'unsorted') {
      await this.loadUnsorted();
    } else if (this.route.name === 'period') {
      await this.openPeriod(this.route.period);
    }
  };

  private handleHomeSelected = () => {
    this.navigateTo('home');
  };

  private handleUnsortedSelected = () => {
    this.navigateTo('unsorted');
  };

  /** A block was added to a channel from its own page. */
  private handleBlockConnected = async (
    e: CustomEvent<{ channelId: string; moved: boolean }>
  ) => {
    if (this.route.name !== 'block') return;
    if (e.detail.moved) {
      // The block left the channel it was opened from; follow it.
      try {
        this.sourceChannel = await garden.channels.get(e.detail.channelId);
      } catch {
        this.sourceChannel = null;
      }
    }
    await this.loadBlock(this.route.id);
  };

  /** A block was deleted from its own page: go back to where it was opened. */
  private handleBlockRemoved = () => {
    if (this.sourceChannel) {
      this.navigateTo('channel', { id: this.sourceChannel.id });
    } else if (this.openedFromUnsorted) {
      this.navigateTo('unsorted');
    } else if (this.openedFromPeriod) {
      void this.openPeriod(this.openedFromPeriod);
    } else {
      this.navigateTo('home');
    }
  };

  private handleBlockDeleted = async () => {
    if (this.route.name === 'channel') {
      await this.loadChannel(this.route.id);
    }
  };

  private handleBlockSelected = (e: CustomEvent<{ blockId: string }>) => {
    this.navigateTo('block', { id: e.detail.blockId });
  };

  private _handleNavigateToChannel = (e: CustomEvent<{ channelId: string }>) => {
    this.navigateTo('channel', { id: e.detail.channelId });
  };

  private handleNotesUpdate = async (e: CustomEvent<{ blockId: string; notes: string }>) => {
    const { blockId, notes } = e.detail;
    try {
      // Update only the notes field using FieldUpdate format
      // Other fields use 'keep' action (which is the default when not specified)
      const update: BlockUpdate = {
        notes: notes ? { action: 'set', value: notes } : { action: 'clear' },
      };
      const updatedBlock = await garden.blocks.update(blockId, update);
      // Update local state so the UI reflects the change
      this.currentBlock = updatedBlock;
    } catch (e) {
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    }
  };

  private handleMetadataUpdate = async (
    e: CustomEvent<{ blockId: string; values: MetadataValues; notes?: string }>
  ) => {
    const { blockId, values, notes } = e.detail;
    if (!this.currentBlock) return;

    try {
      const update: Record<string, unknown> = {};

      // Blocks with an alt_text field carry it inside their content.
      const content = this.currentBlock.content;
      if (content.type === 'link' || content.type === 'image' || content.type === 'video') {
        update.content = { ...content, alt_text: values.altText || null };
      }

      // The dialog opens with the block's current values, so an empty field
      // means the value was removed.
      const field = (value: string) =>
        value ? { action: 'set', value } : { action: 'clear' };
      update.title = field(values.title.trim());
      update.source_url = field(values.sourceUrl);
      update.source_title = field(values.sourceTitle);
      update.creator = field(values.creator);
      update.original_date = field(values.originalDate);
      update.source_page = field(values.sourcePage);
      update.source_place = field(values.sourcePlace);
      // The block page's caption sends the note with the rest.
      if (notes !== undefined) update.notes = field(notes);

      const updatedBlock = await garden.blocks.update(blockId, update as BlockUpdate);
      this.currentBlock = updatedBlock;
    } catch (e) {
      console.error('[handleMetadataUpdate] Error:', e);
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    }
  };

  /** The channel on show, or the one the open block was reached from. */
  private get activeChannelId(): string | null {
    if (this.route.name === 'channel') return this.route.id;
    if (this.route.name === 'block') return this.sourceChannel?.id ?? null;
    return null;
  }

  override render() {
    const route = this.route.name;
    const activeChannel = this.activeChannelId;
    const onUnsorted = route === 'unsorted' || (route === 'block' && this.openedFromUnsorted);
    const unsorted = this.unsortedBlocks.length;
    const onTime =
      route === 'time' || route === 'period' || (route === 'block' && !!this.openedFromPeriod);

    return html`
      <div class="frame">
        <header
          class=${this.windowControls ? 'draggable' : ''}
          @mousedown=${this.handleHeaderMouseDown}
        >
          <span class="logo">garden</span>
          <nav aria-label="Sections">
            <button
              class="tab"
              aria-current=${route === 'home' ? 'page' : nothing}
              @click=${this.handleHomeSelected}
            >
              channels
            </button>
            <button
              class="tab"
              aria-current=${onUnsorted ? 'page' : nothing}
              @click=${this.handleUnsortedSelected}
            >
              unsorted${unsorted > 0 ? ` ${unsorted}` : ''}
            </button>
            <button
              class="tab"
              aria-current=${onTime ? 'page' : nothing}
              @click=${this.handleTimeSelected}
            >
              time
            </button>
          </nav>
          <div class="ground" role="group" aria-label="Ground">
            <garden-tooltip text="toned paper" position="bottom-end">
              <button
                class="swatch toned"
                aria-label="Toned paper"
                aria-pressed=${this.ground === 'toned' ? 'true' : 'false'}
                @click=${this.chooseToned}
              ></button>
            </garden-tooltip>
            <garden-tooltip text="neutral grey" position="bottom-end">
              <button
                class="swatch neutral"
                aria-label="Neutral grey"
                aria-pressed=${this.ground === 'neutral' ? 'true' : 'false'}
                @click=${this.chooseNeutral}
              ></button>
            </garden-tooltip>
          </div>
          ${this.windowControls
            ? html`
                <div class="window-controls" role="group" aria-label="Window">
                  <garden-tooltip text="minimise" position="bottom-end">
                    <button
                      class="window-control"
                      aria-label="Minimise"
                      @click=${this.handleMinimize}
                    >
                      <svg viewBox="0 0 11 11" width="11" height="11" aria-hidden="true">
                        <line x1="1.5" y1="5.5" x2="9.5" y2="5.5"></line>
                      </svg>
                    </button>
                  </garden-tooltip>
                  <garden-tooltip text="maximise" position="bottom-end">
                    <button
                      class="window-control"
                      aria-label="Maximise"
                      @click=${this.handleMaximize}
                    >
                      <svg viewBox="0 0 11 11" width="11" height="11" aria-hidden="true">
                        <rect x="1.5" y="1.5" width="8" height="8"></rect>
                      </svg>
                    </button>
                  </garden-tooltip>
                  <garden-tooltip text="close" position="bottom-end">
                    <button
                      class="window-control close"
                      aria-label="Close"
                      @click=${this.handleClose}
                    >
                      <svg viewBox="0 0 11 11" width="11" height="11" aria-hidden="true">
                        <line x1="1.5" y1="1.5" x2="9.5" y2="9.5"></line>
                        <line x1="9.5" y1="1.5" x2="1.5" y2="9.5"></line>
                      </svg>
                    </button>
                  </garden-tooltip>
                </div>
              `
            : nothing}
        </header>

        <div class="body">
          <aside aria-label="Channels">
            <div class="side-title">channels</div>
            ${this.channels.length === 0
              ? html`<div class="side-empty">none yet</div>`
              : this.channels.map(
                  (channel) => html`
                    <button
                      class="side-link"
                      aria-current=${channel.id === activeChannel ? 'page' : nothing}
                      @click=${() => this.navigateTo('channel', { id: channel.id })}
                    >
                      ${channel.title}
                    </button>
                  `
                )}
          </aside>

          <main>
            ${this.error ? html`<div class="error">${this.error}</div>` : null}
            ${this.loading
              ? html`<div class="loading">Loading...</div>`
              : this.renderCurrentRoute()}
          </main>
        </div>
      </div>
    `;
  }

  private renderCurrentRoute() {
    switch (this.route.name) {
      case 'home':
        return html`
          <garden-home-page
            .channels=${this.channels}
            .unsortedCount=${this.unsortedBlocks.length}
            @garden:unsorted-selected=${this.handleUnsortedSelected}
            @garden:channel-created=${this.handleChannelCreated}
            @garden:channel-deleted=${this.handleChannelDeleted}
            @garden:channel-selected=${this.handleChannelSelected}
          ></garden-home-page>
        `;
      case 'channel':
        return html`
          <garden-channel-page
            .channel=${this.currentChannel}
            .blocks=${this.blocksInChannel}
            @garden:block-created=${this.handleBlockCreated}
            @garden:block-deleted=${this.handleBlockDeleted}
            @garden:blocks-updated=${this.handleBlockCreated}
            @garden:navigate-block=${this.handleBlockSelected}
            @garden:navigate-channel=${this._handleNavigateToChannel}
          ></garden-channel-page>
        `;
      case 'unsorted':
        return html`
          <garden-channel-page
            unsorted
            .channel=${null}
            .blocks=${this.unsortedBlocks}
            @garden:blocks-updated=${this.handleBlockCreated}
            @garden:navigate-block=${this.handleBlockSelected}
          ></garden-channel-page>
        `;
      case 'time':
        return html`
          <garden-timeline-page
            .channels=${this.channels}
            .view=${this.timelineView}
            @garden:timeline-change=${this.handleTimelineChange}
            @garden:navigate-period=${this.handlePeriodSelected}
          ></garden-timeline-page>
        `;
      case 'period': {
        const words = this.periodWords(this.route.period);
        return html`
          <garden-channel-page
            unsorted
            .channel=${null}
            .heading=${words.heading}
            .note=${words.note}
            .blocks=${this.periodBlocks}
            @garden:blocks-updated=${this.handleBlockCreated}
            @garden:navigate-block=${this.handleBlockSelected}
          ></garden-channel-page>
        `;
      }
      case 'block':
        return html`
          <garden-block-page
            .block=${this.currentBlock}
            .channels=${this.channelsForBlock}
            .sourceChannel=${this.sourceChannel}
            @garden:notes-update=${this.handleNotesUpdate}
            @garden:metadata-update=${this.handleMetadataUpdate}
            @garden:navigate-channel=${this._handleNavigateToChannel}
            @garden:block-connected=${this.handleBlockConnected}
            @garden:block-removed=${this.handleBlockRemoved}
          ></garden-block-page>
        `;
      default:
        return html`<div>Not found</div>`;
    }
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'garden-app-shell': GardenAppShell;
  }
}
