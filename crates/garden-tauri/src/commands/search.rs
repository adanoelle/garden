//! Search commands: finding channels and blocks by what is written.
//!
//! - `search` - Find channels and blocks that match a query

use garden_core::models::SearchResults;
use tauri::State;
use tracing::instrument;

use crate::error::{CommandResult, TauriError};
use crate::state::AppState;

/// Find channels and blocks by what is written about them.
///
/// `query` is as typed: words that must all be found, any of them kept to
/// one line of a block's caption by naming it (`by:sargent`,
/// `dated:1905`, `source:"portraits of artists"`). Case and accents are
/// ignored, and a word matches from its beginning. Blocks come best first,
/// a page at a time. An empty query finds nothing.
///
/// # Errors
///
/// - `DATABASE_ERROR` for storage failures
#[tauri::command]
#[instrument(skip(state))]
pub async fn search(
    state: State<'_, AppState>,
    query: String,
    limit: usize,
    offset: usize,
) -> CommandResult<SearchResults> {
    state
        .service()
        .search(&query, limit, offset)
        .await
        .map_err(TauriError::from)
}
