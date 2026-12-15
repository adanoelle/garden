import { html, css, CSSResultGroup, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { GardenView } from '../GardenView.js';
import type { Block, Channel } from '@garden/types';
import { garden, getMediaAssetUrl, isTauri, blockDisplayName, formatDay } from '@garden/types';
import { emptyMetadataValues } from '@garden/components';
import type { MetadataValues, ContextMenuItem, PickableChannel } from '@garden/components';
import { listAllChannels, errorText } from '../lib/sorting.js';

/** What the caption's form holds: the entry's fields and the note. */
type CaptionDraft = MetadataValues & { notes: string };

/**
 * Fullscreen mode states for media viewing
 */
type FullscreenMode = 'normal' | 'gallery' | 'immersive';

// Import components for side effects
import '@garden/components';

/**
 * Block detail page showing a single block with archive metadata.
 *
 * Layout:
 * - Two columns: the block's frame, and its caption at the foot of it on the right
 * - Context menu accessible via ellipsis button on block frame
 * - The caption turns into a form in place when one of its lines is clicked
 *
 * @fires garden:navigate-channel - When one of the block's channels is chosen
 * @fires garden:metadata-update - When the caption is saved; carries the note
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

      /* Where you are: the block's name, at the end of the way back */
      .breadcrumb-here {
        color: var(--garden-fg);
        overflow-wrap: anywhere;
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
        box-shadow: inset 0 0 0 1px var(--garden-line);
      }

      .breadcrumb-link:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .breadcrumb-link:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: -2px;
      }

      /* Main content area: the block, and its caption at the foot of it */
      .main-content {
        display: flex;
        gap: var(--garden-space-8);
        margin-bottom: var(--garden-space-6);
        align-items: flex-end;
      }

      .frame-column {
        flex: 1;
        min-width: 0;
      }

      /* The caption: a label beside the block, as in a museum. It names the
         block, says who made it and where it is from, and carries the note.
         Nothing in it is labelled until it is being edited. */
      .caption {
        flex-shrink: 0;
        width: 16rem;
        display: flex;
        flex-direction: column;
        gap: var(--garden-space-4);
        font-size: var(--garden-text-sm);
        line-height: var(--garden-leading-normal, 1.5);
        color: var(--garden-fg);
        overflow-wrap: anywhere;
      }

      .caption p {
        margin: 0;
      }

      .caption-head {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 2px;
      }

      .title {
        margin: 0;
        font-size: var(--garden-text-base);
        font-weight: 500;
        line-height: var(--garden-leading-tight);
        color: var(--garden-fg);
      }

      .caption .quiet {
        color: var(--garden-fg-muted);
      }

      .caption .note {
        color: var(--garden-fg-muted);
        white-space: pre-wrap;
      }

      /* Words that act: the entry's own lines (which open the form), the
         prompts for lines not yet written, channel names, and the actions */
      .word {
        font: inherit;
        color: inherit;
        background: transparent;
        border: 0;
        padding: 0;
        margin: 0;
        cursor: pointer;
        text-align: left;
        overflow-wrap: anywhere;
      }

      .word.prompt,
      .word.act {
        color: var(--garden-fg-muted);
        text-transform: lowercase;
      }

      .word:hover:not(:focus-visible) {
        color: var(--garden-fg);
        outline: 1px solid var(--garden-line);
        outline-offset: 3px;
      }

      .word:active {
        color: var(--garden-bg);
        background: var(--garden-fg);
      }

      .word:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }

      .out {
        color: inherit;
        text-decoration: none;
      }

      .out:hover {
        text-decoration: underline;
      }

      .out:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }

      .places {
        padding-top: var(--garden-space-3);
        border-top: 1px solid var(--garden-line);
      }

      /* The channel this block was reached from */
      .places .here {
        background: var(--garden-bg-selected);
        padding: 0 var(--garden-space-1);
      }

      .acts {
        display: flex;
        flex-wrap: wrap;
        gap: var(--garden-space-1) var(--garden-space-4);
      }

      .facts {
        font-family: var(--garden-font-mono);
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
        display: flex;
        flex-direction: column;
      }

      /* The caption as a form: the same lines in the same order, each an
         underline with its name above */
      .caption-form {
        gap: var(--garden-space-3);
      }

      .field {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }

      .field label {
        font-size: var(--garden-text-xs);
        color: var(--garden-fg-muted);
        text-transform: lowercase;
      }

      .field input,
      .field textarea {
        font: inherit;
        color: var(--garden-fg);
        background: transparent;
        border: 0;
        border-bottom: 1px solid var(--garden-line);
        border-radius: 0;
        padding: 2px 0 3px;
        margin: 0;
        width: 100%;
        min-width: 0;
        box-sizing: border-box;
        resize: vertical;
      }

      .field input::placeholder,
      .field textarea::placeholder {
        color: var(--garden-fg-disabled);
      }

      .field input:focus,
      .field textarea:focus {
        outline: none;
        border-bottom: 2px solid var(--garden-accent);
        padding-bottom: 2px;
      }

      .field .title-input {
        font-size: var(--garden-text-base);
        font-weight: 500;
      }

      .pair {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 4.5rem;
        gap: var(--garden-space-3);
      }

      .form-acts {
        padding-top: var(--garden-space-3);
        border-top: 1px solid var(--garden-line);
      }

      .form-acts .save {
        color: var(--garden-fg);
      }

      .action-error {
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

      /* Responsive: stack on smaller screens */
      @media (max-width: 768px) {
        .main-content {
          flex-direction: column;
          align-items: stretch;
        }

        .caption {
          width: auto;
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
        border-color: var(--garden-fg);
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

  /** Whether the caption is being edited */
  @state()
  private _editing = false;

  /** The caption's values while it is being edited */
  @state()
  private _draft: CaptionDraft = { ...emptyMetadataValues(), notes: '' };

  /** The channel picker: closed, adding to a channel, or moving to one */
  @state()
  private _picking: 'add' | 'move' | 'remove' | null = null;

  /** The channel the block is about to be taken out of, while asking */
  @state()
  private _removeFrom: Channel | null = null;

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
    { id: 'edit-metadata', label: 'Edit' },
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

  /** Open the caption as a form, with the cursor in the given field. */
  private _startEdit(field = 'title') {
    if (!this.block) return;
    this._draft = { ...this._getMetadataValues(), notes: this.block.notes ?? '' };
    this._editing = true;
    this._actionError = null;
    void this.updateComplete.then(() => {
      const el = this.renderRoot.querySelector<HTMLElement>(`[name="${field}"]`);
      el?.focus();
      if (el instanceof HTMLInputElement) el.select();
    });
  }

  private _handleEditMetadata = () => this._startEdit();

  /** A line of the caption was clicked: edit, starting at that line. */
  private _editFrom = (e: Event) => {
    this._startEdit((e.currentTarget as HTMLElement).dataset.field);
  };

  private _cancelEdit = () => {
    this._editing = false;
  };

  private _handleDraftInput = (e: Event) => {
    const el = e.currentTarget as HTMLInputElement | HTMLTextAreaElement;
    this._draft = { ...this._draft, [el.name]: el.value };
  };

  private _handleEditKeydown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this._cancelEdit();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      // Enter alone saves from a one-line field; the note needs the chord.
      e.preventDefault();
      this._saveEdit();
    }
  };

  private _handleEditSubmit = (e: Event) => {
    e.preventDefault();
    this._saveEdit();
  };

  private _saveEdit() {
    if (!this.block) return;
    const { notes, ...values } = this._draft;
    this._editing = false;
    this.emit('metadata-update', { blockId: this.block.id, values, notes: notes.trim() });
  }

  private _goToChannel = (e: Event) => {
    const channelId = (e.currentTarget as HTMLElement).dataset.channel;
    if (channelId) this.emit('navigate-channel', { channelId });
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
    if (this._picking === 'remove') {
      this._picking = null;
      this._removeFrom = this.channels.find((c) => c.id === e.detail.channelId) ?? null;
      return;
    }
    this._addToChannel(e.detail.channelId);
  };

  /**
   * Take the block out of a channel, leaving it in Garden. The channel is
   * the one it was opened from, or its only one; from anywhere else, a
   * block in several channels asks which.
   */
  private _openRemove = () => {
    const from = this.channels.find((c) => c.id === this.sourceChannel?.id);
    if (from) {
      this._removeFrom = from;
    } else if (this.channels.length === 1) {
      this._removeFrom = this.channels[0];
    } else {
      this._pickerChannels = this.channels.map((c) => ({ id: c.id, title: c.title }));
      this._picking = 'remove';
    }
    this._actionError = null;
  };

  private _closeRemoveConfirm = () => {
    this._removeFrom = null;
  };

  private _handleRemoveConfirm = async () => {
    const from = this._removeFrom;
    this._removeFrom = null;
    if (!this.block || !from) return;
    const blockId = this.block.id;
    try {
      await garden.connections.disconnect(blockId, from.id);
      if (from.id === this.sourceChannel?.id) {
        // It has left the channel it was opened from: go back there.
        this.emit('block-removed', { blockId });
      } else {
        this.emit('block-connected', { blockId, channelId: from.id, moved: false });
      }
    } catch (e) {
      this._actionError = errorText(e);
    }
  };

  /** What the confirmation says: where the block goes, and that it stays. */
  private get _removeMessage(): string {
    const from = this._removeFrom?.title ?? '';
    return this.channels.length > 1
      ? `Take this block out of ${from}? It stays in Garden and in its other channels.`
      : `Take this block out of ${from}? It stays in Garden, in Unsorted.`;
  }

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
      title: this.block.title ?? '',
      sourceUrl: this.block.source_url ?? '',
      sourceTitle: this.block.source_title ?? '',
      creator: this.block.creator ?? '',
      originalDate: this.block.original_date ?? '',
      sourcePage: this.block.source_page ?? '',
      sourcePlace: this.block.source_place ?? '',
      altText,
    };
  }

  /** The caption beside the block: what it is, where it is, what can be done. */
  private _renderCaption(block: Block) {
    const content = block.content;
    const given = block.title?.trim();
    const maker = [block.creator, block.original_date].filter(Boolean).join(', ');

    const page = block.source_page?.trim();
    const pageText = page ? (/^\d/.test(page) ? `p. ${page}` : page) : '';
    let sourceName = block.source_title ?? '';
    if (!sourceName && block.source_url) {
      try {
        sourceName = new URL(block.source_url).hostname;
      } catch {
        sourceName = block.source_url;
      }
    }
    const hasSource = !!(sourceName || pageText || block.source_place);

    const size =
      (content.type === 'image' || content.type === 'video') && content.width && content.height
        ? `${content.width} × ${content.height}`
        : null;

    return html`
      <div class="caption">
        <div class="caption-head">
          <h1 class="title">
            ${given
              ? html`<button class="word" data-field="title" @click=${this._editFrom}>${given}</button>`
              : html`<button class="word prompt" data-field="title" @click=${this._editFrom}>Untitled</button>`}
          </h1>
          ${maker
            ? html`<button class="word" data-field="creator" @click=${this._editFrom}>${maker}</button>`
            : html`<button class="word prompt" data-field="creator" @click=${this._editFrom}>Who made it, and when</button>`}
        </div>

        ${hasSource
          ? html`
              <div class="quiet">
                ${sourceName || pageText
                  ? html`<p>
                      ${block.source_url
                        ? html`<a class="out" href=${block.source_url} target="_blank" rel="noopener noreferrer">${sourceName}</a>`
                        : sourceName}${sourceName && pageText ? ', ' : ''}${pageText}
                    </p>`
                  : nothing}
                ${block.source_place ? html`<p>${block.source_place}</p>` : nothing}
              </div>
            `
          : html`<button class="word prompt" data-field="sourceTitle" @click=${this._editFrom}>Where it is from</button>`}

        ${block.notes
          ? html`<button class="word note" data-field="notes" @click=${this._editFrom}>${block.notes}</button>`
          : html`<button class="word prompt" data-field="notes" @click=${this._editFrom}>A note</button>`}

        <p class="places">
          ${this.channels.length === 0
            ? html`<span class="quiet">unsorted</span>`
            : html`<span class="quiet">in </span>${this.channels.map(
                (ch, i) => html`${i > 0 ? html`<span class="quiet">, </span>` : nothing}${ch.id === this.sourceChannel?.id
                  ? html`<span class="here">${ch.title}</span>`
                  : html`<button class="word" data-channel=${ch.id} @click=${this._goToChannel}>${ch.title}</button>`}`
              )}`}
        </p>

        <div class="acts">
          <button class="word act" @click=${this._openAddPicker}>Connect</button>
          ${this.sourceChannel
            ? html`<button class="word act" @click=${this._openMovePicker}>Move</button>`
            : nothing}
          ${this.channels.length > 0
            ? html`<button class="word act" @click=${this._openRemove}>Remove</button>`
            : nothing}
          <button class="word act" @click=${this._handleEditMetadata}>Edit</button>
          <button class="word act" @click=${this._openDeleteConfirm}>Delete</button>
        </div>

        <div class="facts">
          ${size ? html`<span>${size}</span>` : nothing}
          <span>${formatDay(block.created_at)}</span>
        </div>

        ${this._actionError
          ? html`<div class="action-error">${this._actionError}</div>`
          : nothing}
      </div>
    `;
  }

  /** The caption as a form: the same lines, in the same order. */
  private _renderCaptionForm(block: Block) {
    const d = this._draft;
    const hasAlt = ['link', 'image', 'video'].includes(block.content.type);
    const input = (name: keyof CaptionDraft, label: string, extra = '', placeholder = '') => html`
      <div class="field">
        <label for="edit-${name}">${label}</label>
        <input
          id="edit-${name}"
          class=${extra}
          name=${name}
          type="text"
          autocomplete="off"
          placeholder=${placeholder}
          .value=${d[name]}
          @input=${this._handleDraftInput}
        />
      </div>
    `;

    return html`
      <form
        class="caption caption-form"
        aria-label="Edit block"
        @submit=${this._handleEditSubmit}
        @keydown=${this._handleEditKeydown}
      >
        ${input('title', 'Title', 'title-input', blockDisplayName({ ...block, title: null }))}
        <div class="pair">${input('creator', 'By')}${input('originalDate', 'Dated')}</div>
        <div class="pair">${input('sourceTitle', 'Source')}${input('sourcePage', 'Page')}</div>
        ${input('sourcePlace', 'Found at')}
        ${input('sourceUrl', 'Link', '', 'https://')}
        <div class="field">
          <label for="edit-notes">Note</label>
          <textarea
            id="edit-notes"
            name="notes"
            rows="4"
            .value=${d.notes}
            @input=${this._handleDraftInput}
          ></textarea>
        </div>
        ${hasAlt ? input('altText', 'Alt text') : nothing}
        <div class="acts form-acts">
          <button class="word act save" type="submit">Save</button>
          <button class="word act" type="button" @click=${this._cancelEdit}>Cancel · esc</button>
        </div>
      </form>
    `;
  }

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
          <span aria-hidden="true">/</span>
          <span class="breadcrumb-here">${blockDisplayName(block)}</span>
        </nav>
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

        ${this._editing ? this._renderCaptionForm(block) : this._renderCaption(block)}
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

      <garden-channel-picker
        ?open=${this._picking !== null}
        .channels=${this._pickerChannels}
        modalTitle=${this._picking === 'move'
          ? 'Move Block to'
          : this._picking === 'remove'
            ? 'Remove Block from'
            : 'Add Block to'}
        .allowCreate=${this._picking !== 'remove'}
        @garden:channel-pick=${this._handleChannelPick}
        @garden:channel-pick-new=${this._handleChannelPickNew}
        @garden:modal-close=${this._closePicker}
      ></garden-channel-picker>

      <garden-confirm-modal
        ?open=${this._removeFrom !== null}
        modalTitle="Remove Block"
        message=${this._removeMessage}
        confirmText="Remove"
        @garden:confirm=${this._handleRemoveConfirm}
        @garden:cancel=${this._closeRemoveConfirm}
        @garden:modal-close=${this._closeRemoveConfirm}
      ></garden-confirm-modal>

      <garden-confirm-modal
        ?open=${this._deleteConfirmOpen}
        modalTitle="Delete Block"
        message="Delete this block from Garden for good, from every channel? Scans in the imported folder are kept."
        confirmText="Delete"
        @garden:confirm=${this._handleDeleteConfirm}
        @garden:cancel=${this._closeDeleteConfirm}
        @garden:modal-close=${this._closeDeleteConfirm}
      ></garden-confirm-modal>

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
