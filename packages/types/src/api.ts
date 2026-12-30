/**
 * Type-safe API wrapper for Garden Tauri commands.
 *
 * This module provides a type-safe interface for invoking Tauri commands
 * from the frontend. It wraps the low-level `invoke` function with
 * proper TypeScript types and error handling.
 *
 * @example
 * ```typescript
 * import { garden, GardenError } from '@garden/types';
 *
 * // Create a channel
 * const channel = await garden.channels.create({
 *   title: 'My Channel',
 *   description: 'A description'
 * });
 *
 * // Handle errors
 * try {
 *   await garden.channels.get({ id: 'invalid-id' });
 * } catch (e) {
 *   if (e instanceof GardenError && e.code === 'CHANNEL_NOT_FOUND') {
 *     console.log('Channel not found:', e.entityId);
 *   }
 * }
 * ```
 */

import { invoke } from "@tauri-apps/api/core";

import type {
  Block,
  BlockId,
  BlockUpdate,
  NewBlock,
} from "./generated/index.js";
import type {
  Channel,
  ChannelId,
  ChannelUpdate,
  NewChannel,
} from "./generated/index.js";
import type { Connection } from "./generated/index.js";
import type { Page } from "./generated/index.js";
import type {
  SearchResults,
  TimeBucket,
  TimeClock,
} from "./generated/index.js";
import type { ErrorCode, TauriError } from "./generated/index.js";
import type { MediaImportResult } from "./generated/index.js";

// Re-export types for convenience
export type { ErrorCode, TauriError };

/**
 * Custom error class for Garden API errors.
 *
 * Provides structured error information from the backend:
 * - `code`: Machine-readable error code for programmatic handling
 * - `message`: Human-readable error message for display
 * - `entityId`: Optional ID of the entity that caused the error
 */
export class GardenError extends Error {
  readonly code: ErrorCode;
  readonly entityId: string | null;

  constructor(err: TauriError) {
    super(err.message);
    this.name = "GardenError";
    this.code = err.code;
    this.entityId = err.entityId;
  }

  /**
   * Check if this is a "not found" error.
   */
  isNotFound(): boolean {
    return (
      this.code === "CHANNEL_NOT_FOUND" ||
      this.code === "BLOCK_NOT_FOUND" ||
      this.code === "CONNECTION_NOT_FOUND"
    );
  }

  /**
   * Check if this is a validation error.
   */
  isValidationError(): boolean {
    return this.code === "VALIDATION_ERROR";
  }

  /**
   * Check if this is a duplicate error.
   */
  isDuplicate(): boolean {
    return this.code === "DUPLICATE_ERROR";
  }
}

/**
 * Wrap an invoke call with proper error handling.
 */
async function safeInvoke<T>(
  cmd: string,
  args?: Record<string, unknown>,
): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (error) {
    // Tauri returns errors as plain objects matching TauriError
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      "message" in error
    ) {
      throw new GardenError(error as TauriError);
    }
    // Re-throw unknown errors
    throw error;
  }
}

/**
 * Channel API methods.
 */
export const channels = {
  /**
   * Create a new channel.
   */
  create(newChannel: NewChannel): Promise<Channel> {
    return safeInvoke<Channel>("channel_create", { newChannel });
  },

  /**
   * Get a channel by ID.
   */
  get(id: ChannelId): Promise<Channel> {
    return safeInvoke<Channel>("channel_get", { id });
  },

  /**
   * List channels with pagination.
   */
  list(options?: { limit?: number; offset?: number }): Promise<Page<Channel>> {
    return safeInvoke<Page<Channel>>("channel_list", {
      limit: options?.limit,
      offset: options?.offset,
    });
  },

  /**
   * Update a channel.
   */
  update(id: ChannelId, update: ChannelUpdate): Promise<Channel> {
    return safeInvoke<Channel>("channel_update", { id, update });
  },

  /**
   * Delete a channel.
   */
  delete(id: ChannelId): Promise<void> {
    return safeInvoke<void>("channel_delete", { id });
  },

  /**
   * Get total channel count.
   */
  count(): Promise<number> {
    return safeInvoke<number>("channel_count", {});
  },
};

/**
 * Block API methods.
 */
