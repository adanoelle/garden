import { html, css, CSSResultGroup, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { GardenView } from '../GardenView.js';
import { garden, GardenError, getMediaAssetUrlSync } from '@garden/types';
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
@customElement('garden-channel-page')
export class GardenChannelPage extends GardenView {
  static override styles: CSSResultGroup = [
    GardenView.sharedStyles,
    css`
      .header {
        margin-bottom: var(--garden-space-4);
        padding-bottom: var(--garden-space-4);
        border-bottom: 1px solid var(--garden-fg);
      }

      .breadcrumb {
        display: flex;
        align-items: center;
        gap: var(--garden-space-2);
        margin: 0;
        font-size: var(--garden-text-2xl);
        font-weight: 700;
      }

      .breadcrumb-link {
        color: var(--garden-fg-muted);
        cursor: pointer;
      }

      .breadcrumb-link:hover {
        color: var(--garden-fg);
        text-decoration: underline;
      }

      .breadcrumb-separator {
        color: var(--garden-fg-muted);
        font-weight: 400;
      }

      .breadcrumb-current {
        color: var(--garden-fg);
      }

      .description {
        color: var(--garden-fg-muted);
        margin-top: var(--garden-space-2);
        margin-bottom: 0;
      }

      /* Header with breadcrumb and add button */
      .header-row {
        display: flex;
        align-items: flex-start;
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
        font-family: var(--garden-font-mono);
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
        font-size: var(--garden-text-sm);
        color: var(--garden-fg-muted);
        margin-right: var(--garden-space-2);
      }

      /* A card picked in select mode */
      .block-card.selected {
        outline: 3px solid var(--garden-fg);
        outline-offset: -3px;
      }

      .select-mark {
        position: absolute;
        top: var(--garden-space-2);
        left: var(--garden-space-2);
        z-index: 1;
        width: 20px;
        height: 20px;
        display: flex;
        align-items: center;
        justify-content: center;
        border: 1px solid var(--garden-fg);
        background: var(--garden-bg);
        color: var(--garden-fg);
        font-family: var(--garden-font-mono);
        font-size: var(--garden-text-sm);
        line-height: 1;
      }

      .block-card.selected .select-mark {
        background: var(--garden-fg);
        color: var(--garden-bg);
      }

      /* Grid section */
      .grid-section {
        margin-top: var(--garden-space-4);
      }

      /* Fixed-size block card */
      .block-card {
        position: relative;
        cursor: pointer;
        aspect-ratio: 4 / 3;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--garden-fg);
        background: var(--garden-bg);
        transition: background-color var(--garden-duration-fast) var(--garden-ease-out);
      }

      .block-card:hover {
        background-image: var(--garden-dither-25);
        background-size: 4px 4px;
      }

      .block-card:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }

      /* Media preview container - fills the card */
      .media-preview {
        flex: 1;
        position: relative;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
        background: var(--garden-bg-subtle, var(--garden-skimming));
      }

      .media-preview img,
      .media-preview video {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }

      /* Title overlay for media blocks */
      .media-title-overlay {
        position: absolute;
        bottom: 0;
        left: 0;
        right: 0;
        padding: var(--garden-space-2) var(--garden-space-3);
        background: linear-gradient(transparent, rgba(0, 0, 0, 0.7));
        color: white;
        font-size: var(--garden-text-sm);
        font-weight: 500;
      }

      /* Text/link content preview */
      .text-preview {
        flex: 1;
        padding: var(--garden-space-3);
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }

      .text-preview-title {
        font-weight: 700;
        margin-bottom: var(--garden-space-2);
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }

      .text-preview-body {
        flex: 1;
        font-size: var(--garden-text-sm);
        color: var(--garden-fg-muted);
        white-space: pre-wrap;
        word-break: break-word;
        display: -webkit-box;
        -webkit-line-clamp: 4;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }

      .text-preview-url {
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
        text-decoration: underline;
        word-break: break-all;
        margin-top: auto;
        padding-top: var(--garden-space-2);
      }

      /* Audio preview */
      .audio-preview {
        flex: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: var(--garden-space-2);
        background: var(--garden-bg-subtle, var(--garden-skimming));
        padding: var(--garden-space-4);
      }

      .audio-icon {
        font-size: var(--garden-text-3xl);
        opacity: 0.6;
      }

      .audio-title {
        font-size: var(--garden-text-sm);
        text-align: center;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }

      /* Card footer */
      .card-footer {
        padding: var(--garden-space-2) var(--garden-space-3);
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
        border-top: 1px solid var(--garden-fg);
        display: flex;
        justify-content: space-between;
        align-items: center;
      }

      .empty-slot {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: var(--garden-space-2);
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

  private readonly pageSize = 9; // 3x3 grid per page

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
  }

  private _handleGlobalKeydown(e: KeyboardEvent) {
    // Don't trigger when typing in inputs
    if (this._isInputFocused()) return;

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

  private _getBlockDisplayName(block: Block): string {
    const content = block.content;
    if (content.type === 'text') {
      return content.body.slice(0, 30) + (content.body.length > 30 ? '...' : '');
    }
    if (content.type === 'link') {
      return content.title || new URL(content.url).hostname;
    }
    if (content.type === 'image') {
      return content.alt_text || block.source_title || 'Image';
    }
    if (content.type === 'video') {
      return content.alt_text || block.source_title || 'Video';
    }
    if (content.type === 'audio') {
      return content.title || content.artist || block.source_title || 'Audio';
    }
    return 'Block';
  }

  private handleBack = () => {
    this.goBack();
  };

  private handlePageChange = (e: CustomEvent<{ page: number }>) => {
    this.currentPage = e.detail.page;
  };

  private get paginatedBlocks(): Block[] {
    const start = (this.currentPage - 1) * this.pageSize;
    return this.blocks.slice(start, start + this.pageSize);
  }

  private handleBlockClick = (block: Block) => {
    if (this._selecting) {
      this._toggleSelected(block.id);
      return;
    }
    this.emit('navigate-block', { blockId: block.id });
  };

  /** IDs of the picked blocks that are still in the channel, in order. */
  private get _selectedIds(): string[] {
    return this.blocks.filter((b) => this._selected.has(b.id)).map((b) => b.id);
  }

  override willUpdate(changedProperties: Map<string, unknown>) {
    // A selection belongs to one channel.
    if (changedProperties.has('channel')) {
      const previous = changedProperties.get('channel') as Channel | null | undefined;
      if (previous && previous.id !== this.channel?.id) {
        this._stopSelecting();
      }
    }
    if (changedProperties.has('unsorted') && changedProperties.get('unsorted') !== undefined) {
      this._stopSelecting();
    }
  }

  private _startSelecting = () => {
    this._selecting = true;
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

  /** Caption for a media card: alt text, else the source and page. */
  private _mediaCaption(block: Block, altText: string | null, fallback: string): string {
    if (altText) return altText;
    if (block.source_title) {
      return block.source_page
        ? `${block.source_title}, ${block.source_page}`
        : block.source_title;
    }
    return fallback;
  }

  private formatDate(dateStr: string): string {
    return new Date(dateStr).toLocaleDateString();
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
        <div class="media-preview">
          ${url
            ? html`<img src=${url} alt=${content.alt_text || ''} loading="lazy" />`
            : html`<span>Loading...</span>`}
          <div class="media-title-overlay">${this._mediaCaption(block, content.alt_text, 'Image')}</div>
        </div>
      `;
    }

    if (content.type === 'video') {
      const url = this.getMediaUrl(content.file_path);
      return html`
        <div class="media-preview">
          ${url
            ? html`<video src=${url} muted preload="metadata"></video>`
            : html`<span>Loading...</span>`}
          <div class="media-title-overlay">${this._mediaCaption(block, content.alt_text, 'Video')}</div>
        </div>
      `;
    }

    if (content.type === 'audio') {
      return html`
        <div class="audio-preview">
          <span class="audio-icon">♫</span>
          <span class="audio-title">${content.title || content.artist || 'Audio'}</span>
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

  override render() {
    if (!this.channel && !this.unsorted) {
      return html`<div class="error">Channel not found</div>`;
    }
    const title = this.channel?.title ?? 'Unsorted';
    const count = this._selectedIds.length;
    const plural = count === 1 ? '' : 's';

    return html`
      ${this.error ? html`<div class="error">${this.error}</div>` : null}

      <div class="header">
        <div class="header-row">
          <h1 class="breadcrumb">
            <span class="breadcrumb-link" @click=${this.handleBack}>Garden</span>
            <span class="breadcrumb-separator">/</span>
            <span class="breadcrumb-current">${title}</span>
          </h1>
          <div class="header-actions">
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
                        <button
                          class="add-button"
                          @click=${this._openImportModal}
                          aria-label="Add block (Ctrl+N)"
                          title="Add block (Ctrl+N)"
                        >
                          +
                        </button>
                      `}
                `}
          </div>
        </div>
        ${this.channel?.description
          ? html`<p class="description">${this.channel.description}</p>`
          : null}
        ${this.unsorted
          ? html`<p class="description">
              Blocks that are in no channel. Add them to one, or delete them.
            </p>`
          : null}
      </div>

      <div class="grid-section">
        <garden-grid
          columns="3"
          gap="var(--garden-space-3)"
          .total=${this.blocks.length}
          .page=${this.currentPage}
          .pageSize=${this.pageSize}
          .fill=${this.pageSize}
          @garden:page-change=${this.handlePageChange}
        >
          ${this.paginatedBlocks.map(
            (block) => html`
              <div
                class="block-card ${this._selected.has(block.id) ? 'selected' : ''}"
                @click=${() => this.handleBlockClick(block)}
                role="button"
                aria-pressed=${this._selecting ? String(this._selected.has(block.id)) : nothing}
                tabindex="0"
                @keydown=${(e: KeyboardEvent) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    this.handleBlockClick(block);
                  }
                }}
              >
                ${this._selecting
                  ? html`<span class="select-mark" aria-hidden="true"
                      >${this._selected.has(block.id) ? '×' : ''}</span
                    >`
                  : nothing}
                ${this.renderBlockCard(block)}
                <div class="card-footer">
                  <span>${this.formatDate(block.created_at)}</span>
                  ${this.unsorted
                    ? nothing
                    : html`
                        <garden-button
                          variant="ghost"
                          size="sm"
                          @click=${(e: Event) => this._openRemoveConfirm(block, e)}
                        >
                          Remove
                        </garden-button>
                      `}
                </div>
              </div>
            `
          )}
          <div slot="empty" class="empty-slot">
            ${this.unsorted
              ? html`<span>Nothing unsorted</span>`
              : html`
                  <span>No blocks in this channel yet</span>
                  <span>Press Ctrl+N or click + to add one</span>
                `}
          </div>
        </garden-grid>
      </div>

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
        .itemName=${this._blockToRemove ? this._getBlockDisplayName(this._blockToRemove) : ''}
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
