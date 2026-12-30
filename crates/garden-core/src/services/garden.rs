//! GardenService - unified service for all domain operations.
//!
//! This struct-based service holds references to all repositories,
//! providing an ergonomic API for domain operations that span multiple
//! aggregates (e.g., connecting blocks to channels).
//!
//! # Observability
//!
//! All service methods are instrumented with `tracing` spans for observability.
//! To see traces, ensure a tracing subscriber is configured in your application.

use chrono::Utc;
use tracing::{info, instrument};

use crate::error::{DomainError, DomainResult};
use crate::models::{
    blocks_in_period, count_periods, Block, BlockContent, BlockId, BlockUpdate, Channel, ChannelId,
    ChannelUpdate, Connection, NewBlock, NewChannel, Page, SearchQuery, SearchResults, TimeBucket,
    TimeClock,
};
use crate::ports::{BlockRepository, ChannelRepository, ConnectionRepository};

/// Unified service for Garden domain operations.
///
/// This service combines access to channels, blocks, and connections,
/// making cross-aggregate operations (like connecting a block to a channel)
/// more ergonomic than passing multiple repository references.
///
/// # Example
///
/// ```ignore
/// let service = GardenService::new(channel_repo, block_repo, conn_repo);
///
/// // Create a channel and block
/// let channel = service.create_channel(NewChannel { title: "My Channel".into(), description: None }).await?;
/// let block = service.create_block(NewBlock { content: BlockContent::text("Hello") }).await?;
///
/// // Connect them
/// let connection = service.connect_block(&block.id, &channel.id, None).await?;
/// ```
pub struct GardenService<CR, BR, CNR> {
    channels: CR,
    blocks: BR,
    connections: CNR,
}