export const blocks = {
  /**
   * Create a new block.
   */
  create(newBlock: NewBlock): Promise<Block> {
    return safeInvoke<Block>("block_create", { newBlock });
  },

  /**
   * Create multiple blocks at once.
   */
  createBatch(newBlocks: NewBlock[]): Promise<Block[]> {
    return safeInvoke<Block[]>("block_create_batch", { newBlocks });
  },

  /**
   * Get a block by ID.
   */
  get(id: BlockId): Promise<Block> {
    return safeInvoke<Block>("block_get", { id });
  },

  /**
   * Delete several blocks for good, with their media files.
   */
  deleteBatch(ids: BlockId[]): Promise<void> {
    return safeInvoke<void>("block_delete_batch", { ids });
  },

  /**
   * List every block that is in no channel, newest first.
   */
  listUnconnected(): Promise<Block[]> {
    return safeInvoke<Block[]>("block_list_unconnected", {});
  },

  /**
   * Update a block.
   */
  update(id: BlockId, update: BlockUpdate): Promise<Block> {
    return safeInvoke<Block>("block_update", { id, update });
  },

  /**
   * Apply the same metadata update to several blocks, for example to give
   * every page scanned from one book the same source. The update must not
   * include `content`.
   */
  updateBatch(ids: BlockId[], update: BlockUpdate): Promise<Block[]> {
    return safeInvoke<Block[]>("block_update_batch", { ids, update });
  },

  /**
   * Delete a block.
   */
  delete(id: BlockId): Promise<void> {
    return safeInvoke<void>("block_delete", { id });
  },
};

/**
 * Connection API methods.
 */
export const connections = {
  /**
   * Connect a block to a channel.
   */
  connect(
    blockId: BlockId,
    channelId: ChannelId,
    position?: number,
  ): Promise<Connection> {
    return safeInvoke<Connection>("connection_connect", {
      blockId,
      channelId,
      position,
    });
  },

  /**
   * Connect multiple blocks to a channel.
   */
  connectBatch(
    blockIds: BlockId[],
    channelId: ChannelId,
    startingPosition?: number,
  ): Promise<Connection[]> {
    return safeInvoke<Connection[]>("connection_connect_batch", {
      blockIds,
      channelId,
      startingPosition,
    });
  },

  /**
   * Put blocks into a channel, skipping any already there. With
   * `removeFrom`, the blocks are also taken out of that channel (a move).
   * Resolves to the number of blocks newly added.
   */
  addBlocks(
    blockIds: BlockId[],
    channelId: ChannelId,
    removeFrom?: ChannelId,
  ): Promise<number> {
    return safeInvoke<number>("connection_add_blocks", {
      blockIds,
      channelId,
      removeFrom,
    });
  },

  /**
   * Disconnect a block from a channel.
   */
  disconnect(blockId: BlockId, channelId: ChannelId): Promise<void> {
    return safeInvoke<void>("connection_disconnect", { blockId, channelId });
  },

  /**
   * Get a specific connection.
   */
  get(blockId: BlockId, channelId: ChannelId): Promise<Connection> {
    return safeInvoke<Connection>("connection_get", { blockId, channelId });
  },

  /**
   * Get all blocks in a channel.
   */
  getBlocksInChannel(channelId: ChannelId): Promise<Block[]> {
    return safeInvoke<Block[]>("connection_get_blocks_in_channel", {
      channelId,
    });
  },

  /**
   * Get all blocks in a channel with their positions.
   */
  getBlocksWithPositions(channelId: ChannelId): Promise<[Block, number][]> {
    return safeInvoke<[Block, number][]>(
      "connection_get_blocks_with_positions",
      {
        channelId,
      },
    );
  },

  /**
   * Get all channels containing a block.
   */
  getChannelsForBlock(blockId: BlockId): Promise<Channel[]> {
    return safeInvoke<Channel[]>("connection_get_channels_for_block", {
      blockId,
    });
  },

  /**
   * Reorder a block within a channel.
   */
  reorder(
    channelId: ChannelId,
    blockId: BlockId,
    newPosition: number,
  ): Promise<void> {
    return safeInvoke<void>("connection_reorder", {
      channelId,
      blockId,
      newPosition,
    });
  },
};

/**
 * Media API methods.
 */
