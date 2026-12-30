//! Integration tests for SQLite repositories.
//!
//! These tests use an in-memory SQLite database to verify that all
//! repository implementations work correctly together.

use garden_core::models::{Block, BlockContent, BlockId, Channel, ChannelId, SearchQuery};
use garden_core::ports::{BlockRepository, ChannelRepository, ConnectionRepository};
use garden_db::sqlite::SqliteDatabase;

/// Helper to set up a clean test database.
async fn setup_db() -> SqliteDatabase {
    let db = SqliteDatabase::in_memory()
        .await
        .expect("Failed to create in-memory database");
    db.migrate().await.expect("Failed to run migrations");
    db
}

// =============================================================================
// Channel Repository Tests
// =============================================================================

#[tokio::test]
async fn channel_create_and_get() {
    let db = setup_db().await;
    let repo = db.channel_repository();

    let channel = Channel::with_description("Test Channel", "A test");

    repo.create(&channel)
        .await
        .expect("Failed to create channel");

    let retrieved = repo
        .get(&channel.id)
        .await
        .expect("Failed to get channel")
        .expect("Channel not found");

    assert_eq!(retrieved.id, channel.id);
    assert_eq!(retrieved.title, "Test Channel");
    assert_eq!(retrieved.description, Some("A test".to_string()));
}

#[tokio::test]
async fn channel_update() {
    let db = setup_db().await;
    let repo = db.channel_repository();

    let mut channel = Channel::new("Original");
    repo.create(&channel).await.expect("Failed to create");

    channel.title = "Updated".to_string();
    channel.description = Some("Now with description".to_string());
    repo.update(&channel).await.expect("Failed to update");

    let retrieved = repo
        .get(&channel.id)
        .await
        .expect("Failed to get")
        .expect("Not found");

    assert_eq!(retrieved.title, "Updated");
    assert_eq!(
        retrieved.description,
        Some("Now with description".to_string())
    );
}

#[tokio::test]
async fn channel_delete() {
    let db = setup_db().await;
    let repo = db.channel_repository();

    let channel = Channel::new("To Delete");
    repo.create(&channel).await.expect("Failed to create");

    repo.delete(&channel.id).await.expect("Failed to delete");

    let result = repo.get(&channel.id).await.expect("Failed to get");
    assert!(result.is_none());
}

#[tokio::test]
async fn channel_list_pagination() {
    let db = setup_db().await;
    let repo = db.channel_repository();

    // Create 5 channels
    for i in 0..5 {
        let channel = Channel::new(format!("Channel {}", i));
        repo.create(&channel).await.expect("Failed to create");
    }

    // Get first page
    let page1 = repo.list(2, 0).await.expect("Failed to list");
    assert_eq!(page1.items.len(), 2);
    assert_eq!(page1.total, 5);
    assert_eq!(page1.offset, 0);
    assert_eq!(page1.limit, 2);

    // Get second page
    let page2 = repo.list(2, 2).await.expect("Failed to list");
    assert_eq!(page2.items.len(), 2);
    assert_eq!(page2.offset, 2);

    // Get last page
    let page3 = repo.list(2, 4).await.expect("Failed to list");
    assert_eq!(page3.items.len(), 1);
}

#[tokio::test]
async fn channel_count() {
    let db = setup_db().await;
    let repo = db.channel_repository();

    assert_eq!(repo.count().await.expect("Failed to count"), 0);

    for _ in 0..3 {
        let channel = Channel::new("Test");
        repo.create(&channel).await.expect("Failed to create");
    }

    assert_eq!(repo.count().await.expect("Failed to count"), 3);
}

// =============================================================================
// Block Repository Tests
// =============================================================================

#[tokio::test]
async fn block_create_text() {
    let db = setup_db().await;
    let repo = db.block_repository();

    let block = Block::new(BlockContent::Text {
        body: "Hello, world!".to_string(),
    });

    repo.create(&block).await.expect("Failed to create");

    let retrieved = repo
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Not found");

    assert_eq!(retrieved.id, block.id);
    match retrieved.content {
        BlockContent::Text { body } => assert_eq!(body, "Hello, world!"),
        _ => panic!("Wrong content type"),
    }
}

