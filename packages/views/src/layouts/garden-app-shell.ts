import { html, css, CSSResultGroup } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { GardenView } from '../GardenView.js';
import { garden, GardenError } from '@garden/types';
import type { Channel, Block, BlockUpdate } from '@garden/types';
import type { MetadataValues } from '@garden/components';

// Import components for side effects (custom element registration)
import '@garden/components';

export type Route =
  | { name: 'home' }
  | { name: 'channel'; id: string }
  | { name: 'unsorted' }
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
      }

      header {
        display: flex;
        align-items: center;
        gap: var(--garden-space-4);
        padding: var(--garden-space-3) var(--garden-space-4);
        border-bottom: 1px solid var(--garden-fg);
      }

      .logo {
        font-size: var(--garden-text-lg);
        font-weight: 700;
        text-decoration: none;
        color: var(--garden-fg);
        cursor: pointer;
      }

      .logo:hover {
        text-decoration: underline;
      }

      nav {
        display: flex;
        gap: var(--garden-space-3);
        margin-left: auto;
      }

      main {
        flex: 1;
        padding: var(--garden-space-4);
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

  /** Whether the block on show was opened from the unsorted view */
  private openedFromUnsorted = false;

  /** Stops listening for inbox imports. */
  private unlistenInbox: UnlistenFn | null = null;

  override connectedCallback() {
    super.connectedCallback();
    this.addEventListener('garden:navigate', this.handleNavigate as EventListener);
    this.addEventListener('garden:navigate-back', this.handleNavigateBack);
    this.loadInitialData();
    this.listenForInbox();
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.removeEventListener('garden:navigate', this.handleNavigate as EventListener);
    this.removeEventListener('garden:navigate-back', this.handleNavigateBack);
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
      case 'block':
        if (params?.id) {
          // Save the current channel as the source channel when navigating to a block
          this.sourceChannel = this.route.name === 'channel' ? this.currentChannel : null;
          this.openedFromUnsorted = this.route.name === 'unsorted';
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

  private handleLogoClick = () => {
    this.navigateTo('home');
  };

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
    }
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
    e: CustomEvent<{ blockId: string; values: MetadataValues }>
  ) => {
    const { blockId, values } = e.detail;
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
      update.source_url = field(values.sourceUrl);
      update.source_title = field(values.sourceTitle);
      update.creator = field(values.creator);
      update.original_date = field(values.originalDate);
      update.source_page = field(values.sourcePage);
      update.source_place = field(values.sourcePlace);
      // Note: notes is handled separately via handleNotesUpdate

      const updatedBlock = await garden.blocks.update(blockId, update as BlockUpdate);
      this.currentBlock = updatedBlock;
    } catch (e) {
      console.error('[handleMetadataUpdate] Error:', e);
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    }
  };

  private get showHeader(): boolean {
    // All pages now have their own breadcrumb headers
    return false;
  }

  override render() {
    return html`
      ${this.showHeader ? html`
        <header>
          <span class="logo" @click=${this.handleLogoClick}>Garden</span>
          <nav>
            <garden-button
              variant="ghost"
              size="sm"
              @click=${() => this.navigateTo('home')}
            >
              Channels
            </garden-button>
          </nav>
        </header>
      ` : null}

      ${this.error ? html`<div class="error">${this.error}</div>` : null}

      <main>
        ${this.loading
          ? html`<div class="loading">Loading...</div>`
          : this.renderCurrentRoute()}
      </main>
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
