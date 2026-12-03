//! Block-related Tauri commands.
//!
//! This module provides 5 commands for block CRUD operations:
//! - `block_create` - Create a new block
//! - `block_create_batch` - Create multiple blocks at once
//! - `block_get` - Get a block by ID
//! - `block_update` - Update a block
//! - `block_delete` - Delete a block
//! - `block_delete_batch` - Delete several blocks and their media files
//! - `block_list_unconnected` - List blocks that are in no channel

use garden_core::models::{Block, BlockId, BlockUpdate, NewBlock};
use tauri::State;
use tracing::instrument;

use crate::error::{CommandResult, TauriError};
use crate::state::AppState;

/// Create a new block.
///
/// # Arguments
///
/// * `new_block` - The block content (text or link)
///
/// # Returns
///
/// The created block with generated ID and timestamps.
///
/// # Errors
///
/// - `VALIDATION_ERROR` if the content is invalid (empty text, invalid URL, etc.)
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state, new_block))]
pub async fn block_create(state: State<'_, AppState>, new_block: NewBlock) -> CommandResult<Block> {
    state
        .service()
        .create_block(new_block)
        .await
        .map_err(TauriError::from)
}

/// Create multiple blocks at once.
///
/// This is more efficient than creating blocks one by one when importing
/// or bulk-adding content.
///
/// # Arguments
///
/// * `new_blocks` - The list of blocks to create
///
/// # Returns
///
/// The created blocks with generated IDs and timestamps.
///
/// # Errors
///
/// - `VALIDATION_ERROR` if any content is invalid
/// - `DATABASE_ERROR` for storage failures (entire batch is rolled back)
#[tauri::command]
#[instrument(skip(state, new_blocks), fields(count = new_blocks.len()))]
pub async fn block_create_batch(
    state: State<'_, AppState>,
    new_blocks: Vec<NewBlock>,
) -> CommandResult<Vec<Block>> {
    state
        .service()
        .create_blocks(new_blocks)
        .await
        .map_err(TauriError::from)
}

/// Get a block by ID.
///
/// # Arguments
///
/// * `id` - The block ID
///
/// # Returns
///
/// The block if found.
///
/// # Errors
///
/// - `BLOCK_NOT_FOUND` if no block exists with this ID
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state), fields(block_id = %id.0))]
pub async fn block_get(state: State<'_, AppState>, id: BlockId) -> CommandResult<Block> {
    state
        .service()
        .get_block(&id)
        .await
        .map_err(TauriError::from)
}

/// Update a block.
///
/// # Arguments
///
/// * `id` - The block ID to update
/// * `update` - The new content (if provided)
///
/// # Returns
///
/// The updated block.
///
/// # Errors
///
/// - `BLOCK_NOT_FOUND` if no block exists with this ID
/// - `VALIDATION_ERROR` if the new content is invalid
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state, update), fields(block_id = %id.0))]
pub async fn block_update(
    state: State<'_, AppState>,
    id: BlockId,
    update: BlockUpdate,
) -> CommandResult<Block> {
    state
        .service()
        .update_block(&id, update)
        .await
        .map_err(TauriError::from)
}

/// Apply the same metadata update to several blocks.
///
/// Used to give a batch of blocks a shared source. Fields the update omits
/// are kept on each block.
///
/// # Arguments
///
/// * `ids` - The blocks to update
/// * `update` - The metadata to set; it must not include `content`
///
/// # Returns
///
/// The updated blocks, in the order of `ids`.
///
/// # Errors
///
/// - `BLOCK_NOT_FOUND` if any ID is unknown (no block is changed)
/// - `VALIDATION_ERROR` if the update includes content
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state, update), fields(count = ids.len()))]
pub async fn block_update_batch(
    state: State<'_, AppState>,
    ids: Vec<BlockId>,
    update: BlockUpdate,
) -> CommandResult<Vec<Block>> {
    state
        .service()
        .update_blocks(&ids, update)
        .await
        .map_err(TauriError::from)
}

/// Delete a block.
///
/// This also removes all connections between this block and any channels.
///
/// # Arguments
///
/// * `id` - The block ID to delete
///
/// # Errors
///
/// - `BLOCK_NOT_FOUND` if no block exists with this ID
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state), fields(block_id = %id.0))]
pub async fn block_delete(state: State<'_, AppState>, id: BlockId) -> CommandResult<()> {
    state
        .service()
        .delete_block(&id)
        .await
        .map_err(TauriError::from)
}

/// Delete several blocks for good, with their media files.
///
/// Nothing is deleted if one of the blocks does not exist. A media file
/// that cannot be removed is logged and left behind; the block is still
/// deleted.
///
/// # Errors
///
/// - `BLOCK_NOT_FOUND` if a block does not exist (nothing is deleted)
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state, ids), fields(count = ids.len()))]
pub async fn block_delete_batch(
    state: State<'_, AppState>,
    ids: Vec<BlockId>,
) -> CommandResult<()> {
    let deleted = state
        .service()
        .delete_blocks(&ids)
        .await
        .map_err(TauriError::from)?;

    for block in &deleted {
        if let Some(file_path) = block.content.file_path() {
            if let Err(e) = state.media_service().delete(file_path).await {
                tracing::warn!(path = %file_path, error = %e, "could not delete media file");
            }
        }
    }
    Ok(())
}

/// List every block that is in no channel, newest first.
///
/// # Errors
///
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state))]
pub async fn block_list_unconnected(state: State<'_, AppState>) -> CommandResult<Vec<Block>> {
    state
        .service()
        .get_unconnected_blocks()
        .await
        .map_err(TauriError::from)
}

#[cfg(test)]
mod tests {
    // Integration tests require Tauri test harness
    // See tests/ directory for integration tests
}