#[tokio::test]
async fn block_create_link() {
    let db = setup_db().await;
    let repo = db.block_repository();

    let block = Block::new(BlockContent::Link {
        url: "https://example.com".to_string(),
        title: Some("Example".to_string()),
        description: Some("An example site".to_string()),
        alt_text: Some("Example site screenshot".to_string()),
    });

    repo.create(&block).await.expect("Failed to create");

    let retrieved = repo
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Not found");

    match retrieved.content {
        BlockContent::Link {
            url,
            title,
            description,
            alt_text,
        } => {
            assert_eq!(url, "https://example.com");
            assert_eq!(title, Some("Example".to_string()));
            assert_eq!(description, Some("An example site".to_string()));
            assert_eq!(alt_text, Some("Example site screenshot".to_string()));
        }
        _ => panic!("Wrong content type"),
    }
}

#[tokio::test]
async fn block_update() {
    let db = setup_db().await;
    let repo = db.block_repository();

    let mut block = Block::new(BlockContent::Text {
        body: "Original".to_string(),
    });
    repo.create(&block).await.expect("Failed to create");

    block.content = BlockContent::Text {
        body: "Updated".to_string(),
    };
    repo.update(&block).await.expect("Failed to update");

    let retrieved = repo
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Not found");

    match retrieved.content {
        BlockContent::Text { body } => assert_eq!(body, "Updated"),
        _ => panic!("Wrong content type"),
    }
}

#[tokio::test]
async fn unconnected_blocks_lists_blocks_in_no_channel() {
    let db = setup_db().await;
    let blocks = db.block_repository();
    let channels = db.channel_repository();
    let connections = db.connection_repository();

    let channel = Channel::new("Ornament");
    channels.create(&channel).await.expect("Failed to create");
    let kept = Block::text("kept");
    let loose = Block::text("loose");
    blocks.create(&kept).await.expect("Failed to create");
    blocks.create(&loose).await.expect("Failed to create");
    connections
        .connect(&kept.id, &channel.id, 0)
        .await
        .expect("Failed to connect");

    let unconnected = connections
        .get_unconnected_blocks()
        .await
        .expect("Failed to list");
    assert_eq!(unconnected.len(), 1);
    assert_eq!(unconnected[0].id, loose.id);

    // Deleting a channel leaves its blocks unconnected, not lost.
    channels
        .delete(&channel.id)
        .await
        .expect("Failed to delete");
    let unconnected = connections
        .get_unconnected_blocks()
        .await
        .expect("Failed to list");
    assert_eq!(unconnected.len(), 2);
}

#[tokio::test]
async fn block_stamps_carry_dates_for_all_blocks_or_one_channel() {
    let db = setup_db().await;
    let blocks = db.block_repository();
    let channels = db.channel_repository();
    let connections = db.connection_repository();

    let mut dated = Block::text("A plate");
    dated.original_date = Some("c. 1890".to_string());
    blocks.create(&dated).await.expect("Failed to create");
    let loose = Block::text("A note");
    blocks.create(&loose).await.expect("Failed to create");

    let channel = Channel::new("Ornament");
    channels.create(&channel).await.expect("Failed to create");
    connections
        .connect(&dated.id, &channel.id, 0)
        .await
        .expect("Failed to connect");

    // Every block, with no connection date.
    let all = connections
        .get_block_stamps(None)
        .await
        .expect("Failed to read stamps");
    assert_eq!(all.len(), 2);
    assert!(all.iter().all(|s| s.connected_at.is_none()));
    let stamp = all.iter().find(|s| s.id == dated.id).expect("stamp");
    assert_eq!(stamp.original_date, Some("c. 1890".to_string()));
    assert_eq!(stamp.created_at.timestamp(), dated.created_at.timestamp());

    // One channel: only its blocks, each with when it was put there.
    let in_channel = connections
        .get_block_stamps(Some(&channel.id))
        .await
        .expect("Failed to read stamps");
    assert_eq!(in_channel.len(), 1);
    assert_eq!(in_channel[0].id, dated.id);
    assert!(in_channel[0].connected_at.is_some());
}