export const media = {
  /**
   * Import media from a URL.
   *
   * Downloads the file, detects its type, extracts metadata, and stores it
   * in the appropriate media subdirectory.
   *
   * @param url - The URL to download from (must be a valid HTTP/HTTPS URL)
   * @returns MediaImportResult containing the stored file path and metadata
   *
   * @example
   * ```typescript
   * const result = await garden.media.importFromUrl('https://example.com/image.jpg');
   * // result.file_path = "images/a1b2c3d4.jpg"
   * // result.mime_type = "image/jpeg"
   * ```
   */
  importFromUrl(url: string): Promise<MediaImportResult> {
    return safeInvoke<MediaImportResult>("media_import_from_url", { url });
  },

  /**
   * Import media from a local file.
   *
   * Copies the file to the media directory, detects its type, and extracts metadata.
   *
   * @param path - Absolute path to the source file
   * @returns MediaImportResult containing the stored file path and metadata
   *
   * @example
   * ```typescript
   * const result = await garden.media.importFromFile('/Users/alice/Downloads/photo.png');
   * // result.file_path = "images/e5f6g7h8.png"
   * ```
   */
  importFromFile(path: string): Promise<MediaImportResult> {
    return safeInvoke<MediaImportResult>("media_import_from_file", { path });
  },

  /**
   * Delete a media file.
   *
   * Removes the file from the media directory. This should be called when
   * deleting a block that contains media content.
   *
   * @param filePath - Relative path within media directory (e.g., "images/a1b2c3d4.jpg")
   */
  delete(filePath: string): Promise<void> {
    return safeInvoke<void>("media_delete", { filePath });
  },

  /**
   * Check if a media file exists.
   *
   * @param filePath - Relative path within media directory
   * @returns true if the file exists, false otherwise
   */
  exists(filePath: string): Promise<boolean> {
    return safeInvoke<boolean>("media_exists", { filePath });
  },

  /**
   * Get the full filesystem path for a media file.
   *
   * This is primarily useful for debugging or when you need the absolute path
   * rather than the asset:// URL.
   *
   * @param filePath - Relative path within media directory
   * @returns The absolute filesystem path to the media file
   */
  getFullPath(filePath: string): Promise<string> {
    return safeInvoke<string>("media_get_full_path", { filePath });
  },
};

/**
 * Unified Garden API.
 *
 * Provides type-safe access to all Garden IPC commands.
 */
// ─────────────────────────────────────────────────────────────────────────────
// Timeline API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The archive along time. A block has three clocks: when it was added,
 * when it was put into a channel (`connected`, which needs a channel), and
 * when the thing was made.
 */
export const timeline = {
  /**
   * Count blocks by period, earliest first: months for `added` and
   * `connected`, years for `made`. With a channel, only its blocks.
   */
  periods(clock: TimeClock, channelId?: ChannelId): Promise<TimeBucket[]> {
    return safeInvoke<TimeBucket[]>("timeline_periods", { clock, channelId });
  },

  /**
   * The blocks of one period, in date order. `month` is 1 to 12, and is
   * left out for the `made` clock, whose periods are years.
   */
  blocks(
    clock: TimeClock,
    year: number,
    month: number | null,
    options: { channelId?: ChannelId; limit?: number; offset?: number } = {},
  ): Promise<Page<Block>> {
    return safeInvoke<Page<Block>>("timeline_blocks", {
      clock,
      channelId: options.channelId,
      year,
      month,
      limit: options.limit ?? 500,
      offset: options.offset ?? 0,
    });
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Search API
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Find channels and blocks by what is written about them.
 *
 * The query is as typed: words that must all be found, any of them kept to
 * one line of a block's caption by naming it (`by:sargent`, `dated:1905`,
 * `source:"portraits of artists"`; also `title:`, `place:`, `note:`,
 * `text:` and `link:`). Case and accents are ignored, and a word matches
 * from its beginning. Blocks come best first. An empty query finds nothing.
 */
export function search(
  query: string,
  options: { limit?: number; offset?: number } = {},
): Promise<SearchResults> {
  return safeInvoke<SearchResults>("search", {
    query,
    limit: options.limit ?? 500,
    offset: options.offset ?? 0,
  });
}

export const garden = {
  channels,
  blocks,
  connections,
  media,
  timeline,
  search,
};

export default garden;