impl<CR, BR, CNR> GardenService<CR, BR, CNR>
where
    CR: ChannelRepository,
    BR: BlockRepository,
    CNR: ConnectionRepository,
{
    /// Create a new GardenService with the given repositories.
    pub fn new(channels: CR, blocks: BR, connections: CNR) -> Self {
        Self {
            channels,
            blocks,
            connections,
        }
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Channel Operations
    // ─────────────────────────────────────────────────────────────────────────

    /// Create a new channel.
    #[instrument(skip(self), fields(title = %new_channel.title))]
    pub async fn create_channel(&self, new_channel: NewChannel) -> DomainResult<Channel> {
        crate::validation::validate_channel_title(&new_channel.title)?;

        let channel = if let Some(desc) = new_channel.description {
            Channel::with_description(new_channel.title, desc)
        } else {
            Channel::new(new_channel.title)
        };

        self.channels.create(&channel).await?;
        Ok(channel)
    }

    /// Get a channel by ID.
    #[instrument(skip(self), fields(channel_id = %id.0))]
    pub async fn get_channel(&self, id: &ChannelId) -> DomainResult<Channel> {
        self.channels
            .get(id)
            .await?
            .ok_or_else(|| DomainError::ChannelNotFound(id.clone()))
    }

    /// List channels with pagination.
    #[instrument(skip(self))]
    pub async fn list_channels(&self, limit: usize, offset: usize) -> DomainResult<Page<Channel>> {
        Ok(self.channels.list(limit, offset).await?)
    }

    /// Update a channel.
    #[instrument(skip(self, update), fields(channel_id = %id.0))]
    pub async fn update_channel(
        &self,
        id: &ChannelId,
        update: ChannelUpdate,
    ) -> DomainResult<Channel> {
        let mut channel = self.get_channel(id).await?;

        if let Some(title) = update.title {
            crate::validation::validate_channel_title(&title)?;
            channel.title = title;
        }

        // Apply description update using FieldUpdate
        channel.description = update.description.apply(channel.description);

        channel.updated_at = Utc::now();
        self.channels.update(&channel).await?;
        info!("Channel updated");
        Ok(channel)
    }

    /// Delete a channel.
    #[instrument(skip(self), fields(channel_id = %id.0))]
    pub async fn delete_channel(&self, id: &ChannelId) -> DomainResult<()> {
        // Verify channel exists
        let _ = self.get_channel(id).await?;
        self.channels.delete(id).await?;
        info!("Channel deleted");
        Ok(())
    }

    /// Count total channels.
    pub async fn count_channels(&self) -> DomainResult<usize> {
        Ok(self.channels.count().await?)
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Block Operations
    // ─────────────────────────────────────────────────────────────────────────

    /// Create a new block.
    #[instrument(skip(self, new_block))]
    pub async fn create_block(&self, new_block: NewBlock) -> DomainResult<Block> {
        Self::validate_content(&new_block.content)?;

        let mut block = Block::new(new_block.content);
        // Apply metadata from NewBlock
        block.source_url = new_block.source_url;
        block.source_title = new_block.source_title;
        block.creator = new_block.creator;
        block.original_date = new_block.original_date;
        block.source_page = new_block.source_page;
        block.source_place = new_block.source_place;
        block.title = new_block.title;
        block.notes = new_block.notes;

        self.blocks.create(&block).await?;
        info!(block_id = %block.id.0, "Block created");
        Ok(block)
    }

    /// Create multiple blocks at once.
    #[instrument(skip(self, new_blocks), fields(count = new_blocks.len()))]
    pub async fn create_blocks(&self, new_blocks: Vec<NewBlock>) -> DomainResult<Vec<Block>> {
        // Validate all first
        for new_block in &new_blocks {
            Self::validate_content(&new_block.content)?;
        }

        let blocks: Vec<Block> = new_blocks
            .into_iter()
            .map(|nb| Block::new(nb.content))
            .collect();

        self.blocks.create_batch(&blocks).await?;
        info!(count = blocks.len(), "Blocks created");
        Ok(blocks)
    }

    /// Get a block by ID.
    #[instrument(skip(self), fields(block_id = %id.0))]
    pub async fn get_block(&self, id: &BlockId) -> DomainResult<Block> {
        self.blocks
            .get(id)
            .await?
            .ok_or_else(|| DomainError::BlockNotFound(id.clone()))
    }

    /// Update a block.
    #[instrument(skip(self, update), fields(block_id = %id.0))]
    pub async fn update_block(&self, id: &BlockId, update: BlockUpdate) -> DomainResult<Block> {
        let mut block = self.get_block(id).await?;
        Self::apply_update(&mut block, update)?;
        self.blocks.update(&block).await?;
        info!("Block updated");
        Ok(block)
    }

    /// Change a block in memory as an update asks, and mark it as changed
    /// now. Nothing is stored.
    fn apply_update(block: &mut Block, update: BlockUpdate) -> DomainResult<()> {
        // Update content if provided
        if let Some(content) = update.content {
            Self::validate_content(&content)?;
            block.content = content;
        }

        // Apply archive metadata field updates using FieldUpdate
        // None means "keep" (field not provided), Some(FieldUpdate) applies the update
        if let Some(field_update) = update.source_url {
            block.source_url = field_update.apply(block.source_url.take());
        }
        if let Some(field_update) = update.source_title {
            block.source_title = field_update.apply(block.source_title.take());
        }
        if let Some(field_update) = update.creator {
            block.creator = field_update.apply(block.creator.take());
        }
        if let Some(field_update) = update.original_date {
            block.original_date = field_update.apply(block.original_date.take());
        }
        if let Some(field_update) = update.source_page {
            block.source_page = field_update.apply(block.source_page.take());
        }
        if let Some(field_update) = update.source_place {
            block.source_place = field_update.apply(block.source_place.take());
        }
        if let Some(field_update) = update.title {
            block.title = field_update.apply(block.title.take());
        }
        if let Some(field_update) = update.notes {
            block.notes = field_update.apply(block.notes.take());
        }

        block.updated_at = Utc::now();
        Ok(())
    }

    /// Apply the same metadata update to several blocks.
    ///
    /// This is for giving a batch of blocks a shared source, for example
    /// every page scanned from one book. Fields the update omits are kept
    /// on each block. The update must not carry content, which is
    /// particular to one block.
    ///
    /// Every block is looked up before any is changed, so an unknown ID
    /// leaves all blocks as they were.
    #[instrument(skip(self, update), fields(count = ids.len()))]
    pub async fn update_blocks(
        &self,
        ids: &[BlockId],
        update: BlockUpdate,
    ) -> DomainResult<Vec<Block>> {
        if update.content.is_some() {
            return Err(DomainError::InvalidInput(
                "a batch update cannot change block content".to_string(),
            ));
        }
        let ids = Self::distinct(ids);
        let mut blocks = Vec::with_capacity(ids.len());
        for id in &ids {
            let mut block = self.get_block(id).await?;
            Self::apply_update(&mut block, update.clone())?;
            blocks.push(block);
        }

        // Stored as one change: all of the blocks, or none.
        self.blocks.update_batch(&blocks).await?;
        info!(count = blocks.len(), "Blocks updated");
        Ok(blocks)
    }

    /// Delete a block.
    #[instrument(skip(self), fields(block_id = %id.0))]
    pub async fn delete_block(&self, id: &BlockId) -> DomainResult<()> {
        // Verify block exists
        let _ = self.get_block(id).await?;
        self.blocks.delete(id).await?;
        info!("Block deleted");
        Ok(())
    }

    /// Delete several blocks, and return them as they were.
    ///
    /// Every block is looked up first, so nothing is deleted if one of them
    /// is missing. The caller uses the returned blocks to remove their media
    /// files.
    #[instrument(skip(self, ids), fields(count = ids.len()))]
    pub async fn delete_blocks(&self, ids: &[BlockId]) -> DomainResult<Vec<Block>> {
        let ids = Self::distinct(ids);
        let mut blocks = Vec::with_capacity(ids.len());
        for id in &ids {
            blocks.push(self.get_block(id).await?);
        }

        // Deleted as one change: all of the blocks, or none.
        self.blocks.delete_batch(&ids).await?;
        info!("Blocks deleted");
        Ok(blocks)
    }

    /// The IDs once each, in the order first given.
    fn distinct(ids: &[BlockId]) -> Vec<BlockId> {
        let mut seen = Vec::with_capacity(ids.len());
        for id in ids {
            if !seen.contains(id) {
                seen.push(id.clone());
            }
        }
        seen
    }

    /// Validate block content using the centralized validation module.
    fn validate_content(content: &BlockContent) -> DomainResult<()> {
        crate::validation::validate_block_content(content)
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Connection Operations
    // ─────────────────────────────────────────────────────────────────────────

    /// Connect a block to a channel.
    ///
    /// If position is None, the block is appended to the end.
    #[instrument(skip(self), fields(block_id = %block_id.0, channel_id = %channel_id.0))]
    pub async fn connect_block(
        &self,
        block_id: &BlockId,
        channel_id: &ChannelId,
        position: Option<i32>,
    ) -> DomainResult<Connection> {
        // Verify block and channel exist
        let _ = self.get_block(block_id).await?;
        let _ = self.get_channel(channel_id).await?;

        // Check if already connected
        if self
            .connections
            .get_connection(block_id, channel_id)
            .await?
            .is_some()
        {
            return Err(DomainError::InvalidInput(
                "block is already connected to this channel".to_string(),
            ));
        }

        // Get position (append if not specified)
        let pos = match position {
            Some(p) => p,
            None => self.connections.next_position(channel_id).await?,
        };

        self.connections.connect(block_id, channel_id, pos).await?;
        info!(position = pos, "Block connected to channel");

        // Return the created connection
        self.connections
            .get_connection(block_id, channel_id)
            .await?
            .ok_or_else(|| DomainError::ConnectionNotFound(block_id.clone(), channel_id.clone()))
    }

    /// Connect multiple blocks to a channel at once.
    ///
    /// Blocks are connected in order, starting at the given position or
    /// appending to the end if position is None.
    pub async fn connect_blocks(
        &self,
        block_ids: &[BlockId],
        channel_id: &ChannelId,
        starting_position: Option<i32>,
    ) -> DomainResult<Vec<Connection>> {
        // Verify channel exists
        let _ = self.get_channel(channel_id).await?;

        // Verify all blocks exist and aren't already connected
        for block_id in block_ids {
            let _ = self.get_block(block_id).await?;
            if self
                .connections
                .get_connection(block_id, channel_id)
                .await?
                .is_some()
            {
                return Err(DomainError::InvalidInput(format!(
                    "block {} is already connected to this channel",
                    block_id.0
                )));
            }
        }

        // Determine starting position
        let start_pos = match starting_position {
            Some(p) => p,
            None => self.connections.next_position(channel_id).await?,
        };

        // Build connection tuples
        let conns: Vec<_> = block_ids
            .iter()
            .enumerate()
            .map(|(i, block_id)| (block_id.clone(), channel_id.clone(), start_pos + i as i32))
            .collect();

        self.connections.connect_batch(&conns).await?;

        // Return created connections
        let mut result = Vec::with_capacity(block_ids.len());
        for block_id in block_ids {
            if let Some(conn) = self
                .connections
                .get_connection(block_id, channel_id)
                .await?
            {
                result.push(conn);
            }
        }

        Ok(result)
    }

    /// Put blocks into a channel, and optionally take them out of another.
    ///
    /// Blocks already in `to` are left where they are. With `remove_from`,
    /// this moves the blocks: they are added to `to` first and only then
    /// removed from the other channel, so a failure part-way leaves a block
    /// in both channels and never in neither.
    ///
    /// Returns how many blocks were newly added to `to`.
    #[instrument(skip(self, block_ids), fields(count = block_ids.len(), channel_id = %to.0))]
    pub async fn add_blocks_to_channel(
        &self,
        block_ids: &[BlockId],
        to: &ChannelId,
        remove_from: Option<&ChannelId>,
    ) -> DomainResult<usize> {
        let _ = self.get_channel(to).await?;
        if let Some(from) = remove_from {
            if from == to {
                return Err(DomainError::InvalidInput(
                    "cannot move blocks into the channel they are in".to_string(),
                ));
            }
            let _ = self.get_channel(from).await?;
        }

        let mut missing = Vec::new();
        for block_id in block_ids {
            let _ = self.get_block(block_id).await?;
            let connected = self.connections.get_connection(block_id, to).await?;
            if connected.is_none() && !missing.contains(block_id) {
                missing.push(block_id.clone());
            }
        }

        let mut connect = Vec::new();
        if !missing.is_empty() {
            let start = self.connections.next_position(to).await?;
            connect = missing
                .iter()
                .enumerate()
                .map(|(i, block_id)| (block_id.clone(), to.clone(), start + i as i32))
                .collect();
        }

        let mut disconnect = Vec::new();
        if let Some(from) = remove_from {
            for block_id in Self::distinct(block_ids) {
                if self
                    .connections
                    .get_connection(&block_id, from)
                    .await?
                    .is_some()
                {
                    disconnect.push((block_id, from.clone()));
                }
            }
        }

        // Stored as one change, so a move can never leave a block in both
        // channels or in neither.
        self.connections
            .apply_connections(&connect, &disconnect)
            .await?;

        info!(added = missing.len(), "Blocks added to channel");
        Ok(missing.len())
    }

    /// Get every block that is in no channel, newest first.
    pub async fn get_unconnected_blocks(&self) -> DomainResult<Vec<Block>> {
        Ok(self.connections.get_unconnected_blocks().await?)
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Timeline
    // ─────────────────────────────────────────────────────────────────────────

    /// The dates the timeline works from, after checking that the question
    /// makes sense.
    async fn stamps_for(
        &self,
        clock: TimeClock,
        channel_id: Option<&ChannelId>,
    ) -> DomainResult<Vec<crate::models::BlockStamp>> {
        match channel_id {
            Some(id) => {
                let _ = self.get_channel(id).await?;
            }
            None if clock == TimeClock::Connected => {
                return Err(DomainError::InvalidInput(
                    "the timeline of when blocks were connected needs a channel".to_string(),
                ));
            }
            None => {}
        }
        Ok(self.connections.get_block_stamps(channel_id).await?)
    }

    /// Count blocks by period on a clock, earliest first: months for when
    /// they were added or connected, years for when they were made.
    ///
    /// With a channel, only its blocks are counted. Months are months where
    /// this machine is, not in UTC.
    pub async fn timeline(
        &self,
        clock: TimeClock,
        channel_id: Option<&ChannelId>,
    ) -> DomainResult<Vec<TimeBucket>> {
        let stamps = self.stamps_for(clock, channel_id).await?;
        Ok(count_periods(&stamps, clock, &chrono::Local))
    }

    /// The blocks of one period on a clock, in date order, a page at a time.
    pub async fn timeline_blocks(
        &self,
        clock: TimeClock,
        channel_id: Option<&ChannelId>,
        year: i32,
        month: Option<u32>,
        limit: usize,
        offset: usize,
    ) -> DomainResult<Page<Block>> {
        let stamps = self.stamps_for(clock, channel_id).await?;
        let ids = blocks_in_period(&stamps, clock, year, month, &chrono::Local);

        let mut items = Vec::new();
        for id in ids.iter().skip(offset).take(limit) {
            // A block deleted since the dates were read is passed over.
            if let Some(block) = self.blocks.get(id).await? {
                items.push(block);
            }
        }
        Ok(Page::new(items, ids.len(), offset, limit))
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Search
    // ─────────────────────────────────────────────────────────────────────────

    /// Find channels and blocks by what is written about them.
    ///
    /// `query` is as typed: words that must all be found, any of them kept
    /// to one line of the caption by naming it (`by:sargent`); see
    /// [`SearchQuery`]. Blocks come best first, a page at a time; channels
    /// come whole, in the order they are listed. Nothing asked finds
    /// nothing.
    pub async fn search(
        &self,
        query: &str,
        limit: usize,
        offset: usize,
    ) -> DomainResult<SearchResults> {
        let query = SearchQuery::parse(query);
        if query.is_empty() {
            return Ok(SearchResults {
                channels: Vec::new(),
                blocks: Page::new(Vec::new(), 0, offset, limit),
            });
        }

        let blocks = self.blocks.search(&query, limit, offset).await?;

        // Channels are few and have two short lines each: read them all.
        const STEP: usize = 200;
        let mut channels = Vec::new();
        let mut at = 0;
        loop {
            let page = self.channels.list(STEP, at).await?;
            let more = page.has_next();
            at += page.items.len();
            channels.extend(page.items.into_iter().filter(|c| query.matches_channel(c)));
            if !more {
                break;
            }
        }

        Ok(SearchResults { channels, blocks })
    }

    /// Disconnect a block from a channel.
    pub async fn disconnect_block(
        &self,
        block_id: &BlockId,
        channel_id: &ChannelId,
    ) -> DomainResult<()> {
        // Verify connection exists
        let _ = self
            .connections
            .get_connection(block_id, channel_id)
            .await?
            .ok_or_else(|| DomainError::ConnectionNotFound(block_id.clone(), channel_id.clone()))?;

        self.connections.disconnect(block_id, channel_id).await?;
        Ok(())
    }

    /// Get all blocks in a channel, ordered by position.
    pub async fn get_blocks_in_channel(&self, channel_id: &ChannelId) -> DomainResult<Vec<Block>> {
        let blocks_with_pos = self.connections.get_blocks_in_channel(channel_id).await?;
        Ok(blocks_with_pos
            .into_iter()
            .map(|(block, _pos)| block)
            .collect())
    }

    /// Get all blocks in a channel with their positions.
    pub async fn get_blocks_in_channel_with_positions(
        &self,
        channel_id: &ChannelId,
    ) -> DomainResult<Vec<(Block, i32)>> {
        Ok(self.connections.get_blocks_in_channel(channel_id).await?)
    }

    /// Get all channels that contain a block.
    pub async fn get_channels_for_block(&self, block_id: &BlockId) -> DomainResult<Vec<Channel>> {
        Ok(self.connections.get_channels_for_block(block_id).await?)
    }

    /// Reorder a block within a channel.
    pub async fn reorder_block(
        &self,
        channel_id: &ChannelId,
        block_id: &BlockId,
        new_position: i32,
    ) -> DomainResult<()> {
        // Verify connection exists
        let _ = self
            .connections
            .get_connection(block_id, channel_id)
            .await?
            .ok_or_else(|| DomainError::ConnectionNotFound(block_id.clone(), channel_id.clone()))?;

        self.connections
            .reorder(channel_id, block_id, new_position)
            .await?;
        Ok(())
    }

    /// Get a specific connection.
    pub async fn get_connection(
        &self,
        block_id: &BlockId,
        channel_id: &ChannelId,
    ) -> DomainResult<Connection> {
        self.connections
            .get_connection(block_id, channel_id)
            .await?
            .ok_or_else(|| DomainError::ConnectionNotFound(block_id.clone(), channel_id.clone()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::FieldUpdate;
    use crate::ports::{
        InMemoryBlockRepository, InMemoryChannelRepository, InMemoryConnectionRepository,
        TestFixture,
    };

    /// Helper to create a test service with properly synchronized in-memory repositories.
    fn test_service() -> GardenService<
        InMemoryChannelRepository,
        InMemoryBlockRepository,
        InMemoryConnectionRepository,
    > {
        TestFixture::new().service()
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Channel Tests
    // ─────────────────────────────────────────────────────────────────────────

    #[tokio::test]
    async fn create_channel_success() {
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Test Channel".to_string(),
                description: None,
            })
            .await
            .unwrap();

        assert_eq!(channel.title, "Test Channel");
        assert!(channel.description.is_none());
    }

    #[tokio::test]
    async fn create_channel_with_description() {
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Test".to_string(),
                description: Some("A description".to_string()),
            })
            .await
            .unwrap();

        assert_eq!(channel.description, Some("A description".to_string()));
    }

    #[tokio::test]
    async fn create_channel_empty_title_fails() {
        let service = test_service();
        let result = service
            .create_channel(NewChannel {
                title: "   ".to_string(),
                description: None,
            })
            .await;

        assert!(matches!(result, Err(DomainError::InvalidInput(_))));
    }

    #[tokio::test]
    async fn get_channel_not_found() {
        let service = test_service();
        let result = service.get_channel(&ChannelId::new()).await;

        assert!(matches!(result, Err(DomainError::ChannelNotFound(_))));
    }

    #[tokio::test]
    async fn list_channels_pagination() {
        let service = test_service();

        // Create 5 channels
        for i in 0..5 {
            service
                .create_channel(NewChannel {
                    title: format!("Channel {}", i),
                    description: None,
                })
                .await
                .unwrap();
        }

        // First page
        let page1 = service.list_channels(2, 0).await.unwrap();
        assert_eq!(page1.items.len(), 2);
        assert_eq!(page1.total, 5);
        assert!(page1.has_next());

        // Second page
        let page2 = service.list_channels(2, 2).await.unwrap();
        assert_eq!(page2.items.len(), 2);
        assert!(page2.has_next());

        // Last page
        let page3 = service.list_channels(2, 4).await.unwrap();
        assert_eq!(page3.items.len(), 1);
        assert!(!page3.has_next());
    }

    #[tokio::test]
    async fn update_channel_title() {
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Original".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let updated = service
            .update_channel(
                &channel.id,
                ChannelUpdate {
                    title: Some("Updated".to_string()),
                    description: FieldUpdate::Keep,
                },
            )
            .await
            .unwrap();

        assert_eq!(updated.title, "Updated");
    }

    #[tokio::test]
    async fn update_channel_set_description() {
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Test".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let updated = service
            .update_channel(
                &channel.id,
                ChannelUpdate {
                    title: None,
                    description: FieldUpdate::Set("New description".to_string()),
                },
            )
            .await
            .unwrap();

        assert_eq!(updated.description, Some("New description".to_string()));
    }

    #[tokio::test]
    async fn update_channel_clear_description() {
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Test".to_string(),
                description: Some("Has description".to_string()),
            })
            .await
            .unwrap();

        let updated = service
            .update_channel(
                &channel.id,
                ChannelUpdate {
                    title: None,
                    description: FieldUpdate::Clear,
                },
            )
            .await
            .unwrap();

        assert!(updated.description.is_none());
    }

    #[tokio::test]
    async fn delete_channel_success() {
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Test".to_string(),
                description: None,
            })
            .await
            .unwrap();

        service.delete_channel(&channel.id).await.unwrap();

        let result = service.get_channel(&channel.id).await;
        assert!(matches!(result, Err(DomainError::ChannelNotFound(_))));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Block Tests
    // ─────────────────────────────────────────────────────────────────────────

    #[tokio::test]
    async fn create_text_block_success() {
        let service = test_service();
        let block = service
            .create_block(NewBlock::text("Hello, world!"))
            .await
            .unwrap();

        match &block.content {
            BlockContent::Text { body } => assert_eq!(body, "Hello, world!"),
            _ => panic!("Expected text block"),
        }
    }

    #[tokio::test]
    async fn create_link_block_success() {
        let service = test_service();
        let block = service
            .create_block(NewBlock::link("https://example.com"))
            .await
            .unwrap();

        match &block.content {
            BlockContent::Link { url, .. } => assert_eq!(url, "https://example.com"),
            _ => panic!("Expected link block"),
        }
    }

    #[tokio::test]
    async fn create_block_empty_text_fails() {
        let service = test_service();
        let result = service.create_block(NewBlock::text("   ")).await;

        assert!(matches!(result, Err(DomainError::InvalidInput(_))));
    }

    #[tokio::test]
    async fn create_block_invalid_url_fails() {
        let service = test_service();
        let result = service.create_block(NewBlock::link("not-a-url")).await;

        assert!(matches!(result, Err(DomainError::InvalidInput(_))));
    }

    #[tokio::test]
    async fn create_blocks_batch() {
        let service = test_service();
        let blocks = service
            .create_blocks(vec![
                NewBlock::text("One"),
                NewBlock::text("Two"),
                NewBlock::text("Three"),
            ])
            .await
            .unwrap();

        assert_eq!(blocks.len(), 3);
    }

    #[tokio::test]
    async fn get_block_not_found() {
        let service = test_service();
        let result = service.get_block(&BlockId::new()).await;

        assert!(matches!(result, Err(DomainError::BlockNotFound(_))));
    }

    #[tokio::test]
    async fn update_block_content() {
        let service = test_service();
        let block = service
            .create_block(NewBlock::text("Original"))
            .await
            .unwrap();

        let updated = service
            .update_block(
                &block.id,
                BlockUpdate {
                    content: Some(BlockContent::text("Updated")),
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        match &updated.content {
            BlockContent::Text { body } => assert_eq!(body, "Updated"),
            _ => panic!("Expected text block"),
        }
    }

    #[tokio::test]
    async fn update_block_metadata() {
        let service = test_service();
        let block = service.create_block(NewBlock::text("Test")).await.unwrap();

        // Set metadata
        let updated = service
            .update_block(
                &block.id,
                BlockUpdate {
                    source_url: Some(FieldUpdate::Set("https://example.com".to_string())),
                    creator: Some(FieldUpdate::Set("John Doe".to_string())),
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        assert_eq!(updated.source_url, Some("https://example.com".to_string()));
        assert_eq!(updated.creator, Some("John Doe".to_string()));

        // Clear one field, keep another (or omit to keep)
        let updated2 = service
            .update_block(
                &block.id,
                BlockUpdate {
                    source_url: Some(FieldUpdate::Clear),
                    // creator is omitted (None), which means keep
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        assert_eq!(updated2.source_url, None);
        assert_eq!(updated2.creator, Some("John Doe".to_string()));
    }

    #[tokio::test]
    async fn search_finds_channels_and_blocks_and_nothing_for_nothing() {
        let service = test_service();
        service
            .create_channel(NewChannel {
                title: "Hands".to_string(),
                description: Some("studies in oil".to_string()),
            })
            .await
            .unwrap();
        service
            .create_channel(NewChannel {
                title: "Paintings".to_string(),
                description: None,
            })
            .await
            .unwrap();
        let mut plate = NewBlock::text("The hands of the clock");
        plate.creator = Some("John Singer Sargent".to_string());
        service.create_block(plate).await.unwrap();
        service
            .create_block(NewBlock::text("Apples"))
            .await
            .unwrap();

        let found = service.search("hands", 10, 0).await.unwrap();
        assert_eq!(found.channels.len(), 1);
        assert_eq!(found.channels[0].title, "Hands");
        assert_eq!(found.blocks.total, 1);

        // A query that names a field is about blocks alone.
        let by = service.search("by:sargent", 10, 0).await.unwrap();
        assert!(by.channels.is_empty());
        assert_eq!(by.blocks.total, 1);

        for nothing in ["", "   ", "by:", "--"] {
            let found = service.search(nothing, 10, 0).await.unwrap();
            assert!(found.channels.is_empty() && found.blocks.items.is_empty());
        }
    }

    #[tokio::test]
    async fn timeline_counts_and_lists_blocks_on_each_clock() {
        use chrono::Datelike;
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Hands".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let mut dated = NewBlock::text("A plate");
        dated.original_date = Some("c. 1890".to_string());
        let dated = service.create_block(dated).await.unwrap();
        let plain = service
            .create_block(NewBlock::text("A note"))
            .await
            .unwrap();
        service
            .connect_block(&dated.id, &channel.id, None)
            .await
            .unwrap();

        let now = chrono::Local::now();
        let this_month = (now.year(), Some(now.month()));

        // Added: both blocks, this month.
        let added = service.timeline(TimeClock::Added, None).await.unwrap();
        assert_eq!(added.len(), 1);
        assert_eq!((added[0].year, added[0].month), this_month);
        assert_eq!(added[0].count, 2);

        // Made: only the block with a year.
        let made = service.timeline(TimeClock::Made, None).await.unwrap();
        assert_eq!(
            made,
            vec![TimeBucket {
                year: 1890,
                month: None,
                count: 1
            }]
        );
        let page = service
            .timeline_blocks(TimeClock::Made, None, 1890, None, 10, 0)
            .await
            .unwrap();
        assert_eq!(page.total, 1);
        assert_eq!(page.items[0].id, dated.id);

        // Connected: only what is in the channel, and a channel is required.
        let connected = service
            .timeline(TimeClock::Connected, Some(&channel.id))
            .await
            .unwrap();
        assert_eq!(connected.len(), 1);
        assert_eq!(connected[0].count, 1);
        assert!(service.timeline(TimeClock::Connected, None).await.is_err());

        // Pages: one at a time, with the whole count.
        let first = service
            .timeline_blocks(TimeClock::Added, None, this_month.0, this_month.1, 1, 0)
            .await
            .unwrap();
        assert_eq!((first.items.len(), first.total), (1, 2));
        let second = service
            .timeline_blocks(TimeClock::Added, None, this_month.0, this_month.1, 1, 1)
            .await
            .unwrap();
        assert_eq!(second.items.len(), 1);
        assert_ne!(first.items[0].id, second.items[0].id);
        assert!(plain.id == first.items[0].id || plain.id == second.items[0].id);
    }

    #[tokio::test]
    async fn batches_take_a_block_named_twice_once() {
        let service = test_service();
        let block = service.create_block(NewBlock::text("Once")).await.unwrap();
        let twice = [block.id.clone(), block.id.clone()];

        let updated = service
            .update_blocks(
                &twice,
                BlockUpdate {
                    creator: Some(FieldUpdate::Set("Anon.".to_string())),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(updated.len(), 1);

        let deleted = service.delete_blocks(&twice).await.unwrap();
        assert_eq!(deleted.len(), 1);
        assert!(service.get_block(&block.id).await.is_err());
    }

    #[tokio::test]
    async fn block_title_is_kept_set_and_cleared() {
        let service = test_service();
        let mut new_block = NewBlock::text("A plate");
        new_block.title = Some("Acanthus border".to_string());

        let block = service.create_block(new_block).await.unwrap();
        let fetched = service.get_block(&block.id).await.unwrap();
        assert_eq!(fetched.title, Some("Acanthus border".to_string()));

        let renamed = service
            .update_block(
                &block.id,
                BlockUpdate {
                    title: Some(FieldUpdate::Set("Acanthus".to_string())),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(renamed.title, Some("Acanthus".to_string()));

        // Omitting the title keeps it; clearing it removes it.
        let kept = service
            .update_block(
                &block.id,
                BlockUpdate {
                    creator: Some(FieldUpdate::Set("Anon.".to_string())),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(kept.title, Some("Acanthus".to_string()));

        let cleared = service
            .update_block(
                &block.id,
                BlockUpdate {
                    title: Some(FieldUpdate::Clear),
                    ..Default::default()
                },
            )
            .await
            .unwrap();
        assert_eq!(cleared.title, None);
    }

    #[tokio::test]
    async fn create_block_keeps_source_page_and_place() {
        let service = test_service();
        let mut new_block = NewBlock::text("A plate");
        new_block.source_page = Some("pl. IV".to_string());
        new_block.source_place = Some("Art library, NK 1520".to_string());

        let block = service.create_block(new_block).await.unwrap();
        let fetched = service.get_block(&block.id).await.unwrap();

        assert_eq!(fetched.source_page, Some("pl. IV".to_string()));
        assert_eq!(
            fetched.source_place,
            Some("Art library, NK 1520".to_string())
        );
    }

    #[tokio::test]
    async fn update_blocks_gives_a_batch_one_source() {
        let service = test_service();
        let first = service.create_block(NewBlock::text("p. 1")).await.unwrap();
        let second = service.create_block(NewBlock::text("p. 2")).await.unwrap();
        let untouched = service.create_block(NewBlock::text("other")).await.unwrap();

        // The second block already has a page; the batch must not touch it.
        service
            .update_block(
                &second.id,
                BlockUpdate {
                    source_page: Some(FieldUpdate::Set("2".to_string())),
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        let updated = service
            .update_blocks(
                &[first.id.clone(), second.id.clone()],
                BlockUpdate {
                    source_title: Some(FieldUpdate::Set("Ornament".to_string())),
                    source_place: Some(FieldUpdate::Set("Art library".to_string())),
                    ..Default::default()
                },
            )
            .await
            .unwrap();

        assert_eq!(updated.len(), 2);
        for block in &updated {
            assert_eq!(block.source_title, Some("Ornament".to_string()));
            assert_eq!(block.source_place, Some("Art library".to_string()));
        }
        assert_eq!(updated[0].source_page, None);
        assert_eq!(updated[1].source_page, Some("2".to_string()));

        let untouched = service.get_block(&untouched.id).await.unwrap();
        assert_eq!(untouched.source_title, None);
    }

    #[tokio::test]
    async fn update_blocks_changes_nothing_if_a_block_is_missing() {
        let service = test_service();
        let block = service.create_block(NewBlock::text("p. 1")).await.unwrap();

        let result = service
            .update_blocks(
                &[block.id.clone(), BlockId::new()],
                BlockUpdate {
                    source_title: Some(FieldUpdate::Set("Ornament".to_string())),
                    ..Default::default()
                },
            )
            .await;

        assert!(matches!(result, Err(DomainError::BlockNotFound(_))));
        let block = service.get_block(&block.id).await.unwrap();
        assert_eq!(block.source_title, None);
    }

    #[tokio::test]
    async fn update_blocks_refuses_content() {
        let service = test_service();
        let block = service.create_block(NewBlock::text("p. 1")).await.unwrap();

        let result = service
            .update_blocks(
                &[block.id],
                BlockUpdate {
                    content: Some(BlockContent::text("same for all")),
                    ..Default::default()
                },
            )
            .await;

        assert!(matches!(result, Err(DomainError::InvalidInput(_))));
    }

    fn new_channel(title: &str) -> NewChannel {
        NewChannel {
            title: title.to_string(),
            description: None,
        }
    }

    #[tokio::test]
    async fn add_blocks_to_channel_skips_blocks_already_there() {
        let service = test_service();
        let inbox = service.create_channel(new_channel("Inbox")).await.unwrap();
        let birds = service.create_channel(new_channel("Birds")).await.unwrap();
        let a = service.create_block(NewBlock::text("a")).await.unwrap();
        let b = service.create_block(NewBlock::text("b")).await.unwrap();
        for block in [&a, &b] {
            service
                .connect_block(&block.id, &inbox.id, None)
                .await
                .unwrap();
        }
        service.connect_block(&a.id, &birds.id, None).await.unwrap();

        let added = service
            .add_blocks_to_channel(&[a.id.clone(), b.id.clone()], &birds.id, None)
            .await
            .unwrap();

        assert_eq!(added, 1);
        assert_eq!(
            service
                .get_blocks_in_channel(&birds.id)
                .await
                .unwrap()
                .len(),
            2
        );
        // Without `remove_from`, the blocks stay where they were too.
        assert_eq!(
            service
                .get_blocks_in_channel(&inbox.id)
                .await
                .unwrap()
                .len(),
            2
        );
    }

    #[tokio::test]
    async fn add_blocks_to_channel_can_move_them() {
        let service = test_service();
        let inbox = service.create_channel(new_channel("Inbox")).await.unwrap();
        let birds = service.create_channel(new_channel("Birds")).await.unwrap();
        let a = service.create_block(NewBlock::text("a")).await.unwrap();
        let b = service.create_block(NewBlock::text("b")).await.unwrap();
        for block in [&a, &b] {
            service
                .connect_block(&block.id, &inbox.id, None)
                .await
                .unwrap();
        }

        service
            .add_blocks_to_channel(std::slice::from_ref(&a.id), &birds.id, Some(&inbox.id))
            .await
            .unwrap();

        let in_birds = service.get_blocks_in_channel(&birds.id).await.unwrap();
        let in_inbox = service.get_blocks_in_channel(&inbox.id).await.unwrap();
        assert_eq!(in_birds.iter().map(|x| &x.id).collect::<Vec<_>>(), [&a.id]);
        assert_eq!(in_inbox.iter().map(|x| &x.id).collect::<Vec<_>>(), [&b.id]);
    }

    #[tokio::test]
    async fn add_blocks_to_channel_refuses_a_move_to_the_same_channel() {
        let service = test_service();
        let inbox = service.create_channel(new_channel("Inbox")).await.unwrap();
        let a = service.create_block(NewBlock::text("a")).await.unwrap();
        service.connect_block(&a.id, &inbox.id, None).await.unwrap();

        let result = service
            .add_blocks_to_channel(std::slice::from_ref(&a.id), &inbox.id, Some(&inbox.id))
            .await;

        assert!(matches!(result, Err(DomainError::InvalidInput(_))));
        assert_eq!(
            service
                .get_blocks_in_channel(&inbox.id)
                .await
                .unwrap()
                .len(),
            1
        );
    }

    #[tokio::test]
    async fn unconnected_blocks_are_those_in_no_channel() {
        let service = test_service();
        let inbox = service.create_channel(new_channel("Inbox")).await.unwrap();
        let kept = service.create_block(NewBlock::text("kept")).await.unwrap();
        let loose = service.create_block(NewBlock::text("loose")).await.unwrap();
        service
            .connect_block(&kept.id, &inbox.id, None)
            .await
            .unwrap();

        let unconnected = service.get_unconnected_blocks().await.unwrap();
        assert_eq!(
            unconnected.iter().map(|x| &x.id).collect::<Vec<_>>(),
            [&loose.id]
        );

        // Taking a block out of its last channel makes it unconnected.
        service.disconnect_block(&kept.id, &inbox.id).await.unwrap();
        assert_eq!(service.get_unconnected_blocks().await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn delete_blocks_deletes_nothing_if_one_is_missing() {
        let service = test_service();
        let a = service.create_block(NewBlock::text("a")).await.unwrap();

        let result = service.delete_blocks(&[a.id.clone(), BlockId::new()]).await;

        assert!(matches!(result, Err(DomainError::BlockNotFound(_))));
        assert!(service.get_block(&a.id).await.is_ok());

        let deleted = service
            .delete_blocks(std::slice::from_ref(&a.id))
            .await
            .unwrap();
        assert_eq!(deleted.len(), 1);
        assert!(service.get_block(&a.id).await.is_err());
    }

    #[tokio::test]
    async fn delete_block_success() {
        let service = test_service();
        let block = service.create_block(NewBlock::text("Test")).await.unwrap();

        service.delete_block(&block.id).await.unwrap();

        let result = service.get_block(&block.id).await;
        assert!(matches!(result, Err(DomainError::BlockNotFound(_))));
    }

    // ─────────────────────────────────────────────────────────────────────────
    // Connection Tests
    // ─────────────────────────────────────────────────────────────────────────

    /// Helper to create a service with a pre-existing channel and block.
    async fn service_with_channel_and_block() -> (
        GardenService<
            InMemoryChannelRepository,
            InMemoryBlockRepository,
            InMemoryConnectionRepository,
        >,
        Channel,
        Block,
    ) {
        let fixture = TestFixture::new();
        let service = fixture.service();

        // Create channel and block through the service
        let channel = service
            .create_channel(NewChannel {
                title: "Test Channel".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let block = service
            .create_block(NewBlock::text("Test Block"))
            .await
            .unwrap();

        (service, channel, block)
    }

    #[tokio::test]
    async fn connect_block_success() {
        let (service, channel, block) = service_with_channel_and_block().await;

        let connection = service
            .connect_block(&block.id, &channel.id, None)
            .await
            .unwrap();

        assert_eq!(connection.block_id, block.id);
        assert_eq!(connection.channel_id, channel.id);
        assert_eq!(connection.position, 0);
    }

    #[tokio::test]
    async fn connect_block_with_position() {
        let (service, channel, block) = service_with_channel_and_block().await;

        let connection = service
            .connect_block(&block.id, &channel.id, Some(5))
            .await
            .unwrap();

        assert_eq!(connection.position, 5);
    }

    #[tokio::test]
    async fn connect_block_nonexistent_block_fails() {
        let service = test_service();
        let channel = service
            .create_channel(NewChannel {
                title: "Test".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let result = service
            .connect_block(&BlockId::new(), &channel.id, None)
            .await;

        assert!(matches!(result, Err(DomainError::BlockNotFound(_))));
    }

    #[tokio::test]
    async fn connect_block_nonexistent_channel_fails() {
        let service = test_service();
        let block = service.create_block(NewBlock::text("Test")).await.unwrap();

        let result = service
            .connect_block(&block.id, &ChannelId::new(), None)
            .await;

        assert!(matches!(result, Err(DomainError::ChannelNotFound(_))));
    }

    #[tokio::test]
    async fn connect_block_already_connected_fails() {
        let (service, channel, block) = service_with_channel_and_block().await;

        // First connection succeeds
        service
            .connect_block(&block.id, &channel.id, None)
            .await
            .unwrap();

        // Second connection fails
        let result = service.connect_block(&block.id, &channel.id, None).await;
        assert!(matches!(result, Err(DomainError::InvalidInput(_))));
    }

    #[tokio::test]
    async fn disconnect_block_success() {
        let (service, channel, block) = service_with_channel_and_block().await;

        service
            .connect_block(&block.id, &channel.id, None)
            .await
            .unwrap();
        service
            .disconnect_block(&block.id, &channel.id)
            .await
            .unwrap();

        let result = service.get_connection(&block.id, &channel.id).await;
        assert!(matches!(result, Err(DomainError::ConnectionNotFound(_, _))));
    }

    #[tokio::test]
    async fn disconnect_nonexistent_connection_fails() {
        let service = test_service();
        let result = service
            .disconnect_block(&BlockId::new(), &ChannelId::new())
            .await;

        assert!(matches!(result, Err(DomainError::ConnectionNotFound(_, _))));
    }

    #[tokio::test]
    async fn get_blocks_in_channel() {
        let service = test_service();

        // Create channel and blocks through the service
        let channel = service
            .create_channel(NewChannel {
                title: "Test Channel".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let block1 = service
            .create_block(NewBlock::text("Block 1"))
            .await
            .unwrap();

        let block2 = service
            .create_block(NewBlock::text("Block 2"))
            .await
            .unwrap();

        // Connect both blocks
        service
            .connect_block(&block1.id, &channel.id, Some(0))
            .await
            .unwrap();
        service
            .connect_block(&block2.id, &channel.id, Some(1))
            .await
            .unwrap();

        let blocks = service.get_blocks_in_channel(&channel.id).await.unwrap();
        assert_eq!(blocks.len(), 2);
    }

    #[tokio::test]
    async fn get_channels_for_block() {
        let service = test_service();

        // Create channels and block through the service
        let channel1 = service
            .create_channel(NewChannel {
                title: "Channel 1".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let channel2 = service
            .create_channel(NewChannel {
                title: "Channel 2".to_string(),
                description: None,
            })
            .await
            .unwrap();

        let block = service
            .create_block(NewBlock::text("Test Block"))
            .await
            .unwrap();

        // Connect block to both channels
        service
            .connect_block(&block.id, &channel1.id, None)
            .await
            .unwrap();
        service
            .connect_block(&block.id, &channel2.id, None)
            .await
            .unwrap();

        let channels = service.get_channels_for_block(&block.id).await.unwrap();
        assert_eq!(channels.len(), 2);
    }

    #[tokio::test]
    async fn reorder_block_success() {
        let (service, channel, block) = service_with_channel_and_block().await;

        service
            .connect_block(&block.id, &channel.id, Some(0))
            .await
            .unwrap();
        service
            .reorder_block(&channel.id, &block.id, 10)
            .await
            .unwrap();

        let connection = service
            .get_connection(&block.id, &channel.id)
            .await
            .unwrap();
        assert_eq!(connection.position, 10);
    }

    #[tokio::test]
    async fn reorder_nonexistent_connection_fails() {
        let service = test_service();
        let result = service
            .reorder_block(&ChannelId::new(), &BlockId::new(), 5)
            .await;

        assert!(matches!(result, Err(DomainError::ConnectionNotFound(_, _))));
    }
}
