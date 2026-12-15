import { html, css, CSSResultGroup, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { GardenView } from '../GardenView.js';
import type { Block, Channel } from '@garden/types';
import { garden, getMediaAssetUrl, isTauri } from '@garden/types';
import { emptyMetadataValues } from '@garden/components';
import type { MetadataValues, ContextMenuItem, PickableChannel } from '@garden/components';
import { listAllChannels, errorText } from '../lib/sorting.js';

/**
 * Fullscreen mode states for media viewing
 */
type FullscreenMode = 'normal' | 'gallery' | 'immersive';

// Import components for side effects
import '@garden/components';

/**
 * Channel item for display in the channels modal.
 */
interface ChannelDisplayItem {
  id: string;
  title: string;
  description?: string;
  blockCount?: number;
}

/**
 * Block detail page showing a single block with archive metadata.
 *
 * Layout:
 * - Two-column layout: block frame (>50%) on left, archive info on right
 * - Context menu accessible via ellipsis button on block frame
 * - Notes section spanning full width below
 * - Channels modal for showing connected channels
 *
 * @fires garden:notes-update - When notes are saved
 * @fires garden:navigate-channel - When a channel is selected from modal
 * @fires garden:metadata-update - When metadata is saved
 */
@customElement('garden-block-page')
export class GardenBlockPage extends GardenView {
  static override styles: CSSResultGroup = [
    GardenView.sharedStyles,
    css`
      :host {
        display: block;
      }

      .header {
        margin-bottom: var(--garden-space-6);
        padding-bottom: var(--garden-space-4);
        border-bottom: 1px solid var(--garden-line);
      }

/* The way back: a small line of places above the title */
      .breadcrumb {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--garden-space-1);
        margin: 0 0 var(--garden-space-2) calc(-1 * var(--garden-space-2));
        font-size: var(--garden-text-sm);
        color: var(--garden-fg-muted);
      }

      .breadcrumb-link {
        font: inherit;
        color: var(--garden-fg-muted);
        background: transparent;
        border: 0;
        padding: var(--garden-space-1) var(--garden-space-2);
        cursor: pointer;
      }

      .breadcrumb-link.place {
        text-transform: lowercase;
      }

      .breadcrumb-link:hover {
        color: var(--garden-fg);
        background: var(--garden-bg-hover);
      }

      .breadcrumb-link:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .breadcrumb-link:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: -2px;
      }

      /* The block's own name, in the size and weight of a channel title */
      .title {
        margin: 0;
        font-size: var(--garden-text-3xl);
        font-weight: 500;
        line-height: var(--garden-leading-tight);
        color: var(--garden-fg);
        overflow-wrap: anywhere;
      }

      /* Main content area - two column layout */
      .main-content {
        display: flex;
        gap: var(--garden-space-8);
        margin-bottom: var(--garden-space-6);
        align-items: flex-start; /* Align info column to top of frame */
      }

      /* Block frame on the left - takes >50% width */
      .frame-column {
        flex: 1;
        min-width: 55%;
        max-width: 65%;
      }

      /* Archive info on the right - aligned to top */
      .info-column {
        flex-shrink: 0;
        width: auto;
        min-width: 180px;
        max-width: 280px;
      }

      /* What can be done with the block: a list of text buttons under the
         info list, on the same left edge as its values */
      .block-actions {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        margin-top: var(--garden-space-4);
        padding-top: var(--garden-space-3);
        /* The info list's label column (80px) and its gap, less the
           button's own padding, so the words line up with the values */
        margin-left: calc(80px + var(--garden-space-3) - var(--garden-space-2));
      }

      .action {
        font: inherit;
        font-size: var(--garden-text-sm);
        color: var(--garden-fg-muted);
        background: transparent;
        border: 0;
        padding: var(--garden-space-1) var(--garden-space-2);
        cursor: pointer;
        text-align: left;
        text-transform: lowercase;
      }

      .action:hover {
        color: var(--garden-fg);
        background: var(--garden-bg-hover);
      }

      .action:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .action:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: -2px;
      }

      .action-error {
        margin-top: var(--garden-space-3);
        padding: var(--garden-space-2) var(--garden-space-3);
        background: var(--garden-fg);
        color: var(--garden-bg);
        font-size: var(--garden-text-sm);
      }

      /* Block content inside frame */
      .block-text {
        white-space: pre-wrap;
        word-break: break-word;
        font-size: var(--garden-text-lg);
        line-height: var(--garden-leading-relaxed);
        text-align: center;
        max-width: 100%;
      }

      .block-link {
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-2);
        text-align: center;
      }

      .block-link a {
        color: var(--garden-fg);
        text-decoration: underline;
        word-break: break-all;
        font-size: var(--garden-text-base);
      }

      .block-link a:hover {
        text-decoration-thickness: 2px;
      }

      .block-link-title {
        font-weight: 500;
        font-size: var(--garden-text-lg);
      }

      .block-link-description {
        color: var(--garden-fg-muted);
        font-size: var(--garden-text-sm);
      }

      /* Notes section - full width */
      .notes-section {
        margin-top: var(--garden-space-4);
      }

      /* Responsive: stack on smaller screens */
      @media (max-width: 768px) {
        .main-content {
          flex-direction: column;
          align-items: stretch;
        }

        .frame-column {
          min-width: 100%;
          max-width: 100%;
        }

        .info-column {
          max-width: 100%;
        }
      }

      .error {
        padding: var(--garden-space-3);
        background: var(--garden-fg);
        color: var(--garden-bg);
      }

      .media-loading {
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 200px;
        color: var(--garden-fg-muted);
        font-size: var(--garden-text-sm);
      }

      .block-audio {
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-3);
        padding: var(--garden-space-4);
        text-align: center;
      }

      .audio-info {
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-1);
      }

      .audio-title {
        font-weight: 500;
        font-size: var(--garden-text-lg);
      }

      .audio-artist {
        color: var(--garden-fg-muted);
        font-size: var(--garden-text-sm);
      }

      .block-audio audio {
        width: 100%;
      }

      /* Fullscreen overlay */
      .fullscreen-overlay {
        display: none;
      }

      .fullscreen-overlay.active {
        display: flex;
        position: fixed;
        inset: 0;
        z-index: 9999;
        align-items: center;
        justify-content: center;
        background: var(--garden-bg);
      }

      /* Gallery mode - frame with matte */
      .fullscreen-overlay.gallery {
        padding: var(--garden-space-8);
      }

      .fullscreen-overlay.gallery .fullscreen-frame {
        width: 100%;
        height: 100%;
        max-width: 90vw;
        max-height: 90vh;
        display: flex;
        align-items: center;
        justify-content: center;
        border: 1px solid var(--garden-line);
        padding: var(--garden-space-6);
        background: var(--garden-bg);
      }

      .fullscreen-overlay.gallery .fullscreen-media {
        max-width: 100%;
        max-height: 100%;
        object-fit: contain;
      }

      /* Immersive mode - edge to edge */
      .fullscreen-overlay.immersive {
        background: #000;
      }

      .fullscreen-overlay.immersive .fullscreen-media {
        width: 100%;
        height: 100%;
        object-fit: contain;
      }

      .fullscreen-close {
        position: fixed;
        top: var(--garden-space-4);
        right: var(--garden-space-4);
        z-index: 10000;
        background: var(--garden-bg);
        border: 1px solid var(--garden-line);
        padding: var(--garden-space-2) var(--garden-space-3);
        cursor: pointer;
        font-family: inherit;
        font-size: var(--garden-text-sm);
        color: var(--garden-fg);
        text-transform: lowercase;
      }

      .fullscreen-close:hover {
        background: var(--garden-bg-selected);
      }

      .fullscreen-close:active {
        background: var(--garden-fg);
        color: var(--garden-bg);
      }

      .fullscreen-close:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }
    `,
  ];

  /** The block to display */
  @property({ type: Object })
  block: Block | null = null;

  /** Channels this block belongs to */
  @property({ type: Array })
  channels: Channel[] = [];

  /** The channel the user navigated from (for breadcrumb) */
  @property({ type: Object })
  sourceChannel: Channel | null = null;

  /** Whether notes are editable */
  @property({ type: Boolean })
  notesEditable = true;

  /** Whether the channels modal is open */
  @state()
  private _channelsModalOpen = false;

  /** Whether the metadata modal is open */
  @state()
  private _metadataModalOpen = false;

  /** The channel picker: closed, adding to a channel, or moving to one */
  @state()
  private _picking: 'add' | 'move' | null = null;

  @state()
  private _pickerChannels: PickableChannel[] = [];

  @state()
  private _deleteConfirmOpen = false;

  @state()
  private _actionError: string | null = null;

  /** Context menu state */
  @state()
  private _contextMenuOpen = false;

  @state()
  private _contextMenuX = 0;

  @state()
  private _contextMenuY = 0;

  /** Resolved asset URL for media blocks */
  @state()
  private _mediaAssetUrl: string | null = null;

  /** Whether media URL resolution is in progress */
  @state()
  private _mediaLoading = true;

  /** Current fullscreen mode */
  @state()
  private _fullscreenMode: FullscreenMode = 'normal';

  /** Menu items for block actions */
  private _menuItems: ContextMenuItem[] = [
    { id: 'edit-metadata', label: 'Edit metadata' },
  ];

  override connectedCallback() {
    super.connectedCallback();
    window.addEventListener('keydown', this._handleKeydown);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this._handleKeydown);
  }

  override updated(changedProps: Map<string, unknown>) {
    super.updated(changedProps);

    // Resolve media URL whenever block changes or if we have a block but no URL yet
    if (this.block) {
      const content = this.block.content;
      const needsMediaUrl = content.type === 'image' || content.type === 'video' || content.type === 'audio';

      if (needsMediaUrl && !this._mediaAssetUrl && this._mediaLoading) {
        this._resolveMediaUrl();
      }
    }
  }

  private async _resolveMediaUrl() {
    if (!this.block) {
      this._mediaLoading = false;
      return;
    }

    const content = this.block.content;
    if (content.type === 'image' || content.type === 'video' || content.type === 'audio') {
      try {
        const url = await getMediaAssetUrl(content.file_path);
        this._mediaAssetUrl = url;
      } catch (e) {
        console.error('Failed to resolve media URL:', e);
        this._mediaAssetUrl = null;
      }
    }
    this._mediaLoading = false;
  }

  private _handleBack = () => {
    this.goBack();
  };

  private _handleNavigateToChannel = () => {
    if (this.sourceChannel) {
      this.emit('navigate-channel', { channelId: this.sourceChannel.id });
    }
  };

  /**
   * Check if an input element is currently focused, traversing Shadow DOM boundaries.
   * This is necessary because events at the window level have retargeted targets
   * that don't reflect the actual focused element inside shadow roots.
   */
  private _isInputFocused(): boolean {
    let activeElement = document.activeElement;

    // Traverse into shadow roots to find the actual focused element
    while (activeElement?.shadowRoot?.activeElement) {
      activeElement = activeElement.shadowRoot.activeElement;
    }

    if (!activeElement) return false;

    const tagName = activeElement.tagName;
    return (
      tagName === 'INPUT' ||
      tagName === 'TEXTAREA' ||
      (activeElement as HTMLElement).isContentEditable
    );
  }

  private _handleKeydown = (e: KeyboardEvent) => {
    // Don't capture keypresses when user is typing in an input
    // Use activeElement and traverse shadow roots to find the actual focused element
    if (this._isInputFocused()) {
      return;
    }

    // Only handle fullscreen for media blocks
    if (!this.block) return;
    const isMedia = ['image', 'video'].includes(this.block.content.type);
    if (!isMedia) return;

    // Escape exits fullscreen
    if (e.key === 'Escape' && this._fullscreenMode !== 'normal') {
      e.preventDefault();
      this._exitFullscreen();
      return;
    }

    // F key controls fullscreen modes
    // F = gallery mode, Shift+F = immersive mode
    // Pressing the same shortcut again exits, different shortcut switches modes
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      const targetMode: FullscreenMode = e.shiftKey ? 'immersive' : 'gallery';

      if (this._fullscreenMode === 'normal') {
        // Enter the requested mode
        this._enterFullscreen(targetMode);
      } else if (this._fullscreenMode === targetMode) {
        // Same mode pressed again - exit
        this._exitFullscreen();
      } else {
        // Different mode - switch without exiting native fullscreen
        this._fullscreenMode = targetMode;
      }
    }
  };

  private async _enterFullscreen(mode: FullscreenMode) {
    // Enter native fullscreen in Tauri
    if (isTauri()) {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().setFullscreen(true);
        // Only update state after success
        this._fullscreenMode = mode;
      } catch (err) {
        console.error('Failed to enter Tauri fullscreen:', err);
        // State remains 'normal' on failure
      }
    } else {
      // Browser fullscreen
      try {
        await document.documentElement.requestFullscreen();
        // Only update state after success
        this._fullscreenMode = mode;
      } catch (err) {
        console.error('Failed to enter browser fullscreen:', err);
        // State remains 'normal' on failure
      }
    }
  }

  private async _exitFullscreen() {
    // Exit native fullscreen in Tauri
    if (isTauri()) {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        await getCurrentWindow().setFullscreen(false);
        // Only update state after success
        this._fullscreenMode = 'normal';
      } catch (err) {
        console.error('Failed to exit Tauri fullscreen:', err);
        // State remains in current mode on failure
      }
    } else {
      // Browser fullscreen
      if (document.fullscreenElement) {
        try {
          await document.exitFullscreen();
          // Only update state after success
          this._fullscreenMode = 'normal';
        } catch (err) {
          console.error('Failed to exit browser fullscreen:', err);
          // State remains in current mode on failure
        }
      } else {
        // No fullscreen element, just reset state
        this._fullscreenMode = 'normal';
      }
    }
  }

  private _handleMenuClick = (e: CustomEvent<{ x: number; y: number }>) => {
    this._contextMenuX = e.detail.x;
    this._contextMenuY = e.detail.y;
    this._contextMenuOpen = true;
  };

  private _handleMenuSelect = (e: CustomEvent<{ itemId: string }>) => {
    if (e.detail.itemId === 'edit-metadata') {
      this._handleEditMetadata();
    }
  };

  private _handleMenuClose = () => {
    this._contextMenuOpen = false;
  };

  private _getBlockType(block: Block): string {
    switch (block.content.type) {
      case 'text':
        return 'Text';
      case 'link':
        return 'Link';
      case 'image':
        return 'Image';
      case 'video':
        return 'Video';
      case 'audio':
        return 'Audio';
      default:
        return 'Unknown';
    }
  }

  private _handleChannelsClick = () => {
    this._channelsModalOpen = true;
  };

  private _handleModalClose = () => {
    this._channelsModalOpen = false;
  };

  private _handleChannelSelect = (e: CustomEvent<{ channel: ChannelDisplayItem }>) => {
    this._channelsModalOpen = false;
    this.emit('navigate-channel', { channelId: e.detail.channel.id });
  };

  private _handleEditMetadata = () => {
    this._metadataModalOpen = true;
  };

  private _openAddPicker = () => this._openPicker('add');
  private _openMovePicker = () => this._openPicker('move');

  /**
   * Adding offers the channels this block is not in yet. Moving offers
   * every channel but the one it was opened from.
   */
  private async _openPicker(mode: 'add' | 'move') {
    try {
      const hidden =
        mode === 'move'
          ? new Set([this.sourceChannel?.id])
          : new Set(this.channels.map((c) => c.id));
      const channels = await listAllChannels();
      this._pickerChannels = channels
        .filter((c) => !hidden.has(c.id))
        .map((c) => ({ id: c.id, title: c.title }));
      this._actionError = null;
      this._picking = mode;
    } catch (e) {
      this._actionError = errorText(e);
    }
  }

  private _closePicker = () => {
    this._picking = null;
  };

  private _handleChannelPick = (e: CustomEvent<{ channelId: string }>) => {
    this._addToChannel(e.detail.channelId);
  };

  private _handleChannelPickNew = async (e: CustomEvent<{ title: string }>) => {
    try {
      const channel = await garden.channels.create({ title: e.detail.title, description: null });
      await this._addToChannel(channel.id);
    } catch (err) {
      this._picking = null;
      this._actionError = errorText(err);
    }
  };

  private async _addToChannel(channelId: string) {
    const from = this._picking === 'move' ? this.sourceChannel?.id : undefined;
    this._picking = null;
    if (!this.block) return;
    try {
      await garden.connections.addBlocks([this.block.id], channelId, from);
      this._actionError = null;
      this.emit('block-connected', { blockId: this.block.id, channelId, moved: !!from });
    } catch (e) {
      this._actionError = errorText(e);
    }
  }

  private _openDeleteConfirm = () => {
    this._deleteConfirmOpen = true;
  };

  private _closeDeleteConfirm = () => {
    this._deleteConfirmOpen = false;
  };

  private _handleDeleteConfirm = async () => {
    this._deleteConfirmOpen = false;
    if (!this.block) return;
    const blockId = this.block.id;
    try {
      await garden.blocks.deleteBatch([blockId]);
      this.emit('block-removed', { blockId });
    } catch (e) {
      this._actionError = errorText(e);
    }
  };

  private _handleMetadataModalClose = () => {
    this._metadataModalOpen = false;
  };

  private _handleMetadataSave = (e: CustomEvent<{ values: MetadataValues }>) => {
    if (this.block) {
      this._metadataModalOpen = false;
      this.emit('metadata-update', {
        blockId: this.block.id,
        values: e.detail.values,
      });
    }
  };

  private _getMetadataValues(): MetadataValues {
    if (!this.block) {
      return emptyMetadataValues();
    }
    // Get alt_text from content if available (link, image, video)
    let altText = '';
    const content = this.block.content;
    if (content.type === 'link' && content.alt_text) {
      altText = content.alt_text;
    } else if (content.type === 'image' && content.alt_text) {
      altText = content.alt_text;
    } else if (content.type === 'video' && content.alt_text) {
      altText = content.alt_text;
    }
    return {
      sourceUrl: this.block.source_url ?? '',
      sourceTitle: this.block.source_title ?? '',
      creator: this.block.creator ?? '',
      originalDate: this.block.original_date ?? '',
      sourcePage: this.block.source_page ?? '',
      sourcePlace: this.block.source_place ?? '',
      altText,
    };
  }

  private _handleNotesChange = (_e: CustomEvent<{ value: string; isDirty: boolean }>) => {
    // Could emit for real-time sync if needed
  };

  private _handleNotesSave = (e: CustomEvent<{ value: string }>) => {
    if (this.block) {
      this.emit('notes-update', {
        blockId: this.block.id,
        notes: e.detail.value,
      });
    }
  };

  private _renderBlockContent(block: Block) {
    const content = block.content;

    if (content.type === 'text') {
      return html`<div class="block-text">${content.body}</div>`;
    }

    if (content.type === 'link') {
      return html`
        <div class="block-link">
          ${content.title ? html`<span class="block-link-title">${content.title}</span>` : nothing}
          <a href=${content.url} target="_blank" rel="noopener noreferrer">${content.url}</a>
          ${content.description
            ? html`<span class="block-link-description">${content.description}</span>`
            : nothing}
        </div>
      `;
    }

    if (content.type === 'image') {
      if (!this._mediaAssetUrl) {
        return html`<div class="media-loading">Loading image...</div>`;
      }
      return html`
        <img
          src=${this._mediaAssetUrl}
          alt=${content.alt_text ?? ''}
        />
      `;
    }

    if (content.type === 'video') {
      if (!this._mediaAssetUrl) {
        return html`<div class="media-loading">Loading video...</div>`;
      }
      return html`
        <garden-video-block
          src=${this._mediaAssetUrl}
          width=${content.width ?? nothing}
          height=${content.height ?? nothing}
          duration=${content.duration ?? nothing}
        ></garden-video-block>
      `;
    }

    if (content.type === 'audio') {
      if (!this._mediaAssetUrl) {
        return html`<div class="media-loading">Loading audio...</div>`;
      }
      return html`
        <div class="block-audio">
          <div class="audio-info">
            ${content.title ? html`<div class="audio-title">${content.title}</div>` : nothing}
            ${content.artist ? html`<div class="audio-artist">${content.artist}</div>` : nothing}
          </div>
          <audio src=${this._mediaAssetUrl} controls></audio>
        </div>
      `;
    }

    return html`<div>Unknown block type</div>`;
  }

  private _renderFullscreenOverlay(block: Block) {
    const content = block.content;
    const isMedia = content.type === 'image' || content.type === 'video';

    if (!isMedia || this._fullscreenMode === 'normal') {
      return nothing;
    }

    const overlayClasses = {
      'fullscreen-overlay': true,
      'active': true,
      'gallery': this._fullscreenMode === 'gallery',
      'immersive': this._fullscreenMode === 'immersive',
    };

    // Render the media content for fullscreen
    let mediaContent;
    if (content.type === 'image' && this._mediaAssetUrl) {
      mediaContent = html`<img class="fullscreen-media" src=${this._mediaAssetUrl} alt=${content.alt_text ?? ''} />`;
    } else if (content.type === 'video' && this._mediaAssetUrl) {
      mediaContent = html`<video class="fullscreen-media" src=${this._mediaAssetUrl} controls autoplay></video>`;
    } else {
      return nothing;
    }

    if (this._fullscreenMode === 'gallery') {
      return html`
        <div
          class=${classMap(overlayClasses)}
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen gallery view"
        >
          <button
            class="fullscreen-close"
            @click=${this._exitFullscreen}
            aria-label="Exit fullscreen (Escape)"
          >Close (Esc)</button>
          <div class="fullscreen-frame">
            ${mediaContent}
          </div>
        </div>
      `;
    }

    // Immersive mode - no frame
    return html`
      <div
        class=${classMap(overlayClasses)}
        role="dialog"
        aria-modal="true"
        aria-label="Fullscreen immersive view"
      >
        <button
          class="fullscreen-close"
          @click=${this._exitFullscreen}
          aria-label="Exit fullscreen (Escape)"
        >Close (Esc)</button>
        ${mediaContent}
      </div>
    `;
  }

  private _getChannelItems(): ChannelDisplayItem[] {
    return this.channels.map(ch => ({
      id: ch.id,
      title: ch.title,
      description: ch.description ?? undefined,
    }));
  }

  /** The block's name as the page shows it: what it was called, or what it is. */
  private _blockTitle(block: Block): string {
    const content = block.content;
    switch (content.type) {
      case 'text':
        return content.body.length > 60 ? `${content.body.slice(0, 60)}…` : content.body;
      case 'link':
        return content.title || block.source_title || 'Link';
      case 'image':
        return content.alt_text || block.source_title || 'Image';
      case 'video':
        return content.alt_text || block.source_title || 'Video';
      case 'audio':
        return content.title || content.artist || block.source_title || 'Audio';
      default:
        return 'Block';
    }
  }

  override render() {
    if (!this.block) {
      return html`<div class="error">Block not found</div>`;
    }

    const block = this.block;

    return html`
      <div class="header">
        <nav class="breadcrumb" aria-label="Back to">
          <button class="breadcrumb-link place" @click=${this._handleBack}>Garden</button>
          ${this.sourceChannel ? html`
            <span aria-hidden="true">/</span>
            <button class="breadcrumb-link" @click=${this._handleNavigateToChannel}>${this.sourceChannel.title}</button>
          ` : null}
        </nav>
        <h1 class="title">${this._blockTitle(block)}</h1>
      </div>

      <div class="main-content">
        <!-- Block Frame -->
        <div class="frame-column">
          <garden-block-frame
            show-menu
            ?auto-height=${['text', 'link'].includes(block.content.type)}
            @garden:menu-click=${this._handleMenuClick}
          >
            ${this._renderBlockContent(block)}
          </garden-block-frame>
        </div>

        <!-- Archive Info - aligned to top of frame -->
        <div class="info-column">
          <garden-archive-info
            .archivedAt=${block.created_at}
            .type=${this._getBlockType(block)}
            .sourceUrl=${block.source_url ?? undefined}
            .sourceTitle=${block.source_title ?? undefined}
            .creator=${block.creator ?? undefined}
            .originalDate=${block.original_date ?? undefined}
            .sourcePage=${block.source_page ?? undefined}
            .sourcePlace=${block.source_place ?? undefined}
            .channelCount=${this.channels.length}
            @garden:channels-click=${this._handleChannelsClick}
          ></garden-archive-info>
          <div class="block-actions">
            <button class="action" @click=${this._handleEditMetadata}>
              Edit metadata
            </button>
            <button class="action" @click=${this._openAddPicker}>
              Add to channel
            </button>
            ${this.sourceChannel
              ? html`
                  <button class="action" @click=${this._openMovePicker}>
                    Move to channel
                  </button>
                `
              : nothing}
            <button class="action" @click=${this._openDeleteConfirm}>
              Delete block
            </button>
          </div>
          ${this._actionError
            ? html`<div class="action-error">${this._actionError}</div>`
            : nothing}
        </div>
      </div>

      <!-- Context Menu for block actions -->
      <garden-context-menu
        ?open=${this._contextMenuOpen}
        .items=${this._menuItems}
        .x=${this._contextMenuX}
        .y=${this._contextMenuY}
        @garden:menu-select=${this._handleMenuSelect}
        @garden:menu-close=${this._handleMenuClose}
      ></garden-context-menu>

      <!-- Notes Section -->
      <div class="notes-section">
        <garden-notes-section
          .value=${block.notes ?? ''}
          .editable=${this.notesEditable}
          show-divider
          @garden:notes-change=${this._handleNotesChange}
          @garden:notes-save=${this._handleNotesSave}
        ></garden-notes-section>
      </div>

      <!-- Channels Modal -->
      <garden-channels-modal
        ?open=${this._channelsModalOpen}
        .channels=${this._getChannelItems()}
        modalTitle="In ${this.channels.length} channel${this.channels.length !== 1 ? 's' : ''}"
        @garden:modal-close=${this._handleModalClose}
        @garden:channel-select=${this._handleChannelSelect}
      ></garden-channels-modal>

      <garden-channel-picker
        ?open=${this._picking !== null}
        .channels=${this._pickerChannels}
        modalTitle=${this._picking === 'move' ? 'Move Block to' : 'Add Block to'}
        @garden:channel-pick=${this._handleChannelPick}
        @garden:channel-pick-new=${this._handleChannelPickNew}
        @garden:modal-close=${this._closePicker}
      ></garden-channel-picker>

      <garden-confirm-modal
        ?open=${this._deleteConfirmOpen}
        modalTitle="Delete Block"
        message="Delete this block from Garden for good, from every channel? Scans in the imported folder are kept."
        confirmText="Delete"
        @garden:confirm=${this._handleDeleteConfirm}
        @garden:cancel=${this._closeDeleteConfirm}
        @garden:modal-close=${this._closeDeleteConfirm}
      ></garden-confirm-modal>

      <!-- Metadata Modal -->
      <garden-metadata-modal
        ?open=${this._metadataModalOpen}
        .values=${this._getMetadataValues()}
        ?show-alt-text=${['link', 'image', 'video'].includes(block.content.type)}
        @garden:modal-close=${this._handleMetadataModalClose}
        @garden:metadata-save=${this._handleMetadataSave}
      ></garden-metadata-modal>

      <!-- Fullscreen Overlay -->
      ${this._renderFullscreenOverlay(block)}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'garden-block-page': GardenBlockPage;
  }
}