#[tokio::test]
async fn a_batch_delete_with_an_unknown_block_deletes_nothing() {
    let db = setup_db().await;
    let blocks = db.block_repository();

    let first = Block::text("First");
    let second = Block::text("Second");
    blocks.create(&first).await.expect("Failed to create");
    blocks.create(&second).await.expect("Failed to create");

    let unknown = Block::text("Never stored");
    let result = blocks
        .delete_batch(&[first.id.clone(), unknown.id.clone(), second.id.clone()])
        .await;
    assert!(result.is_err());
    assert!(blocks.get(&first.id).await.expect("get").is_some());
    assert!(blocks.get(&second.id).await.expect("get").is_some());

    blocks
        .delete_batch(&[first.id.clone(), second.id.clone()])
        .await
        .expect("Failed to delete");
    assert!(blocks.get(&first.id).await.expect("get").is_none());
    assert!(blocks.get(&second.id).await.expect("get").is_none());
}

#[tokio::test]
async fn a_batch_update_with_an_unknown_block_changes_nothing() {
    let db = setup_db().await;
    let blocks = db.block_repository();

    let mut first = Block::text("First");
    blocks.create(&first).await.expect("Failed to create");
    first.creator = Some("Anon.".to_string());

    let mut unknown = Block::text("Never stored");
    unknown.creator = Some("Anon.".to_string());

    let result = blocks.update_batch(&[first.clone(), unknown]).await;
    assert!(result.is_err());
    let stored = blocks.get(&first.id).await.expect("get").expect("block");
    assert_eq!(stored.creator, None);

    blocks
        .update_batch(&[first.clone()])
        .await
        .expect("Failed to update");
    let stored = blocks.get(&first.id).await.expect("get").expect("block");
    assert_eq!(stored.creator, Some("Anon.".to_string()));
}

#[tokio::test]
async fn a_move_that_fails_leaves_the_block_where_it_was() {
    let db = setup_db().await;
    let blocks = db.block_repository();
    let channels = db.channel_repository();
    let connections = db.connection_repository();

    let block = Block::text("A plate");
    blocks.create(&block).await.expect("Failed to create");
    let from = Channel::new("From");
    let to = Channel::new("To");
    channels.create(&from).await.expect("Failed to create");
    channels.create(&to).await.expect("Failed to create");
    connections
        .connect(&block.id, &from.id, 0)
        .await
        .expect("Failed to connect");

    // The second half cannot be done: the stray block is in no channel.
    let stray = Block::text("Stray");
    blocks.create(&stray).await.expect("Failed to create");
    let result = connections
        .apply_connections(
            &[(block.id.clone(), to.id.clone(), 0)],
            &[
                (block.id.clone(), from.id.clone()),
                (stray.id.clone(), from.id.clone()),
            ],
        )
        .await;
    assert!(result.is_err());
    let in_from = connections.get_connection(&block.id, &from.id).await;
    let in_to = connections.get_connection(&block.id, &to.id).await;
    assert!(in_from.expect("get").is_some(), "still in the old channel");
    assert!(in_to.expect("get").is_none(), "not in the new one");

    // The whole move, done as one change.
    connections
        .apply_connections(
            &[(block.id.clone(), to.id.clone(), 0)],
            &[(block.id.clone(), from.id.clone())],
        )
        .await
        .expect("Failed to move");
    let in_from = connections.get_connection(&block.id, &from.id).await;
    let in_to = connections.get_connection(&block.id, &to.id).await;
    assert!(in_from.expect("get").is_none());
    assert!(in_to.expect("get").is_some());
}

#[tokio::test]
async fn block_title_round_trip() {
    let db = setup_db().await;
    let blocks = db.block_repository();
    let channels = db.channel_repository();
    let connections = db.connection_repository();

    // A block made without a title has none.
    let plain = Block::text("Untitled");
    blocks.create(&plain).await.expect("Failed to create");
    let stored_plain = blocks
        .get(&plain.id)
        .await
        .expect("Failed to get")
        .expect("Block not found");
    assert_eq!(stored_plain.title, None);

    let mut block = Block::text("A plate");
    block.title = Some("Acanthus border".to_string());
    blocks.create(&block).await.expect("Failed to create");

    // Read back directly.
    let stored = blocks
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Block not found");
    assert_eq!(stored.title, Some("Acanthus border".to_string()));

    // Read back through a channel, which uses a separate query.
    let channel = Channel::new("Ornament");
    channels.create(&channel).await.expect("Failed to create");
    connections
        .connect(&block.id, &channel.id, 0)
        .await
        .expect("Failed to connect");
    let in_channel = connections
        .get_blocks_in_channel(&channel.id)
        .await
        .expect("Failed to list");
    assert_eq!(in_channel[0].0.title, Some("Acanthus border".to_string()));

    // Rename, then clear.
    let mut changed = stored;
    changed.title = Some("Acanthus".to_string());
    blocks.update(&changed).await.expect("Failed to update");
    let renamed = blocks
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Block not found");
    assert_eq!(renamed.title, Some("Acanthus".to_string()));

    let mut cleared = renamed;
    cleared.title = None;
    blocks.update(&cleared).await.expect("Failed to update");
    let stored_cleared = blocks
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Block not found");
    assert_eq!(stored_cleared.title, None);
}

