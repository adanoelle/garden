//! Copies of an archive, for getting it back.
//!
//! An archive is one database file and a folder of media files. Two things
//! make it easy to copy safely:
//!
//! - SQLite can write a complete, consistent copy of a database to a new
//!   file while the database is in use ([`SqliteDatabase::copy_to`]), so a
//!   copy is never caught halfway through a change.
//! - A media file is never changed once it is stored, so the media folder is
//!   kept up by copying across whatever is not there yet.
//!
//! [`daily_snapshot`] keeps recent copies of the database beside the
//! archive, against mistakes and changes of schema. [`backup`] writes the
//! database and the media to another folder, against losing the disk.
//! Neither changes the archive.
//!
//! # Keeping old copies good
//!
//! A copy of the database made by any released Garden must open in every
//! later one. A copy carries the record of the schema changes it has had,
//! and a later Garden applies the rest when it opens it. Three rules keep
//! that true, and `tests/old_archives.rs` holds an archive from each schema
//! to check them:
//!
//! - A migration that has been released is never edited, only added to.
//! - A block's content is JSON inside its row, with no version of its own.
//!   A change to its shape adds optional fields; anything else comes with a
//!   migration that rewrites the rows.
//! - A stored media file is never moved or renamed.
//!
//! Each backup has a `manifest.json` saying which Garden and schema wrote
//! it, so that whatever reads it later knows what it is looking at.

use std::path::{Path, PathBuf};

use chrono::{NaiveDate, NaiveDateTime};
use serde::{Deserialize, Serialize};
use sqlx::sqlite::{SqliteConnectOptions, SqliteConnection};
use sqlx::Connection;
use tracing::{info, instrument};

use super::SqliteDatabase;
use crate::error::{DbError, DbResult};

/// How many copies of the database are kept when none is asked for.
pub const DEFAULT_KEEP: usize = 14;

/// The folder inside a backup that holds copies of the database.
pub const BACKUP_DATABASE_DIR: &str = "database";

/// The folder inside a backup that holds the media files.
pub const BACKUP_MEDIA_DIR: &str = "media";

/// The file in a backup that says what wrote it and what it holds.
pub const BACKUP_MANIFEST: &str = "manifest.json";

/// The layout of a backup folder. It goes up when the layout changes in a
/// way an older reader would get wrong.
pub const BACKUP_FORMAT: u32 = 1;

const COPY_PREFIX: &str = "garden-";
const COPY_SUFFIX: &str = ".db";
const PARTIAL_SUFFIX: &str = ".partial";

/// What a backup holds, as of the last time it was written. Kept as
/// `manifest.json` in the backup's folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BackupManifest {
    /// The layout of the folder ([`BACKUP_FORMAT`]).
    pub format: u32,
    /// The version of Garden that wrote the backup.
    pub garden_version: String,
    /// The newest change of schema the database copy has had, or None if
    /// it has had none.
    pub schema_version: Option<i64>,
    /// When the backup was written, in the time of the machine that wrote it.
    pub written_at: String,
    /// The newest copy of the database, from the backup's folder.
    pub database: String,
    /// What that copy holds.
    pub channels: u64,
    pub blocks: u64,
    pub connections: u64,
    /// Media files the archive had when the backup was written. The
    /// backup's media folder can hold more: nothing is removed from it.
    pub media_files: u64,
}

/// What a backup did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupReport {
    /// What the backup now holds, as written to its `manifest.json`.
    pub manifest: BackupManifest,
    /// The copy of the database this backup wrote.
    pub database: PathBuf,
    /// Media files copied because the backup did not have them.
    pub media_copied: usize,
    /// Media files the backup already had.
    pub media_present: usize,
    /// Bytes of media copied.
    pub media_bytes: u64,
    /// Older copies of the database removed.
    pub pruned: usize,
}

impl SqliteDatabase {
    /// Write a complete, consistent copy of the database to a new file.
    ///
    /// The file must not exist. The database can be in use, by this process
    /// or another, while the copy is made.
    #[instrument(skip(self), fields(file = %file.display()))]
    pub async fn copy_to(&self, file: &Path) -> DbResult<()> {
        sqlx::query("VACUUM INTO ?1")
            .bind(file.to_string_lossy().into_owned())
            .execute(self.pool())
            .await?;
        Ok(())
    }
}

/// Keep one copy of the database for each day the archive is opened.
///
/// Writes `garden-YYYY-MM-DD.db` into `dir` unless today's is there
/// already, then removes the oldest copies beyond `keep`. Returns the file
/// written, or None if today's copy existed.
#[instrument(skip(db), fields(dir = %dir.display()))]
pub async fn daily_snapshot(
    db: &SqliteDatabase,
    dir: &Path,
    today: NaiveDate,
    keep: usize,
) -> DbResult<Option<PathBuf>> {
    let file = dir.join(format!(
        "{COPY_PREFIX}{}{COPY_SUFFIX}",
        today.format("%Y-%m-%d")
    ));
    if file.exists() {
        return Ok(None);
    }
    std::fs::create_dir_all(dir)?;
    write_copy(db, &file).await?;
    let pruned = prune(dir, keep)?;
    info!(file = %file.display(), pruned, "Database snapshot written");
    Ok(Some(file))
}

