//! Timeline commands: the archive counted and listed along time.
//!
//! - `timeline_periods` - Count blocks by month or year on a clock
//! - `timeline_blocks` - List the blocks of one period

use garden_core::models::{Block, ChannelId, Page, TimeBucket, TimeClock};
use tauri::State;
use tracing::instrument;

use crate::error::{CommandResult, TauriError};
use crate::state::AppState;

/// Count blocks by period on a clock, earliest first.
///
/// Periods are months for when blocks were added or connected, and years
/// for when they were made. With a channel, only its blocks are counted.
///
/// # Errors
///
/// - `CHANNEL_NOT_FOUND` if the channel does not exist
/// - `INVALID_INPUT` if the clock is `connected` and no channel is given
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state))]
pub async fn timeline_periods(
    state: State<'_, AppState>,
    clock: TimeClock,
    channel_id: Option<ChannelId>,
) -> CommandResult<Vec<TimeBucket>> {
    state
        .service()
        .timeline(clock, channel_id.as_ref())
        .await
        .map_err(TauriError::from)
}

/// The blocks of one period on a clock, in date order, a page at a time.
///
/// # Errors
///
/// - `CHANNEL_NOT_FOUND` if the channel does not exist
/// - `INVALID_INPUT` if the clock is `connected` and no channel is given
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state))]
pub async fn timeline_blocks(
    state: State<'_, AppState>,
    clock: TimeClock,
    channel_id: Option<ChannelId>,
    year: i32,
    month: Option<u32>,
    limit: usize,
    offset: usize,
) -> CommandResult<Page<Block>> {
    state
        .service()
        .timeline_blocks(clock, channel_id.as_ref(), year, month, limit, offset)
        .await
        .map_err(TauriError::from)
}