#[tokio::test]
async fn block_source_page_and_place_round_trip() {
    let db = setup_db().await;
    let blocks = db.block_repository();
    let channels = db.channel_repository();
    let connections = db.connection_repository();

    let mut block = Block::text("A plate");
    block.source_page = Some("pl. IV".to_string());
    block.source_place = Some("Art library, NK 1520".to_string());
    blocks.create(&block).await.expect("Failed to create");

    // Read back directly.
    let stored = blocks
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Block not found");
    assert_eq!(stored.source_page, Some("pl. IV".to_string()));
    assert_eq!(
        stored.source_place,
        Some("Art library, NK 1520".to_string())
    );

    // Read back through a channel, which uses a separate query.
    let channel = Channel::new("Ornament");
    channels.create(&channel).await.expect("Failed to create");
    connections
        .connect(&block.id, &channel.id, 0)
        .await
        .expect("Failed to connect");
    let in_channel = connections
        .get_blocks_in_channel(&channel.id)
        .await
        .expect("Failed to list");
    assert_eq!(in_channel[0].0.source_page, Some("pl. IV".to_string()));
    assert_eq!(
        in_channel[0].0.source_place,
        Some("Art library, NK 1520".to_string())
    );

    // Update, then clear.
    let mut changed = stored;
    changed.source_page = Some("112".to_string());
    changed.source_place = None;
    blocks.update(&changed).await.expect("Failed to update");
    let stored = blocks
        .get(&block.id)
        .await
        .expect("Failed to get")
        .expect("Block not found");
    assert_eq!(stored.source_page, Some("112".to_string()));
    assert_eq!(stored.source_place, None);
}

#[tokio::test]
async fn block_delete() {
    let db = setup_db().await;
    let repo = db.block_repository();

    let block = Block::new(BlockContent::Text {
        body: "To delete".to_string(),
    });
    repo.create(&block).await.expect("Failed to create");

    repo.delete(&block.id).await.expect("Failed to delete");

    let result = repo.get(&block.id).await.expect("Failed to get");
    assert!(result.is_none());
}

#[tokio::test]
async fn block_create_batch() {
    let db = setup_db().await;
    let repo = db.block_repository();

    let blocks: Vec<Block> = (0..5)
        .map(|i| {
            Block::new(BlockContent::Text {
                body: format!("Block {}", i),
            })
        })
        .collect();

    repo.create_batch(&blocks)
        .await
        .expect("Failed to batch create");

    // Verify all were created
    for block in &blocks {
        let retrieved = repo
            .get(&block.id)
            .await
            .expect("Failed to get")
            .expect("Not found");
        assert_eq!(retrieved.id, block.id);
    }
}

// =============================================================================
// Connection Repository Tests
// =============================================================================

#[tokio::test]
async fn connection_connect_and_get() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    // Create a channel and block
    let channel = Channel::new("Test Channel");
    let block = Block::new(BlockContent::Text {
        body: "Test block".to_string(),
    });

    channels
        .create(&channel)
        .await
        .expect("Failed to create channel");
    blocks.create(&block).await.expect("Failed to create block");

    // Connect them
    conns
        .connect(&block.id, &channel.id, 0)
        .await
        .expect("Failed to connect");

    // Verify connection exists
    let connection = conns
        .get_connection(&block.id, &channel.id)
        .await
        .expect("Failed to get connection")
        .expect("Connection not found");

    assert_eq!(connection.block_id, block.id);
    assert_eq!(connection.channel_id, channel.id);
    assert_eq!(connection.position, 0);
}

