import { html, css, CSSResultGroup, nothing } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { GardenElement } from '../GardenElement.js';

/**
 * A channel that can be picked.
 */
export interface PickableChannel {
  id: string;
  title: string;
}

/**
 * Dialog for choosing a channel to put blocks into.
 *
 * Type to narrow the list. Arrow keys move through it and Enter picks. A
 * name that matches no channel can be made into a new one.
 *
 * @fires garden:channel-pick - `{ channelId }` when an existing channel is picked
 * @fires garden:channel-pick-new - `{ title }` when a new channel is asked for
 * @fires garden:modal-close - When the dialog is closed
 */
@customElement('garden-channel-picker')
export class GardenChannelPicker extends GardenElement {
  static override styles: CSSResultGroup = [
    GardenElement.sharedStyles,
    css`
      :host {
        display: contents;
      }

      .backdrop {
        position: fixed;
        inset: 0;
        z-index: 100;
        background-color: color-mix(in srgb, var(--garden-bg) 70%, transparent);
      }

      .modal {
        position: fixed;
        top: 50%;
        left: 50%;
        transform: translate(-50%, -50%);
        z-index: 101;

        background-color: var(--garden-bg);
        border: 1px solid var(--garden-line);
        padding: var(--garden-space-6);

        width: 420px;
        max-width: calc(100vw - 2 * var(--garden-space-4));
        max-height: 80vh;

        display: flex;
        flex-direction: column;
        gap: var(--garden-space-4);
      }

      .header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding-bottom: var(--garden-space-3);
        border-bottom: 1px solid var(--garden-line);
      }

      .title {
        /* Lowercase by style, so the words keep their case for a reader */
        text-transform: lowercase;
        font-size: var(--garden-text-base);
        font-weight: 500;
        margin: 0;
      }

      .close-button {
        background: transparent;
        border: none;
        padding: var(--garden-space-2);
        cursor: pointer;
        color: var(--garden-fg-muted);
        font-size: var(--garden-text-xl);
        line-height: 1;
      }

      .close-button:hover {
        color: var(--garden-fg);
        box-shadow: inset 0 0 0 1px var(--garden-line);
      }

      .close-button:focus-visible {
        outline: var(--garden-focus-ring);
        outline-offset: 2px;
      }

      .filter {
        width: 100%;
        box-sizing: border-box;
        padding: var(--garden-space-2) var(--garden-space-3);
        font-family: inherit;
        font-size: var(--garden-text-base);
        color: var(--garden-fg);
        background: var(--garden-bg);
        border: 1px solid var(--garden-line);
      }

      .filter:focus {
        outline: var(--garden-focus-ring);
        outline-offset: 1px;
      }

      .filter::placeholder {
        color: var(--garden-fg-muted);
      }

      .list {
        display: flex;
        flex-direction: column;
        overflow-y: auto;
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .option {
        display: block;
        width: 100%;
        box-sizing: border-box;
        padding: var(--garden-space-2) var(--garden-space-3);
        font-family: inherit;
        font-size: var(--garden-text-base);
        text-align: left;
        color: var(--garden-fg);
        background: transparent;
        border: 1px solid transparent;
        cursor: pointer;
      }

      .option.active {
        border-color: var(--garden-fg);
      }

      .option:hover {
        border-color: var(--garden-line);
      }

      .option.new {
        color: var(--garden-fg-muted);
      }

      .option.new:hover {
        color: var(--garden-fg);
      }

      .empty {
        padding: var(--garden-space-3);
        color: var(--garden-fg-muted);
      }
    `,
  ];

  /** Whether the dialog is open */
  @property({ type: Boolean, reflect: true })
  open = false;

  /** Channels to choose from */
  @property({ type: Array })
  channels: PickableChannel[] = [];

  /** Title shown in the header */
  @property()
  modalTitle = 'Add to Channel';

  /** Offer to create a channel from a name that matches none */
  @property({ type: Boolean, attribute: 'allow-create' })
  allowCreate = true;

  @state()
  private _filter = '';

  /** Index of the highlighted option, counting the "new channel" option last */
  @state()
  private _active = 0;

  private get _matches(): PickableChannel[] {
    const needle = this._filter.trim().toLowerCase();
    if (!needle) return this.channels;
    return this.channels.filter((c) => c.title.toLowerCase().includes(needle));
  }

  /** The name a new channel would get, if one can be made from the filter. */
  private get _newTitle(): string | null {
    const title = this._filter.trim();
    if (!this.allowCreate || !title) return null;
    const exists = this.channels.some((c) => c.title.toLowerCase() === title.toLowerCase());
    return exists ? null : title;
  }

  override willUpdate(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open) {
      this._filter = '';
      this._active = 0;
    }
  }

  override updated(changed: Map<string, unknown>) {
    if (changed.has('open') && this.open) {
      const input = this.shadowRoot?.querySelector<HTMLInputElement>('.filter');
      input?.focus();
    }
  }

  private _close = () => {
    this.emit('modal-close', {});
  };

  private _pick(channel: PickableChannel) {
    this.emit('channel-pick', { channelId: channel.id });
  }

  private _pickNew(title: string) {
    this.emit('channel-pick-new', { title });
  }

  private _handleInput = (e: Event) => {
    this._filter = (e.target as HTMLInputElement).value;
    this._active = 0;
  };

  private _handleKeydown = (e: KeyboardEvent) => {
    const matches = this._matches;
    const newTitle = this._newTitle;
    const count = matches.length + (newTitle ? 1 : 0);

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this._close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (count > 0) this._active = (this._active + 1) % count;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (count > 0) this._active = (this._active - 1 + count) % count;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const channel = matches[this._active];
      if (channel) {
        this._pick(channel);
      } else if (newTitle && this._active === matches.length) {
        this._pickNew(newTitle);
      }
    }
  };

  override render() {
    if (!this.open) return nothing;

    const matches = this._matches;
    const newTitle = this._newTitle;

    return html`
      <div class="backdrop" @click=${this._close}></div>
      <div
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="picker-title"
        @keydown=${this._handleKeydown}
      >
        <header class="header">
          <h2 id="picker-title" class="title">${this.modalTitle}</h2>
          <button class="close-button" @click=${this._close} aria-label="Close">×</button>
        </header>

        <input
          class="filter"
          type="text"
          placeholder=${this.allowCreate ? 'Find or name a channel' : 'Find a channel'}
          aria-label="Channel"
          .value=${this._filter}
          @input=${this._handleInput}
        />

        <ul class="list" role="listbox">
          ${matches.map(
            (channel, i) => html`
              <li role="presentation">
                <button
                  class="option ${i === this._active ? 'active' : ''}"
                  role="option"
                  aria-selected=${i === this._active ? 'true' : 'false'}
                  @click=${() => this._pick(channel)}
                >
                  ${channel.title}
                </button>
              </li>
            `
          )}
          ${newTitle
            ? html`
                <li role="presentation">
                  <button
                    class="option new ${this._active === matches.length ? 'active' : ''}"
                    role="option"
                    aria-selected=${this._active === matches.length ? 'true' : 'false'}
                    @click=${() => this._pickNew(newTitle)}
                  >
                    New channel “${newTitle}”
                  </button>
                </li>
              `
            : nothing}
          ${matches.length === 0 && !newTitle
            ? html`<li class="empty">No other channels yet. Type a name to make one.</li>`
            : nothing}
        </ul>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'garden-channel-picker': GardenChannelPicker;
  }
}
