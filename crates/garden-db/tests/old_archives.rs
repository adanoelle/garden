//! Old archives must keep opening.
//!
//! `tests/archives/` holds a small archive for every schema Garden has had:
//! `schema-<version>.db`, as a Garden of that time left it. Each one stands
//! for every backup made while that schema was current. This test opens
//! each with the code as it is now, lets it be upgraded, and reads back
//! everything in it. If a change would make old backups unreadable, it
//! fails here before the change is released.
//!
//! # After adding a migration
//!
//! Write the archive for the new schema, and commit the file:
//!
//! ```text
//! cargo test -p garden-db --test old_archives -- --ignored
//! ```
//!
//! An archive that is already there is never written again: it is the
//! record of what that schema's Garden wrote, and must stay as it was.

use std::path::{Path, PathBuf};

use garden_core::models::{Block, BlockContent, Channel, SearchQuery};
use garden_core::ports::{BlockRepository, ChannelRepository, ConnectionRepository};
use garden_db::sqlite::SqliteDatabase;
use garden_db::DbError;

fn crate_dir() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR"))
}

fn archive_for(version: i64) -> PathBuf {
    crate_dir().join(format!("tests/archives/schema-{version}.db"))
}

/// Every schema there has been, oldest first, from the migrations' names.
fn schema_versions() -> Vec<i64> {
    let mut versions: Vec<i64> = std::fs::read_dir(crate_dir().join("migrations"))
        .unwrap()
        .filter_map(|e| {
            let name = e.unwrap().file_name().to_string_lossy().into_owned();
            name.split('_').next()?.parse().ok()
        })
        .collect();
    versions.sort();
    versions
}

/// A scratch folder that removes itself.
struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "garden-old-archive-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn kind(content: &BlockContent) -> &'static str {
    match content {
        BlockContent::Text { .. } => "text",
        BlockContent::Link { .. } => "link",
        BlockContent::Image { .. } => "image",
        BlockContent::Video { .. } => "video",
        BlockContent::Audio { .. } => "audio",
    }
}

#[test]
fn every_schema_has_its_archive() {
    for version in schema_versions() {
        assert!(
            archive_for(version).is_file(),
            "there is no archive for schema {version}. After adding a migration, run\n  \
             cargo test -p garden-db --test old_archives -- --ignored\n\
             and commit the file it writes to crates/garden-db/tests/archives/"
        );
    }
}

#[tokio::test]
async fn every_old_archive_opens_and_is_read_whole() {
    let versions = schema_versions();
    assert!(!versions.is_empty());

    for version in versions {
        let scratch = Scratch::new(&version.to_string());
        let file = scratch.0.join("garden.db");
        std::fs::copy(archive_for(version), &file).unwrap();

        let db = SqliteDatabase::new(&file).await.unwrap();
        db.migrate()
            .await
            .unwrap_or_else(|e| panic!("the archive of schema {version} did not upgrade: {e}"));

        let channels = db.channel_repository().list(10, 0).await.unwrap();
        assert_eq!(channels.items.len(), 1, "schema {version}");
        let channel = &channels.items[0];
        assert_eq!(channel.title, "hands", "schema {version}");

        // Every block is read back through the code as it is now, which
        // fails if a block's stored content can no longer be understood.
        let blocks = db
            .connection_repository()
            .get_blocks_in_channel(&channel.id)
            .await
            .unwrap_or_else(|e| panic!("the archive of schema {version} could not be read: {e}"));
        let stored: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM blocks")
            .fetch_one(db.pool())
            .await
            .unwrap();
        assert_eq!(blocks.len() as i64, stored, "schema {version}");

        let kinds: Vec<&str> = blocks.iter().map(|(b, _)| kind(&b.content)).collect();
        // The first schema was written before there were media blocks.
        if version == 20260116000000 {
            assert_eq!(kinds, ["text", "link"], "schema {version}");
        } else {
            assert_eq!(
                kinds,
                ["text", "link", "image", "video", "audio"],
                "schema {version}"
            );
            let image = &blocks[2].0;
            match &image.content {
                BlockContent::Image { file_path, .. } => {
                    assert_eq!(file_path, "images/plate.jpg", "schema {version}")
                }
                _ => unreachable!(),
            }
            // What was written about a block is still there.
            assert_eq!(
                image.creator.as_deref(),
                Some("John Singer Sargent"),
                "schema {version}"
            );
            assert_eq!(image.original_date.as_deref(), Some("1905"));
            if version >= 20261120000000 {
                assert_eq!(
                    image.source_page.as_deref(),
                    Some("112"),
                    "schema {version}"
                );
            }
            if version >= 20261215000000 {
                assert_eq!(
                    image.title.as_deref(),
                    Some("Study of clasped hands"),
                    "schema {version}"
                );
            }
        }
        // What an old archive held can be searched once it is upgraded:
        // the index is filled from the blocks that were already there.
        let query = SearchQuery::parse("paint");
        let found = db.block_repository().search(&query, 10, 0).await.unwrap();
        assert_eq!(found.total, 1, "schema {version}");
        assert_eq!(kind(&found.items[0].content), "text", "schema {version}");
        db.close().await;
    }
}