#[tokio::test]
async fn connection_disconnect() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    let channel = Channel::new("Test");
    let block = Block::new(BlockContent::Text {
        body: "Test".to_string(),
    });

    channels
        .create(&channel)
        .await
        .expect("Failed to create channel");
    blocks.create(&block).await.expect("Failed to create block");
    conns
        .connect(&block.id, &channel.id, 0)
        .await
        .expect("Failed to connect");

    // Disconnect
    conns
        .disconnect(&block.id, &channel.id)
        .await
        .expect("Failed to disconnect");

    // Verify disconnected
    let result = conns
        .get_connection(&block.id, &channel.id)
        .await
        .expect("Failed to get");
    assert!(result.is_none());
}

#[tokio::test]
async fn connection_get_blocks_in_channel() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    let channel = Channel::new("Test");
    channels
        .create(&channel)
        .await
        .expect("Failed to create channel");

    // Create and connect 3 blocks with specific positions
    let block1 = Block::new(BlockContent::Text {
        body: "First".to_string(),
    });
    let block2 = Block::new(BlockContent::Text {
        body: "Second".to_string(),
    });
    let block3 = Block::new(BlockContent::Text {
        body: "Third".to_string(),
    });

    blocks.create(&block1).await.unwrap();
    blocks.create(&block2).await.unwrap();
    blocks.create(&block3).await.unwrap();

    // Connect in non-sequential order to test ordering
    conns.connect(&block2.id, &channel.id, 1).await.unwrap();
    conns.connect(&block1.id, &channel.id, 0).await.unwrap();
    conns.connect(&block3.id, &channel.id, 2).await.unwrap();

    // Get blocks - should be ordered by position
    let blocks_in_channel = conns
        .get_blocks_in_channel(&channel.id)
        .await
        .expect("Failed to get blocks");

    assert_eq!(blocks_in_channel.len(), 3);
    assert_eq!(blocks_in_channel[0].0.id, block1.id);
    assert_eq!(blocks_in_channel[0].1, 0);
    assert_eq!(blocks_in_channel[1].0.id, block2.id);
    assert_eq!(blocks_in_channel[1].1, 1);
    assert_eq!(blocks_in_channel[2].0.id, block3.id);
    assert_eq!(blocks_in_channel[2].1, 2);
}

#[tokio::test]
async fn connection_get_channels_for_block() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    // Create one block and multiple channels
    let block = Block::new(BlockContent::Text {
        body: "Shared block".to_string(),
    });
    blocks.create(&block).await.unwrap();

    let channel1 = Channel::new("Channel 1");
    let channel2 = Channel::new("Channel 2");
    let channel3 = Channel::new("Channel 3");

    channels.create(&channel1).await.unwrap();
    channels.create(&channel2).await.unwrap();
    channels.create(&channel3).await.unwrap();

    // Connect block to all channels
    conns.connect(&block.id, &channel1.id, 0).await.unwrap();
    conns.connect(&block.id, &channel2.id, 0).await.unwrap();
    conns.connect(&block.id, &channel3.id, 0).await.unwrap();

    // Get channels for block
    let channels_for_block = conns
        .get_channels_for_block(&block.id)
        .await
        .expect("Failed to get channels");

    assert_eq!(channels_for_block.len(), 3);
}

#[tokio::test]
async fn connection_reorder() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    let channel = Channel::new("Test");
    channels.create(&channel).await.unwrap();

    let block = Block::new(BlockContent::Text {
        body: "Test".to_string(),
    });
    blocks.create(&block).await.unwrap();

    conns.connect(&block.id, &channel.id, 0).await.unwrap();

    // Reorder to position 5
    conns
        .reorder(&channel.id, &block.id, 5)
        .await
        .expect("Failed to reorder");

    let connection = conns
        .get_connection(&block.id, &channel.id)
        .await
        .unwrap()
        .unwrap();

    assert_eq!(connection.position, 5);
}