/// Back an archive up into another folder.
///
/// Writes a new copy of the database to
/// `dest/database/garden-YYYY-MM-DD-HHMMSS.db`, keeping the newest `keep`,
/// and copies into `dest/media` every media file that is not there yet. A
/// media file is never removed from a backup, so one whose block was
/// deleted since is still there.
#[instrument(skip(db), fields(dest = %dest.display()))]
pub async fn backup(
    db: &SqliteDatabase,
    media_root: &Path,
    dest: &Path,
    now: NaiveDateTime,
    keep: usize,
) -> DbResult<BackupReport> {
    let database_dir = dest.join(BACKUP_DATABASE_DIR);
    std::fs::create_dir_all(&database_dir)?;
    let database = database_dir.join(format!(
        "{COPY_PREFIX}{}{COPY_SUFFIX}",
        now.format("%Y-%m-%d-%H%M%S")
    ));
    write_copy(db, &database).await?;

    // Open the copy and look at it: a copy that cannot be read is not one.
    let held = match inspect(&database).await {
        Ok(held) => held,
        Err(e) => {
            let _ = std::fs::remove_file(&database);
            return Err(e);
        }
    };

    let mut report = BackupReport {
        manifest: BackupManifest {
            format: BACKUP_FORMAT,
            garden_version: env!("CARGO_PKG_VERSION").to_string(),
            schema_version: held.schema_version,
            written_at: now.format("%Y-%m-%dT%H:%M:%S").to_string(),
            database: format!(
                "{BACKUP_DATABASE_DIR}/{}",
                database.file_name().unwrap_or_default().to_string_lossy()
            ),
            channels: held.channels,
            blocks: held.blocks,
            connections: held.connections,
            media_files: 0,
        },
        database,
        media_copied: 0,
        media_present: 0,
        media_bytes: 0,
        pruned: 0,
    };
    if media_root.is_dir() {
        mirror(media_root, &dest.join(BACKUP_MEDIA_DIR), &mut report)?;
    }
    report.pruned = prune(&database_dir, keep)?;

    // The manifest last, so that it never describes a backup that failed.
    report.manifest.media_files = (report.media_copied + report.media_present) as u64;
    let manifest = dest.join(BACKUP_MANIFEST);
    let partial = with_suffix(&manifest, PARTIAL_SUFFIX);
    std::fs::write(
        &partial,
        serde_json::to_string_pretty(&report.manifest)? + "\n",
    )?;
    std::fs::rename(&partial, &manifest)?;

    info!(
        copied = report.media_copied,
        present = report.media_present,
        pruned = report.pruned,
        "Backup written"
    );
    Ok(report)
}

/// What a copy of the database holds.
struct Held {
    schema_version: Option<i64>,
    channels: u64,
    blocks: u64,
    connections: u64,
}

/// Open a copy of the database without changing it or leaving files beside
/// it, check that it is sound, and count what it holds.
async fn inspect(file: &Path) -> DbResult<Held> {
    let options = SqliteConnectOptions::new()
        .filename(file)
        .read_only(true)
        .immutable(true);
    let mut conn = SqliteConnection::connect_with(&options).await?;

    let sound: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&mut conn)
        .await?;
    if sound != "ok" {
        return Err(DbError::SchemaInvalid(format!(
            "the copy failed its integrity check: {sound}"
        )));
    }

    let has_record: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = '_sqlx_migrations'",
    )
    .fetch_one(&mut conn)
    .await?;
    let schema_version: Option<i64> = if has_record > 0 {
        sqlx::query_scalar("SELECT MAX(version) FROM _sqlx_migrations WHERE success")
            .fetch_one(&mut conn)
            .await?
    } else {
        None
    };

    let mut counts = [0u64; 3];
    for (count, table) in counts.iter_mut().zip(["channels", "blocks", "connections"]) {
        let rows: i64 = sqlx::query_scalar(&format!("SELECT COUNT(*) FROM {table}"))
            .fetch_one(&mut conn)
            .await?;
        *count = rows as u64;
    }
    conn.close().await?;

    Ok(Held {
        schema_version,
        channels: counts[0],
        blocks: counts[1],
        connections: counts[2],
    })
}

/// Write the copy under another name and rename it when it is whole, so
/// that a copy which was interrupted is never taken for a good one.
async fn write_copy(db: &SqliteDatabase, file: &Path) -> DbResult<()> {
    let partial = with_suffix(file, PARTIAL_SUFFIX);
    if partial.exists() {
        std::fs::remove_file(&partial)?;
    }
    db.copy_to(&partial).await?;
    std::fs::rename(&partial, file)?;
    Ok(())
}

fn with_suffix(file: &Path, suffix: &str) -> PathBuf {
    let mut name = file.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// Remove the oldest copies of the database beyond `keep`. Their names
/// begin with the date, so the order of the names is the order of time.
fn prune(dir: &Path, keep: usize) -> std::io::Result<usize> {
    let mut copies: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(COPY_PREFIX) && n.ends_with(COPY_SUFFIX))
        })
        .collect();
    copies.sort();

    let excess = copies.len().saturating_sub(keep.max(1));
    for old in &copies[..excess] {
        std::fs::remove_file(old)?;
    }
    Ok(excess)
}

/// Copy into `to` every file under `from` that is not there, or is there at
/// another size (a copy that was cut short). Nothing in `to` is removed.
fn mirror(from: &Path, to: &Path, report: &mut BackupReport) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let source = entry.path();
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            mirror(&source, &target, report)?;
        } else if kind.is_file() {
            let size = entry.metadata()?.len();
            let present = std::fs::metadata(&target).is_ok_and(|m| m.len() == size);
            if present {
                report.media_present += 1;
            } else {
                let partial = with_suffix(&target, PARTIAL_SUFFIX);
                std::fs::copy(&source, &partial)?;
                std::fs::rename(&partial, &target)?;
                report.media_copied += 1;
                report.media_bytes += size;
            }
        }
    }
    Ok(())
}
