import { html, css, CSSResultGroup, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { GardenView } from '../GardenView.js';
import {
  garden,
  GardenError,
  getMediaAssetUrlSync,
  blockDisplayName,
  formatDay,
} from '@garden/types';
import type {
  Channel,
  Block,
  BlockUpdate,
  NewBlock,
  BlockContent,
  MediaImportResult,
} from '@garden/types';
import { emptyMetadataValues } from '@garden/components';
import type {
  ImportContentType,
  MediaSubtype,
  ImportFormValues,
  MetadataValues,
  PickableChannel,
} from '@garden/components';
import { listAllChannels, errorText } from '../lib/sorting.js';
import { appDataDir } from '@tauri-apps/api/path';

// Import components for side effects
import '@garden/components';

/**
 * Channel detail page showing blocks within the channel.
 *
 * Events:
 * - garden:block-created: When a new block is created and connected
 * - garden:block-deleted: When a block is disconnected from the channel
 * - garden:blocks-updated: When a source was set for the selected blocks
 * - garden:navigate-block: When a block is clicked to view its detail page
 */
type ChannelView = 'grid' | 'index';

const VIEW_KEY = 'garden.channel-view';

/** How long an opened block must stay open before its other channels are read. */
const ALSO_IN_DELAY_MS = 150;

/** The layout last chosen, remembered between visits. */
function readView(): ChannelView {
  try {
    return localStorage.getItem(VIEW_KEY) === 'index' ? 'index' : 'grid';
  } catch {
    return 'grid';
  }
}

@customElement('garden-channel-page')
export class GardenChannelPage extends GardenView {
  static override styles: CSSResultGroup = [
    GardenView.sharedStyles,
    css`
      .header {
        margin-bottom: var(--garden-space-6);
      }

      .title {
        margin: 0;
        font-size: var(--garden-text-3xl);
        font-weight: 500;
        letter-spacing: -0.01em;
      }

      .meta {
        font-family: var(--garden-font-mono);
        color: var(--garden-fg-muted);
      }

      .title-row {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: var(--garden-space-2) var(--garden-space-6);
        min-width: 0;
      }

      .description {
        color: var(--garden-fg-muted);
        max-width: 62ch;
        margin-top: var(--garden-space-2);
        margin-bottom: 0;
      }

      /* Header with title and actions */
      .header-row {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: var(--garden-space-3);
      }

      .add-button {
        flex-shrink: 0;
        width: 20px;
        height: 20px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--garden-fg-muted);
        font-size: var(--garden-text-sm);
        font-family: var(--garden-font-ui);
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all var(--garden-duration-fast) var(--garden-ease-out);
      }

      .add-button:hover {
        border-color: var(--garden-fg);
        color: var(--garden-fg);
      }

      .add-button:active {
        background-color: var(--garden-fg);
        color: var(--garden-bg);
      }

      .add-button:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }

      /* Header actions: select mode and its tools */
      .header-actions {
        display: flex;
        align-items: center;
        gap: var(--garden-space-2);
        flex-shrink: 0;
      }

      .selection-count {
        font-family: var(--garden-font-mono);
        font-size: var(--garden-text-sm);
        color: var(--garden-fg-muted);
        margin-right: var(--garden-space-2);
      }

      /* Grid: equal square cells in rows, so the order reads left to right */
      .grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
        gap: var(--garden-space-6) var(--garden-space-5);
      }

      .block-card {
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-2);
        min-width: 0;
        cursor: pointer;
      }

      .block-card:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 4px;
      }

      /* The cell holds the block whole; nothing is cropped */
      .cell {
        position: relative;
        aspect-ratio: 1 / 1;
        box-sizing: border-box;
        padding: var(--garden-space-2);
        border: 1px solid var(--garden-line);
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
      }

      .block-card:hover .cell {
        border-color: var(--garden-fg-muted);
      }

      .block-card.selected .cell {
        border-color: var(--garden-signal);
        background: var(--garden-bg-hover);
      }

      .select-mark {
        position: absolute;
        top: var(--garden-space-2);
        left: var(--garden-space-2);
        z-index: 1;
        width: 18px;
        height: 18px;
        display: flex;
        align-items: center;
        justify-content: center;
        border: 1px solid var(--garden-line);
        background: var(--garden-bg);
        color: var(--garden-bg);
        font-size: var(--garden-text-sm);
        line-height: 1;
      }

      .block-card.selected .select-mark {
        border-color: var(--garden-signal);
        background: var(--garden-signal);
      }

      .cell img,
      .cell video {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
      }

      .cell-loading {
        color: var(--garden-fg-disabled);
      }

      /* Text and link blocks get the same cell as a picture */
      .text-preview {
        align-self: stretch;
        width: 100%;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      .text-preview-title {
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }

      .text-preview-body {
        flex: 1;
        margin-top: var(--garden-space-2);
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
        white-space: pre-wrap;
        word-break: break-word;
        overflow: hidden;
      }

      .text-preview-url {
        margin-top: auto;
        padding-top: var(--garden-space-2);
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
        word-break: break-all;
      }

      .audio-preview {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--garden-space-2);
        color: var(--garden-fg-muted);
      }

      .audio-icon {
        font-size: var(--garden-text-2xl);
      }

      /* Caption beneath the cell: number and title, then the source */
      .caption {
        display: flex;
        gap: var(--garden-space-2);
        align-items: baseline;
      }

      .caption-num {
        font-family: var(--garden-font-mono);
        flex-shrink: 0;
        min-width: 2ch;
        color: var(--garden-fg-muted);
      }

      .caption-title,
      .caption-source {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .caption-title {
        flex: 1;
      }

      .caption-source-row {
        font-family: var(--garden-font-mono);
        display: flex;
        justify-content: space-between;
        gap: var(--garden-space-2);
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
      }

      .caption-source-row.numbered {
        padding-left: calc(2ch + var(--garden-space-2));
      }

      .remove-link {
        flex-shrink: 0;
        font: inherit;
        color: var(--garden-fg-muted);
        background: transparent;
        border: 0;
        padding: 0;
        cursor: pointer;
        visibility: hidden;
      }

      .block-card:hover .remove-link,
      .block-card:focus-within .remove-link {
        visibility: visible;
      }

      .remove-link:hover {
        color: var(--garden-fg);
        outline: 1px solid var(--garden-line);
        outline-offset: 3px;
      }

      .remove-link:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }

      /* View switch: grid or index */
      .view-switch {
        display: flex;
        gap: var(--garden-space-1);
        margin-right: var(--garden-space-3);
      }

      .view-tab,
      .text-button {
        font: inherit;
        color: var(--garden-fg-muted);
        background: transparent;
        border: 0;
        cursor: pointer;
      }

      .view-tab {
        padding: var(--garden-space-1) var(--garden-space-3);
      }

      .view-tab:hover {
        color: var(--garden-fg);
        box-shadow: inset 0 0 0 1px var(--garden-line);
      }

      .view-tab[aria-pressed='true'] {
        color: var(--garden-fg);
        background: var(--garden-bg-selected);
      }

      .view-tab:focus-visible,
      .text-button:focus-visible,
      .row:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: -2px;
      }

      /* Index: one line per block, with its source in columns */
      .index-scroll {
        overflow-x: auto;
      }

      .index {
        min-width: 720px;
      }

      .index-head,
      .row {
        display: grid;
        grid-template-columns:
          3ch 3ch 10ch minmax(0, 2.2fr) minmax(0, 2fr) 6ch minmax(0, 1.1fr)
          2ch;
        gap: var(--garden-space-4);
        padding: var(--garden-space-2);
        align-items: baseline;
      }

      .index-head {
        color: var(--garden-fg-muted);
        border-bottom: 1px solid var(--garden-fg);
      }

      .row {
        border-bottom: 1px solid var(--garden-line);
        cursor: pointer;
      }

      .row:hover {
        box-shadow: inset 0 0 0 1px var(--garden-line);
      }

      .row.open,
      .row.selected {
        background: var(--garden-bg-selected);
      }

      .row > span {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .row .dim {
        font-family: var(--garden-font-mono);
        color: var(--garden-fg-muted);
      }

      .row .none {
        color: var(--garden-fg-disabled);
      }

      .row .mark {
        color: var(--garden-signal);
      }

      /* A block opened in place, under its row */
      .drawer {
        display: flex;
        flex-wrap: wrap;
        gap: var(--garden-space-8);
        padding: var(--garden-space-6) var(--garden-space-2) var(--garden-space-6)
          calc(6ch + 2 * var(--garden-space-4) + var(--garden-space-2));
        border-bottom: 1px solid var(--garden-fg);
      }

      .drawer-media {
        flex: 0 1 320px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-2);
      }

      .drawer-media .cell {
        aspect-ratio: auto;
        min-height: 160px;
        max-height: 60vh;
        padding: 0;
        border: 0;
        justify-content: flex-start;
        align-items: flex-start;
      }

      .drawer-media .cell img,
      .drawer-media .cell video {
        max-height: 60vh;
        border: 1px solid var(--garden-line);
      }

      .drawer-body {
        flex: 1 1 320px;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-4);
      }

      .drawer-title {
        margin: 0;
        font-size: var(--garden-text-xl);
        font-weight: 500;
      }

      .drawer-notes {
        margin: 0;
        max-width: 56ch;
        white-space: pre-wrap;
      }

      .facts {
        margin: 0;
        display: grid;
        grid-template-columns: 10ch minmax(0, 1fr);
        gap: var(--garden-space-1) var(--garden-space-4);
      }

      .facts dt {
        font-family: var(--garden-font-mono);
        color: var(--garden-fg-muted);
      }

      .facts dd {
        margin: 0;
        min-width: 0;
        overflow-wrap: anywhere;
      }

      .facts dd.data {
        font-family: var(--garden-font-mono);
      }

      /* The other channels a block is in: names to follow, side by side */
      .also-in {
        display: flex;
        flex-wrap: wrap;
        gap: var(--garden-space-1) var(--garden-space-2);
      }

      /* Padded so the hover fill has room, and pulled left by the same
         amount so the first name still sits on the values' edge */
      .also-in {
        margin-left: calc(-1 * var(--garden-space-2));
      }

      .also-in .text-button {
        color: var(--garden-fg);
        text-align: left;
        padding: 0 var(--garden-space-2);
      }

      .also-in .text-button:hover {
        box-shadow: inset 0 0 0 1px var(--garden-line);
        outline: none;
      }

      .also-in .text-button:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .drawer-actions {
        display: flex;
        flex-wrap: wrap;
        gap: var(--garden-space-2);
      }

      .drawer-foot {
        display: flex;
        justify-content: space-between;
        gap: var(--garden-space-4);
        margin-top: auto;
        color: var(--garden-fg-muted);
      }

      .text-button {
        padding: 0;
      }

      .text-button:hover {
        color: var(--garden-fg);
        outline: 1px solid var(--garden-line);
        outline-offset: 3px;
      }

      .pager {
        font-family: var(--garden-font-mono);
        display: flex;
        align-items: center;
        gap: var(--garden-space-4);
        margin-top: var(--garden-space-6);
        color: var(--garden-fg-muted);
      }

      .empty-slot {
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-1);
        padding: var(--garden-space-8) 0;
        color: var(--garden-fg-muted);
      }

      .error {
        padding: var(--garden-space-3);
        background: var(--garden-fg);
        color: var(--garden-bg);
        margin-bottom: var(--garden-space-4);
      }

    `,
  ];

  @property({ type: Object })
  channel: Channel | null = null;

  @property({ type: Array })
  blocks: Block[] = [];

  /** Show the blocks that are in no channel, instead of a channel. */
  @property({ type: Boolean })
  unsorted = false;

  /**
   * With `unsorted`, show some other gathering of blocks that is not a
   * channel, such as a month of the timeline: its name, and a line saying
   * what it is.
   */
  @property()
  heading = '';

  @property()
  note = '';

  @state()
  private error: string | null = null;

  /** The channel picker: closed, adding to a channel, or moving to one */
  @state()
  private _picking: 'add' | 'move' | null = null;

  @state()
  private _pickerChannels: PickableChannel[] = [];

  @state()
  private _deleteConfirmOpen = false;

  @state()
  private currentPage = 1;

  @state()
  private _importModalOpen = false;

  @state()
  private _removeConfirmOpen = false;

  @state()
  private _blockToRemove: Block | null = null;

  @state()
  private appDataPath: string | null = null;

  /** How the blocks are laid out: cells in a grid, or lines in an index */
  @state()
  private _view: ChannelView = readView();

  /** The block opened in place in the index, if any */
  @state()
  private _openId: string | null = null;

  /** The other channels the open block is in, and the block they were read for */
  @state()
  private _alsoIn: { blockId: string; channels: Channel[] } | null = null;

  /** Select mode: clicking a card picks it instead of opening it */
  @state()
  private _selecting = false;

  /** IDs of the picked blocks; kept across pages */
  @state()
  private _selected: ReadonlySet<string> = new Set();

  @state()
  private _sourceModalOpen = false;

  /** The batch dialog always opens empty. One object, so that a re-render
   *  of this page does not reset what is being typed. */
  private readonly _emptySource = emptyMetadataValues();

  private readonly pageSize = 48;

  private _keydownHandler = this._handleGlobalKeydown.bind(this);

  override async connectedCallback() {
    super.connectedCallback();
    // Resolve app data path once for sync media URL conversion
    try {
      this.appDataPath = await appDataDir();
    } catch {
      // May fail in non-Tauri environment, that's ok
      console.warn('[GardenChannelPage] Could not resolve appDataDir');
    }

    // Add keyboard shortcut listener
    window.addEventListener('keydown', this._keydownHandler);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this._keydownHandler);
    if (this._alsoInTimer !== null) clearTimeout(this._alsoInTimer);
    this._alsoInTimer = null;
    this._alsoInAsk++;
  }

  private _handleGlobalKeydown(e: KeyboardEvent) {
    // Don't trigger when typing in inputs
    if (this._isInputFocused()) return;

    if (this._openId && !this._dialogOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this._openId = null;
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        this._stepOpen(e.key === 'ArrowDown' ? 1 : -1);
        return;
      }
    }

    // Super+N to open import modal
    if (!this.unsorted && (e.metaKey || e.ctrlKey) && e.key === 'n') {
      e.preventDefault();
      this._openImportModal();
    }
  }

  private _isInputFocused(): boolean {
    const active = this.shadowRoot?.activeElement || document.activeElement;
    if (!active) return false;
    const tagName = active.tagName.toLowerCase();
    return (
      tagName === 'input' ||
      tagName === 'textarea' ||
      (active as HTMLElement).isContentEditable
    );
  }

  private _openImportModal = () => {
    this._importModalOpen = true;
  };

  private _closeImportModal = () => {
    this._importModalOpen = false;
  };

  private _handleImport = async (
    e: CustomEvent<{
      type: ImportContentType;
      mediaSubtype: MediaSubtype;
      input: string;
      formValues: ImportFormValues;
    }>
  ) => {
    const { type: contentType, mediaSubtype, input: inputValue, formValues } = e.detail;
    if (!this.channel) return;

    try {
      let content: BlockContent;

      if (contentType === 'url-media' && mediaSubtype) {
        // Import media from URL first
        const result = await garden.media.importFromUrl(inputValue.trim());
        content = this.mediaResultToBlockContent(result, inputValue.trim());
      } else if (contentType === 'url-webpage') {
        content = {
          type: 'link',
          url: inputValue.trim(),
          title: formValues.title || null,
          description: null,
          alt_text: null,
        };
      } else {
        // Text content
        content = {
          type: 'text',
          body: inputValue.trim(),
        };
      }

      const newBlock: NewBlock = {
        content,
        source_url: formValues.sourceUrl || null,
        source_title: formValues.title || null,
        creator: formValues.creator || null,
        original_date: formValues.originalDate || null,
        source_page: null,
        source_place: null,
        title: null,
        notes: formValues.notes || null,
      };
      const block = await garden.blocks.create(newBlock);

      // Connect the block to this channel
      await garden.connections.connect(block.id, this.channel.id);

      this._importModalOpen = false;
      this.error = null;
      this.emit('block-created', { block });
    } catch (e) {
      const errorMessage = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
      this.error = errorMessage;

      // Notify the modal of the error so it can reset its state
      const modal = this.shadowRoot?.querySelector('garden-import-modal') as { importError?: (msg: string) => void } | null;
      modal?.importError?.(errorMessage);
    }
  };

  private mediaResultToBlockContent(result: MediaImportResult, originalUrl: string): BlockContent {
    if (result.mime_type.startsWith('image/')) {
      return {
        type: 'image',
        file_path: result.file_path,
        original_url: originalUrl,
        width: result.width ?? null,
        height: result.height ?? null,
        mime_type: result.mime_type,
        alt_text: null,
      };
    } else if (result.mime_type.startsWith('video/')) {
      return {
        type: 'video',
        file_path: result.file_path,
        original_url: originalUrl,
        width: result.width ?? null,
        height: result.height ?? null,
        duration: result.duration ?? null,
        mime_type: result.mime_type,
        alt_text: null,
      };
    } else if (result.mime_type.startsWith('audio/')) {
      return {
        type: 'audio',
        file_path: result.file_path,
        original_url: originalUrl,
        duration: result.duration ?? null,
        mime_type: result.mime_type,
        title: null,
        artist: null,
      };
    }
    throw new Error(`Unsupported media type: ${result.mime_type}`);
  }

  private _openRemoveConfirm(block: Block, e: Event) {
    e.stopPropagation();
    this._blockToRemove = block;
    this._removeConfirmOpen = true;
  }

  private _closeRemoveConfirm = () => {
    this._removeConfirmOpen = false;
    this._blockToRemove = null;
  };

  private _handleRemoveConfirm = async () => {
    if (!this._blockToRemove || !this.channel) return;
    const blockId = this._blockToRemove.id;
    this._closeRemoveConfirm();

    try {
      await garden.connections.disconnect(blockId, this.channel.id);
      this.error = null;
      this.emit('block-deleted', { id: blockId });
    } catch (e) {
      this.error = e instanceof GardenError ? `${e.code}: ${e.message}` : String(e);
    }
  };

  /**
   * The blocks in the order they are shown, newest first. A block in a
   * channel carries its number there, counted from the first one added.
   */
  private get orderedBlocks(): { block: Block; num: number | null }[] {
    if (this.unsorted) return this.blocks.map((block) => ({ block, num: null }));
    return this.blocks.map((block, i) => ({ block, num: i + 1 })).reverse();
  }

  private get pageCount(): number {
    return Math.max(1, Math.ceil(this.blocks.length / this.pageSize));
  }

  private get paginatedBlocks(): { block: Block; num: number | null }[] {
    const page = Math.min(this.currentPage, this.pageCount);
    const start = (page - 1) * this.pageSize;
    return this.orderedBlocks.slice(start, start + this.pageSize);
  }

  private _turnPage(by: number) {
    this.currentPage = Math.min(this.pageCount, Math.max(1, this.currentPage + by));
  }

  private _newerPage = () => this._turnPage(-1);

  private _olderPage = () => this._turnPage(1);

  private handleBlockClick = (block: Block) => {
    if (this._selecting) {
      this._toggleSelected(block.id);
      return;
    }
    if (this._view === 'index') {
      this._openId = this._openId === block.id ? null : block.id;
      return;
    }
    this.emit('navigate-block', { blockId: block.id });
  };

  private _setGridView = () => this._setView('grid');

  private _setIndexView = () => this._setView('index');

  private _setView(view: ChannelView) {
    this._view = view;
    this._openId = null;
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      // Storage may be unavailable; the choice then lasts for this visit.
    }
  }

  /** Counts lookups, so only the answer to the newest one is kept. */
  private _alsoInAsk = 0;

  private _alsoInTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Read the open block's other channels. The lookup waits a moment, so
   * stepping through the list with the arrow keys asks once, for the block
   * the reader stops on.
   */
  private _loadAlsoIn() {
    const ask = ++this._alsoInAsk;
    if (this._alsoInTimer !== null) clearTimeout(this._alsoInTimer);
    this._alsoInTimer = null;

    const blockId = this._openId;
    // A block in Unsorted is in no channel: there is nothing to ask.
    if (!blockId || this.unsorted) {
      this._alsoIn = null;
      return;
    }
    if (this._alsoIn?.blockId !== blockId) this._alsoIn = null;

    this._alsoInTimer = setTimeout(async () => {
      this._alsoInTimer = null;
      try {
        const all = await garden.connections.getChannelsForBlock(blockId);
        // A newer lookup has begun, for this block or another: drop this one.
        if (ask !== this._alsoInAsk) return;
        this._alsoIn = { blockId, channels: all.filter((c) => c.id !== this.channel?.id) };
      } catch {
        // The line is a convenience: without it the drawer is still whole.
        if (ask === this._alsoInAsk) this._alsoIn = null;
      }
    }, ALSO_IN_DELAY_MS);
  }

  private _goToChannel = (e: Event) => {
    const channelId = (e.currentTarget as HTMLElement).dataset.channel;
    if (channelId) this.emit('navigate-channel', { channelId });
  };

  private _closeDrawer = () => {
    this._openId = null;
  };

  private _openBlockPage = () => {
    if (this._openId) this.emit('navigate-block', { blockId: this._openId });
  };

  /** Open the block before or after the open one, turning the page if needed. */
  private _stepOpen(by: number) {
    const ordered = this.orderedBlocks;
    const at = ordered.findIndex(({ block }) => block.id === this._openId);
    const next = ordered[at + by];
    if (at < 0 || !next) return;
    this._openId = next.block.id;
    this.currentPage = Math.floor((at + by) / this.pageSize) + 1;
  }

  private get _dialogOpen(): boolean {
    return (
      this._picking !== null ||
      this._deleteConfirmOpen ||
      this._sourceModalOpen ||
      this._removeConfirmOpen ||
      this._importModalOpen
    );
  }

  /** IDs of the picked blocks that are still in the channel, in order. */
  private get _selectedIds(): string[] {
    if (!this._selecting && this._openId) {
      // The actions in an open drawer work on that one block.
      return this.blocks.some((b) => b.id === this._openId) ? [this._openId] : [];
    }
    return this.blocks.filter((b) => this._selected.has(b.id)).map((b) => b.id);
  }

  override willUpdate(changedProperties: Map<string, unknown>) {
    // A selection belongs to one channel.
    if (changedProperties.has('channel')) {
      const previous = changedProperties.get('channel') as Channel | null | undefined;
      if (previous && previous.id !== this.channel?.id) {
        this._stopSelecting();
        this._openId = null;
      }
    }
    if (changedProperties.has('blocks') && this._openId) {
      if (!this.blocks.some((b) => b.id === this._openId)) this._openId = null;
    }
    // The open block's other channels are read when it opens, and again when
    // the blocks change, since adding or moving it changes the answer.
    if (changedProperties.has('_openId') || changedProperties.has('blocks')) {
      this._loadAlsoIn();
    }
    if (changedProperties.has('unsorted') && changedProperties.get('unsorted') !== undefined) {
      this._stopSelecting();
    }
  }

  private _startSelecting = () => {
    this._selecting = true;
    this._openId = null;
  };

  private _stopSelecting = () => {
    this._selecting = false;
    this._selected = new Set();
    this._sourceModalOpen = false;
    this._picking = null;
    this._deleteConfirmOpen = false;
  };

  private _openAddPicker = () => this._openPicker('add');
  private _openMovePicker = () => this._openPicker('move');

  private async _openPicker(mode: 'add' | 'move') {
    if (this._selectedIds.length === 0) return;
    try {
      const channels = await listAllChannels();
      this._pickerChannels = channels
        .filter((c) => c.id !== this.channel?.id)
        .map((c) => ({ id: c.id, title: c.title }));
      this._picking = mode;
    } catch (e) {
      this.error = errorText(e);
    }
  }

  private _closePicker = () => {
    this._picking = null;
  };

  private _handleChannelPick = (e: CustomEvent<{ channelId: string }>) => {
    this._putSelectedInto(e.detail.channelId);
  };

  private _handleChannelPickNew = async (e: CustomEvent<{ title: string }>) => {
    try {
      const channel = await garden.channels.create({ title: e.detail.title, description: null });
      await this._putSelectedInto(channel.id);
    } catch (err) {
      this._picking = null;
      this.error = errorText(err);
    }
  };

  /** Add the picked blocks to a channel; when moving, take them out of this one. */
  private async _putSelectedInto(channelId: string) {
    const ids = this._selectedIds;
    const from = this._picking === 'move' ? this.channel?.id : undefined;
    this._picking = null;
    if (ids.length === 0) return;

    try {
      await garden.connections.addBlocks(ids, channelId, from);
      this.error = null;
      this._stopSelecting();
      this.emit('blocks-updated', { ids });
    } catch (e) {
      this.error = errorText(e);
    }
  }

  private _openDeleteConfirm = () => {
    if (this._selectedIds.length > 0) this._deleteConfirmOpen = true;
  };

  private _closeDeleteConfirm = () => {
    this._deleteConfirmOpen = false;
  };

  private _handleDeleteConfirm = async () => {
    const ids = this._selectedIds;
    this._deleteConfirmOpen = false;
    if (ids.length === 0) return;

    try {
      await garden.blocks.deleteBatch(ids);
      this.error = null;
      this._stopSelecting();
      this.emit('blocks-updated', { ids });
    } catch (e) {
      this.error = errorText(e);
    }
  };

  private _toggleSelected(id: string) {
    const next = new Set(this._selected);
    if (!next.delete(id)) next.add(id);
    this._selected = next;
  }

  /** Pick every block in the channel, or none if all are picked already. */
  private _toggleSelectAll = () => {
    const all = this.blocks.length > 0 && this._selectedIds.length === this.blocks.length;
    this._selected = all ? new Set() : new Set(this.blocks.map((b) => b.id));
  };

  private _openSourceModal = () => {
    if (this._selectedIds.length > 0) this._sourceModalOpen = true;
  };

  private _closeSourceModal = () => {
    this._sourceModalOpen = false;
  };

  /**
   * Give the picked blocks a shared source. Only the fields that were
   * filled in are set; the rest stay as they are on each block.
   */
  private _handleSourceSave = async (e: CustomEvent<{ values: MetadataValues }>) => {
    const { values } = e.detail;
    const update: BlockUpdate = {};
    if (values.sourceUrl) update.source_url = { action: 'set', value: values.sourceUrl };
    if (values.sourceTitle) update.source_title = { action: 'set', value: values.sourceTitle };
    if (values.creator) update.creator = { action: 'set', value: values.creator };
    if (values.originalDate) update.original_date = { action: 'set', value: values.originalDate };
    if (values.sourcePlace) update.source_place = { action: 'set', value: values.sourcePlace };

    const ids = this._selectedIds;
    this._sourceModalOpen = false;
    if (ids.length === 0 || Object.keys(update).length === 0) return;

    try {
      await garden.blocks.updateBatch(ids, update);
      this.error = null;
      this._stopSelecting();
      this.emit('blocks-updated', { ids });
    } catch (err) {
      this.error = err instanceof GardenError ? `${err.code}: ${err.message}` : String(err);
    }
  };

  /** Where a block came from, for the line under its title. */
  private _sourceLine(block: Block): string {
    const parts: string[] = [];
    const named = blockDisplayName(block) === block.source_title;
    if (block.source_title && !named) parts.push(block.source_title);
    if (block.source_page) parts.push(`p. ${block.source_page}`);
    if (block.source_place) parts.push(block.source_place);
    return parts.length > 0 ? parts.join(' · ') : formatDay(block.created_at);
  }

  private getMediaUrl(filePath: string): string | null {
    if (!this.appDataPath) return null;
    return getMediaAssetUrlSync(filePath, this.appDataPath);
  }

  private renderBlockCard(block: Block) {
    const content = block.content;

    if (content.type === 'image') {
      const url = this.getMediaUrl(content.file_path);
      return html`
        ${url
          ? html`<img src=${url} alt=${content.alt_text || ''} loading="lazy" decoding="async" />`
          : html`<span class="cell-loading">Loading...</span>`}
      `;
    }

    if (content.type === 'video') {
      const url = this.getMediaUrl(content.file_path);
      return html`
        ${url
          ? html`<video src=${url} muted preload="metadata"></video>`
          : html`<span class="cell-loading">Loading...</span>`}
      `;
    }

    if (content.type === 'audio') {
      return html`
        <div class="audio-preview">
          <span class="audio-icon" aria-hidden="true">♫</span>
          <span>audio</span>
        </div>
      `;
    }

    if (content.type === 'text') {
      const lines = content.body.split('\n');
      const title = lines[0].length > 60 ? lines[0].slice(0, 57) + '...' : lines[0];
      const body = lines.slice(1).join('\n').trim();
      return html`
        <div class="text-preview">
          <div class="text-preview-title">${title}</div>
          ${body ? html`<div class="text-preview-body">${body}</div>` : nothing}
        </div>
      `;
    }

    if (content.type === 'link') {
      const hostname = new URL(content.url).hostname;
      return html`
        <div class="text-preview">
          <div class="text-preview-title">${content.title || hostname}</div>
          ${content.description
            ? html`<div class="text-preview-body">${content.description}</div>`
            : nothing}
          <div class="text-preview-url">${hostname}</div>
        </div>
      `;
    }

    return html`<div class="text-preview"><div class="text-preview-title">Block</div></div>`;
  }

  private _renderPager() {
    if (this.pageCount <= 1) return nothing;
    return html`
                  <nav class="pager" aria-label="Pages">
                    <garden-button
                      variant="ghost"
                      size="sm"
                      ?disabled=${this.currentPage <= 1}
                      @click=${this._newerPage}
                    >
                      ← newer
                    </garden-button>
                    <span>${Math.min(this.currentPage, this.pageCount)} of ${this.pageCount}</span>
                    <garden-button
                      variant="ghost"
                      size="sm"
                      ?disabled=${this.currentPage >= this.pageCount}
                      @click=${this._olderPage}
                    >
                      older →
                    </garden-button>
                  </nav>
                `;
  }

  private _kind(block: Block): string {
    const kinds: Record<string, string> = {
      image: 'img',
      text: 'txt',
      link: 'url',
      video: 'vid',
      audio: 'aud',
    };
    return kinds[block.content.type] ?? '';
  }

  private _renderIndex() {
    return html`
      <div class="index-scroll">
        <div class="index">
          <div class="index-head" aria-hidden="true">
            <span>no.</span><span>kind</span><span>added</span><span>title</span>
            <span>source</span><span>page</span><span>found at</span><span></span>
          </div>
          <div role="list">
            ${this.paginatedBlocks.map(({ block, num }) => {
              const picked = this._selected.has(block.id);
              const open = !this._selecting && this._openId === block.id;
              return html`
                <div role="listitem">
                  <div
                    class="row ${open ? 'open' : ''} ${picked ? 'selected' : ''}"
                    role="button"
                    tabindex="0"
                    aria-expanded=${this._selecting ? nothing : String(open)}
                    aria-pressed=${this._selecting ? String(picked) : nothing}
                    @click=${() => this.handleBlockClick(block)}
                    @keydown=${(e: KeyboardEvent) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        this.handleBlockClick(block);
                      }
                    }}
                  >
                    <span class="dim">${num === null ? '' : String(num).padStart(2, '0')}</span>
                    <span class="dim">${this._kind(block)}</span>
                    <span class="dim">${formatDay(block.created_at)}</span>
                    <span>${blockDisplayName(block)}</span>
                    ${this._cell(block.source_title)} ${this._cell(block.source_page)}
                    ${this._cell(block.source_place)}
                    <span class="mark" aria-hidden="true">${picked ? '×' : ''}</span>
                  </div>
                  ${open ? this._renderDrawer(block) : nothing}
                </div>
              `;
            })}
          </div>
        </div>
      </div>
    `;
  }

  /** An index cell: the value, or a faint dash when there is none. */
  private _cell(value: string | null) {
    return value ? html`<span>${value}</span>` : html`<span class="none">—</span>`;
  }

  private _renderDrawer(block: Block) {
    const content = block.content;
    // The third entry marks data (dates, page numbers), which is set in mono.
    const facts: [string, string | null, boolean?][] = [
      ['source', block.source_title],
      ['by', block.creator],
      ['dated', block.original_date, true],
      ['page', block.source_page, true],
      ['found at', block.source_place],
      ['link', block.source_url ?? (content.type === 'link' ? content.url : null)],
      ['added', formatDay(block.created_at), true],
    ];
    const alsoIn = this._alsoIn?.blockId === block.id ? this._alsoIn.channels : [];
    return html`
      <section class="drawer" aria-label=${blockDisplayName(block)}>
        ${content.type === 'text'
          ? nothing
          : html`<div class="drawer-media"><div class="cell">${this.renderBlockCard(block)}</div></div>`}
        <div class="drawer-body">
          <h2 class="drawer-title">${blockDisplayName(block)}</h2>
          ${content.type === 'text' ? html`<p class="drawer-notes">${content.body}</p>` : nothing}
          ${block.notes ? html`<p class="drawer-notes">${block.notes}</p>` : nothing}
          <dl class="facts">
            ${facts
              .filter(([, value]) => value)
              .map(
                ([label, value, data]) =>
                  html`<dt>${label}</dt><dd class=${data ? 'data' : ''}>${value}</dd>`
              )}
            ${alsoIn.length > 0
              ? html`
                  <dt>also in</dt>
                  <dd class="also-in">
                    ${alsoIn.map(
                      (c) => html`
                        <button class="text-button" data-channel=${c.id} @click=${this._goToChannel}>
                          ${c.title}
                        </button>
                      `
                    )}
                  </dd>
                `
              : nothing}
          </dl>
          <div class="drawer-actions">
            <garden-button size="sm" @click=${this._openAddPicker}>Add to channel</garden-button>
            ${this.unsorted
              ? nothing
              : html`<garden-button size="sm" @click=${this._openMovePicker}>Move</garden-button>`}
            <garden-button size="sm" @click=${this._openSourceModal}>Set source</garden-button>
            <garden-button size="sm" @click=${this._openBlockPage}>Open page</garden-button>
            <garden-button variant="ghost" size="sm" @click=${this._openDeleteConfirm}>
              Delete
            </garden-button>
          </div>
          <div class="drawer-foot">
            <span>↑ ↓ to move through the list</span>
            <button class="text-button" @click=${this._closeDrawer}>close · esc</button>
          </div>
        </div>
      </section>
    `;
  }

  override render() {
    if (!this.channel && !this.unsorted) {
      return html`<div class="error">Channel not found</div>`;
    }
    const title = this.channel?.title ?? (this.heading || 'Unsorted');
    const count = this._selectedIds.length;
    const plural = count === 1 ? '' : 's';

    return html`
      ${this.error ? html`<div class="error">${this.error}</div>` : null}

      <div class="header">
        <div class="header-row">
          <div class="title-row">
            <h1 class="title">${title}</h1>
            <span class="meta">
              ${this.blocks.length} block${this.blocks.length === 1 ? '' : 's'}${this.blocks.length > 1
                ? ' · newest first'
                : ''}
            </span>
          </div>
          <div class="header-actions">
            ${this.blocks.length > 0
              ? html`
                  <div class="view-switch" role="group" aria-label="Layout">
                    <button
                      class="view-tab"
                      aria-pressed=${String(this._view === 'grid')}
                      @click=${this._setGridView}
                    >
                      grid
                    </button>
                    <button
                      class="view-tab"
                      aria-pressed=${String(this._view === 'index')}
                      @click=${this._setIndexView}
                    >
                      index
                    </button>
                  </div>
                `
              : nothing}
            ${this._selecting
              ? html`
                  <span class="selection-count">${this._selectedIds.length} selected</span>
                  <garden-button variant="ghost" size="sm" @click=${this._toggleSelectAll}>
                    ${this.blocks.length > 0 && this._selectedIds.length === this.blocks.length
                      ? 'None'
                      : 'All'}
                  </garden-button>
                  <garden-button
                    size="sm"
                    ?disabled=${this._selectedIds.length === 0}
                    @click=${this._openSourceModal}
                  >
                    Set source
                  </garden-button>
                  <garden-button size="sm" ?disabled=${count === 0} @click=${this._openAddPicker}>
                    Add to
                  </garden-button>
                  ${this.unsorted
                    ? nothing
                    : html`
                        <garden-button
                          size="sm"
                          ?disabled=${count === 0}
                          @click=${this._openMovePicker}
                        >
                          Move to
                        </garden-button>
                      `}
                  <garden-button
                    variant="ghost"
                    size="sm"
                    ?disabled=${count === 0}
                    @click=${this._openDeleteConfirm}
                  >
                    Delete
                  </garden-button>
                  <garden-button variant="ghost" size="sm" @click=${this._stopSelecting}>
                    Done
                  </garden-button>
                `
              : html`
                  ${this.blocks.length > 0
                    ? html`
                        <garden-button variant="ghost" size="sm" @click=${this._startSelecting}>
                          Select
                        </garden-button>
                      `
                    : nothing}
                  ${this.unsorted
                    ? nothing
                    : html`
                        <garden-tooltip text="add block" hint="ctrl+n" position="bottom-end">
                          <button
                            class="add-button"
                            @click=${this._openImportModal}
                            aria-label="Add block (Ctrl+N)"
                          >
                            +
                          </button>
                        </garden-tooltip>
                      `}
                `}
          </div>
        </div>
        ${this.channel?.description
          ? html`<p class="description">${this.channel.description}</p>`
          : null}
        ${this.unsorted
          ? html`<p class="description">
              ${this.heading
                ? this.note
                : 'Blocks that are in no channel. Add them to one, or delete them.'}
            </p>`
          : null}
      </div>

      ${this.blocks.length === 0
        ? html`
            <div class="empty-slot">
              ${this.unsorted
                ? html`<span>${this.heading ? 'Nothing here' : 'Nothing unsorted'}</span>`
                : html`
                    <span>No blocks in this channel yet</span>
                    <span>Press Ctrl+N or click + to add one</span>
                  `}
            </div>
          `
        : this._view === 'index'
          ? this._renderIndex()
          : html`
            <div class="grid" role="list">
              ${this.paginatedBlocks.map(({ block, num }) => {
                const picked = this._selected.has(block.id);
                return html`
                  <div role="listitem">
                    <div
                      class="block-card ${picked ? 'selected' : ''}"
                      @click=${() => this.handleBlockClick(block)}
                      role="button"
                      aria-pressed=${this._selecting ? String(picked) : nothing}
                      tabindex="0"
                      @keydown=${(e: KeyboardEvent) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          this.handleBlockClick(block);
                        }
                      }}
                    >
                      <div class="cell">
                        ${this._selecting
                          ? html`<span class="select-mark" aria-hidden="true"
                              >${picked ? '×' : ''}</span
                            >`
                          : nothing}
                        ${this.renderBlockCard(block)}
                      </div>
                      <div class="caption">
                        ${num === null
                          ? nothing
                          : html`<span class="caption-num">${String(num).padStart(2, '0')}</span>`}
                        <span class="caption-title">${blockDisplayName(block)}</span>
                      </div>
                      <div class="caption-source-row ${num === null ? '' : 'numbered'}">
                        <span class="caption-source">${this._sourceLine(block)}</span>
                        ${this.unsorted || this._selecting
                          ? nothing
                          : html`
                              <button
                                class="remove-link"
                                @click=${(e: Event) => this._openRemoveConfirm(block, e)}
                              >
                                remove
                              </button>
                            `}
                      </div>
                    </div>
                  </div>
                `;
              })}
            </div>
            ${this._renderPager()}
          `}
      ${this._view === 'index' && this.blocks.length > 0 ? this._renderPager() : nothing}

      ${this.channel
        ? html`
            <garden-import-modal
              .open=${this._importModalOpen}
              .channelId=${this.channel.id}
              .channelTitle=${this.channel.title}
              @garden:modal-close=${this._closeImportModal}
              @garden:import=${this._handleImport}
            ></garden-import-modal>
          `
        : nothing}

      <garden-channel-picker
        ?open=${this._picking !== null}
        .channels=${this._pickerChannels}
        modalTitle=${`${this._picking === 'move' ? 'Move' : 'Add'} ${count} Block${plural} to`}
        @garden:channel-pick=${this._handleChannelPick}
        @garden:channel-pick-new=${this._handleChannelPickNew}
        @garden:modal-close=${this._closePicker}
      ></garden-channel-picker>

      <garden-confirm-modal
        ?open=${this._deleteConfirmOpen}
        modalTitle=${`Delete ${count} Block${plural}`}
        message=${`Delete ${count === 1 ? 'this block' : `these ${count} blocks`} from Garden for good, from every channel? Scans in the imported folder are kept.`}
        confirmText="Delete"
        @garden:confirm=${this._handleDeleteConfirm}
        @garden:cancel=${this._closeDeleteConfirm}
        @garden:modal-close=${this._closeDeleteConfirm}
      ></garden-confirm-modal>

      <garden-metadata-modal
        ?open=${this._sourceModalOpen}
        batch
        .values=${this._emptySource}
        modalTitle=${`Set Source for ${this._selectedIds.length} Block${this._selectedIds.length === 1 ? '' : 's'}`}
        @garden:modal-close=${this._closeSourceModal}
        @garden:metadata-save=${this._handleSourceSave}
      ></garden-metadata-modal>

      <garden-confirm-modal
        ?open=${this._removeConfirmOpen}
        modalTitle="Remove Block"
        message="Remove this block from the channel? If it is in no other channel, it goes to Unsorted. "
        .itemName=${this._blockToRemove ? blockDisplayName(this._blockToRemove) : ''}
        confirmText="Remove"
        @garden:confirm=${this._handleRemoveConfirm}
        @garden:cancel=${this._closeRemoveConfirm}
        @garden:modal-close=${this._closeRemoveConfirm}
      ></garden-confirm-modal>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'garden-channel-page': GardenChannelPage;
  }
}