#[tokio::test]
async fn connection_next_position() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    let channel = Channel::new("Test");
    channels.create(&channel).await.unwrap();

    // Empty channel should have next position 0
    let pos = conns
        .next_position(&channel.id)
        .await
        .expect("Failed to get next position");
    assert_eq!(pos, 0);

    // Add some blocks
    let block1 = Block::new(BlockContent::Text {
        body: "1".to_string(),
    });
    let block2 = Block::new(BlockContent::Text {
        body: "2".to_string(),
    });

    blocks.create(&block1).await.unwrap();
    blocks.create(&block2).await.unwrap();

    conns.connect(&block1.id, &channel.id, 0).await.unwrap();
    conns.connect(&block2.id, &channel.id, 5).await.unwrap();

    // Next position should be max + 1 = 6
    let pos = conns
        .next_position(&channel.id)
        .await
        .expect("Failed to get next position");
    assert_eq!(pos, 6);
}

#[tokio::test]
async fn connection_batch_connect() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    let channel = Channel::new("Test");
    channels.create(&channel).await.unwrap();

    // Create 5 blocks
    let block_list: Vec<Block> = (0..5)
        .map(|i| {
            Block::new(BlockContent::Text {
                body: format!("Block {}", i),
            })
        })
        .collect();

    blocks.create_batch(&block_list).await.unwrap();

    // Batch connect
    let connections: Vec<(BlockId, ChannelId, i32)> = block_list
        .iter()
        .enumerate()
        .map(|(i, b)| (b.id.clone(), channel.id.clone(), i as i32))
        .collect();

    conns
        .connect_batch(&connections)
        .await
        .expect("Failed to batch connect");

    // Verify all connections
    let blocks_in_channel = conns.get_blocks_in_channel(&channel.id).await.unwrap();
    assert_eq!(blocks_in_channel.len(), 5);
}

// =============================================================================
// Cascade Delete Tests
// =============================================================================

#[tokio::test]
async fn cascade_delete_channel_removes_connections() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    let channel = Channel::new("To Delete");
    let block = Block::new(BlockContent::Text {
        body: "Test".to_string(),
    });

    channels.create(&channel).await.unwrap();
    blocks.create(&block).await.unwrap();
    conns.connect(&block.id, &channel.id, 0).await.unwrap();

    // Delete channel
    channels.delete(&channel.id).await.unwrap();

    // Connection should be gone
    let result = conns.get_connection(&block.id, &channel.id).await.unwrap();
    assert!(result.is_none());

    // Block should still exist
    let block_result = blocks.get(&block.id).await.unwrap();
    assert!(block_result.is_some());
}

#[tokio::test]
async fn cascade_delete_block_removes_connections() {
    let db = setup_db().await;
    let channels = db.channel_repository();
    let blocks = db.block_repository();
    let conns = db.connection_repository();

    let channel = Channel::new("Test");
    let block = Block::new(BlockContent::Text {
        body: "To Delete".to_string(),
    });

    channels.create(&channel).await.unwrap();
    blocks.create(&block).await.unwrap();
    conns.connect(&block.id, &channel.id, 0).await.unwrap();

    // Delete block
    blocks.delete(&block.id).await.unwrap();

    // Connection should be gone
    let result = conns.get_connection(&block.id, &channel.id).await.unwrap();
    assert!(result.is_none());

    // Channel should still exist
    let channel_result = channels.get(&channel.id).await.unwrap();
    assert!(channel_result.is_some());
}

// =============================================================================
// Error Handling Tests
// =============================================================================

#[tokio::test]
async fn error_update_nonexistent_channel() {
    let db = setup_db().await;
    let repo = db.channel_repository();

    let channel = Channel::new("Nonexistent");
    let result = repo.update(&channel).await;

    assert!(result.is_err());
}

#[tokio::test]
async fn error_delete_nonexistent_channel() {
    let db = setup_db().await;
    let repo = db.channel_repository();

    let result = repo.delete(&ChannelId::new()).await;
    assert!(result.is_err());
}

#[tokio::test]
async fn error_disconnect_nonexistent() {
    let db = setup_db().await;
    let conns = db.connection_repository();

    let result = conns.disconnect(&BlockId::new(), &ChannelId::new()).await;
    assert!(result.is_err());
}

/// A block for searching: an image with a maker, a title and a note.
fn plate(title: &str, maker: &str, note: &str) -> Block {
    let mut block = Block::image("images/plate.jpg", "image/jpeg");
    block.title = Some(title.to_string());
    block.creator = Some(maker.to_string());
    block.notes = (!note.is_empty()).then(|| note.to_string());
    block
}