#[tokio::test]
async fn an_archive_from_a_newer_garden_is_refused_and_says_so() {
    let scratch = Scratch::new("newer");
    let file = scratch.0.join("garden.db");
    let db = SqliteDatabase::new(&file).await.unwrap();
    db.migrate().await.unwrap();

    // A later Garden's change of schema, as its record would show it.
    sqlx::query(
        "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time)
         VALUES (29990101000000, 'from the future', 1, X'00', 0)",
    )
    .execute(db.pool())
    .await
    .unwrap();

    let known = *schema_versions().last().unwrap();
    match db.migrate().await {
        Err(DbError::NewerArchive { archive, known: k }) => {
            assert_eq!(archive, 29990101000000);
            assert_eq!(k, known);
        }
        other => panic!("expected the archive to be refused as newer, got {other:?}"),
    }
    db.close().await;
}

/// Writes the archive for the schema as it is now, with the code as it is
/// now. Run it once after adding a migration (see the top of this file).
#[tokio::test]
#[ignore = "writes a file into the repository; run after adding a migration"]
async fn write_the_archive_for_the_current_schema() {
    let version = *schema_versions().last().unwrap();
    let target = archive_for(version);
    if target.exists() {
        println!("{} is already there; left as it is", target.display());
        return;
    }

    let scratch = Scratch::new("write");
    let db = SqliteDatabase::new(scratch.0.join("garden.db"))
        .await
        .unwrap();
    db.migrate().await.unwrap();

    let channel = Channel::new("hands");
    db.channel_repository().create(&channel).await.unwrap();

    let text = Block::text("The paint goes thin where the fingers cross.");
    let link = Block::link("https://example.org/sargent");
    let mut image = Block::image("images/plate.jpg", "image/jpeg");
    image.title = Some("Study of clasped hands".to_string());
    image.creator = Some("John Singer Sargent".to_string());
    image.original_date = Some("1905".to_string());
    image.source_title = Some("Portraits of Artists".to_string());
    image.source_page = Some("112".to_string());
    image.source_place = Some("Art library, NK 1520".to_string());
    image.notes = Some("Look at how little is drawn at the wrist.".to_string());
    let video = Block::new(BlockContent::Video {
        file_path: "videos/turning.mp4".to_string(),
        original_url: None,
        width: Some(640),
        height: Some(480),
        duration: Some(12.5),
        mime_type: "video/mp4".to_string(),
        alt_text: None,
    });
    let audio = Block::new(BlockContent::Audio {
        file_path: "audio/talk.mp3".to_string(),
        original_url: None,
        duration: Some(90.0),
        mime_type: "audio/mpeg".to_string(),
        title: Some("A talk".to_string()),
        artist: None,
    });

    let blocks = db.block_repository();
    let connections = db.connection_repository();
    for (position, block) in [text, link, image, video, audio].iter().enumerate() {
        blocks.create(block).await.unwrap();
        connections
            .connect(&block.id, &channel.id, position as i32)
            .await
            .unwrap();
    }

    std::fs::create_dir_all(target.parent().unwrap()).unwrap();
    db.copy_to(&target).await.unwrap();
    db.close().await;
    println!("wrote {}", target.display());
}
