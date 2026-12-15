//! Backups and snapshots, against a real database file in a scratch folder.

use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use garden_core::models::Block;
use garden_core::ports::BlockRepository;
use garden_db::sqlite::{backup, daily_snapshot, SqliteDatabase};

/// A scratch folder that removes itself.
struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "garden-backup-test-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }

    fn path(&self, rest: &str) -> PathBuf {
        self.0.join(rest)
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

async fn archive_with_one_block(scratch: &Scratch) -> (SqliteDatabase, Block) {
    let db = SqliteDatabase::new(scratch.path("garden.db"))
        .await
        .unwrap();
    db.migrate().await.unwrap();
    let block = Block::text("A plate");
    db.block_repository().create(&block).await.unwrap();
    (db, block)
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

/// The version of the last migration in the crate, from its file's name.
fn newest_migration() -> Option<i64> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("migrations");
    names(&dir)
        .iter()
        .filter_map(|n| n.split('_').next()?.parse().ok())
        .max()
}

fn day(d: u32) -> NaiveDate {
    NaiveDate::from_ymd_opt(2026, 12, d).unwrap()
}

#[tokio::test]
async fn a_copy_is_a_whole_database_that_opens_on_its_own() {
    let scratch = Scratch::new("copy");
    let (db, block) = archive_with_one_block(&scratch).await;

    let copy = scratch.path("copy.db");
    db.copy_to(&copy).await.unwrap();
    db.close().await;

    let opened = SqliteDatabase::new(&copy).await.unwrap();
    let found = opened.block_repository().get(&block.id).await.unwrap();
    assert!(found.is_some(), "the copy holds the block");
    opened.close().await;
}

#[tokio::test]
async fn a_snapshot_is_taken_once_a_day_and_old_ones_go() {
    let scratch = Scratch::new("snapshot");
    let (db, _) = archive_with_one_block(&scratch).await;
    let dir = scratch.path("snapshots");

    let first = daily_snapshot(&db, &dir, day(1), 2).await.unwrap();
    assert_eq!(first, Some(dir.join("garden-2026-12-01.db")));
    // The same day again writes nothing.
    assert_eq!(daily_snapshot(&db, &dir, day(1), 2).await.unwrap(), None);

    daily_snapshot(&db, &dir, day(2), 2).await.unwrap();
    daily_snapshot(&db, &dir, day(3), 2).await.unwrap();
    assert_eq!(
        names(&dir),
        vec!["garden-2026-12-02.db", "garden-2026-12-03.db"]
    );
    db.close().await;
}

#[tokio::test]
async fn a_backup_copies_the_database_and_only_the_media_it_lacks() {
    let scratch = Scratch::new("backup");
    let (db, block) = archive_with_one_block(&scratch).await;
    let media = scratch.path("media");
    std::fs::create_dir_all(media.join("images")).unwrap();
    std::fs::write(media.join("images/a.jpg"), b"first image").unwrap();
    let dest = scratch.path("out");
    let at = |h: u32| day(15).and_hms_opt(h, 0, 0).unwrap();

    let first = backup(&db, &media, &dest, at(9), 2).await.unwrap();
    assert_eq!((first.media_copied, first.media_present), (1, 0));
    assert_eq!(first.media_bytes, 11);
    assert_eq!(
        std::fs::read(dest.join("media/images/a.jpg")).unwrap(),
        b"first image"
    );

    // Again, with one new file: only that one is copied.
    std::fs::write(media.join("images/b.jpg"), b"second").unwrap();
    let second = backup(&db, &media, &dest, at(10), 2).await.unwrap();
    assert_eq!((second.media_copied, second.media_present), (1, 1));

    // A file removed from the archive stays in the backup.
    std::fs::remove_file(media.join("images/a.jpg")).unwrap();
    let third = backup(&db, &media, &dest, at(11), 2).await.unwrap();
    assert_eq!((third.media_copied, third.media_present), (0, 1));
    assert!(dest.join("media/images/a.jpg").exists());

    // The manifest says what the backup holds and what wrote it.
    let manifest: garden_db::sqlite::BackupManifest =
        serde_json::from_slice(&std::fs::read(dest.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest, third.manifest);
    assert_eq!(manifest.format, 1);
    assert_eq!(manifest.database, "database/garden-2026-12-15-110000.db");
    assert_eq!(manifest.written_at, "2026-12-15T11:00:00");
    assert_eq!((manifest.blocks, manifest.channels), (1, 0));
    assert_eq!(manifest.media_files, 1);
    assert_eq!(manifest.schema_version, newest_migration());
    assert!(!dest
        .join("database/garden-2026-12-15-110000.db-wal")
        .exists());

    // Two copies of the database are kept, the newest two.
    assert_eq!(third.pruned, 1);
    assert_eq!(
        names(&dest.join("database")),
        vec!["garden-2026-12-15-100000.db", "garden-2026-12-15-110000.db"]
    );
    db.close().await;

    // The newest copy is a database with the block in it.
    let restored = SqliteDatabase::new(&third.database).await.unwrap();
    let found = restored.block_repository().get(&block.id).await.unwrap();
    assert!(found.is_some());
    restored.close().await;
}

#[tokio::test]
async fn a_copy_cut_short_is_copied_again() {
    let scratch = Scratch::new("short");
    let (db, _) = archive_with_one_block(&scratch).await;
    let media = scratch.path("media");
    std::fs::create_dir_all(media.join("images")).unwrap();
    std::fs::write(media.join("images/a.jpg"), b"the whole image").unwrap();
    let dest = scratch.path("out");
    std::fs::create_dir_all(dest.join("media/images")).unwrap();
    std::fs::write(dest.join("media/images/a.jpg"), b"the who").unwrap();

    let at = day(15).and_hms_opt(9, 0, 0).unwrap();
    let report = backup(&db, &media, &dest, at, 2).await.unwrap();
    assert_eq!(report.media_copied, 1);
    assert_eq!(
        std::fs::read(dest.join("media/images/a.jpg")).unwrap(),
        b"the whole image"
    );
    db.close().await;
}