async fn titles_found(db: &SqliteDatabase, query: &str) -> Vec<String> {
    db.block_repository()
        .search(&SearchQuery::parse(query), 50, 0)
        .await
        .unwrap()
        .items
        .into_iter()
        .map(|b| b.title.unwrap_or_default())
        .collect()
}

#[tokio::test]
async fn search_finds_blocks_by_what_is_written_about_them() {
    let db = setup_db().await;
    let blocks = db.block_repository();
    let hands = plate("Study of clasped hands", "John Singer Sargent", "");
    let apples = plate("Still Life with Apples", "Paul Cézanne", "the hands of the clock");
    let mut link = Block::link("https://example.org/collection/sargent");
    link.title = Some("A page".to_string());
    blocks
        .create_batch(&[hands.clone(), apples.clone(), link])
        .await
        .unwrap();

    // Case and accents are ignored, and a word matches from its beginning.
    assert_eq!(titles_found(&db, "CEZANNE").await, ["Still Life with Apples"]);
    assert_eq!(titles_found(&db, "sarg").await, ["Study of clasped hands"]);
    assert!(titles_found(&db, "argent").await.is_empty());

    // Every part must be found; quotation marks keep words in order.
    assert!(titles_found(&db, "sargent apples").await.is_empty());
    assert_eq!(
        titles_found(&db, "\"clasped hands\"").await,
        ["Study of clasped hands"]
    );
    assert!(titles_found(&db, "\"hands clasped\"").await.is_empty());

    // A word in the title counts for more than the same word in a note.
    assert_eq!(
        titles_found(&db, "hands").await,
        ["Study of clasped hands", "Still Life with Apples"]
    );

    // A field's name keeps a word to that field.
    assert_eq!(titles_found(&db, "by:cezanne").await, ["Still Life with Apples"]);
    assert!(titles_found(&db, "title:cezanne").await.is_empty());
    assert_eq!(titles_found(&db, "note:clock").await, ["Still Life with Apples"]);

    // An address is searched only by name, so "collection" finds nothing.
    assert!(titles_found(&db, "collection").await.is_empty());
    assert_eq!(titles_found(&db, "link:collection").await, ["A page"]);

    // Nothing asked finds nothing, and what is typed cannot break the query.
    assert!(titles_found(&db, "").await.is_empty());
    assert!(titles_found(&db, "\" AND OR NOT * ( by: ^").await.is_empty());
    assert_eq!(titles_found(&db, "NOT").await.len(), 0);
}

#[tokio::test]
async fn search_follows_changes_and_comes_a_page_at_a_time() {
    let db = setup_db().await;
    let blocks = db.block_repository();
    let mut first = plate("A", "Edgar Degas", "");
    let second = plate("B", "Edgar Degas", "");
    let third = plate("C", "Edgar Degas", "");
    blocks
        .create_batch(&[first.clone(), second.clone(), third.clone()])
        .await
        .unwrap();

    let query = SearchQuery::parse("degas");
    let page = blocks.search(&query, 2, 0).await.unwrap();
    assert_eq!((page.items.len(), page.total), (2, 3));
    assert!(page.has_next());
    let rest = blocks.search(&query, 2, 2).await.unwrap();
    assert_eq!((rest.items.len(), rest.total), (1, 3));

    // A block that is changed is found by its new words and not its old.
    first.creator = Some("Mary Cassatt".to_string());
    blocks.update(&first).await.unwrap();
    assert_eq!(titles_found(&db, "cassatt").await, ["A"]);
    assert_eq!(blocks.search(&query, 10, 0).await.unwrap().total, 2);

    // The same through a batch, and a deleted block is no longer found.
    let mut changed = second.clone();
    changed.notes = Some("pastel".to_string());
    blocks.update_batch(&[changed]).await.unwrap();
    assert_eq!(titles_found(&db, "pastel").await, ["B"]);
    blocks.delete(&third.id).await.unwrap();
    blocks
        .delete_batch(std::slice::from_ref(&second.id))
        .await
        .unwrap();
    assert_eq!(blocks.search(&query, 10, 0).await.unwrap().total, 0);
    assert_eq!(titles_found(&db, "cassatt").await, ["A"]);
}
