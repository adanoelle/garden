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
//! [`check_backup`] reads a backup and says whether it is whole, and
//! [`restore`] makes an archive from one where there is none. Neither
//! changes the backup.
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

/// What reading a backup found ([`check_backup`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BackupCheck {
    /// The copy of the database that was read.
    pub database: PathBuf,
    /// The newest change of schema that copy has had.
    pub schema_version: Option<i64>,
    /// The newest change of schema this Garden knows. A copy with a later
    /// one needs a later Garden to open it.
    pub known_schema: i64,
    /// What the copy holds.
    pub channels: u64,
    pub blocks: u64,
    pub connections: u64,
    /// Media files the copy's blocks point to.
    pub media_referenced: usize,
    /// Those of them the backup does not have, as paths in its media folder.
    pub media_missing: Vec<String>,
    /// Where the manifest and the copy disagree, in words. Empty when the
    /// backup has no manifest or another copy than the manifest's was read.
    pub manifest_differs: Vec<String>,
    /// Whether the backup has a manifest at all.
    pub has_manifest: bool,
}

impl BackupCheck {
    /// Whether everything the backup says it holds is there.
    pub fn is_whole(&self) -> bool {
        self.media_missing.is_empty() && self.manifest_differs.is_empty()
    }

    /// Whether the copy has had a change of schema this Garden does not know.
    pub fn needs_newer_garden(&self) -> bool {
        self.schema_version.is_some_and(|v| v > self.known_schema)
    }
}

/// What a restore did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RestoreReport {
    /// What the backup was found to hold before it was restored.
    pub check: BackupCheck,
    /// Media files copied into the archive.
    pub media_copied: usize,
    /// Media files the archive's folder already had.
    pub media_present: usize,
    /// Bytes of media copied.
    pub media_bytes: u64,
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
        let mut copied = Mirrored::default();
        mirror(media_root, &dest.join(BACKUP_MEDIA_DIR), &mut copied)?;
        report.media_copied = copied.copied;
        report.media_present = copied.present;
        report.media_bytes = copied.bytes;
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

/// Read a backup and say whether it is whole. Nothing is changed.
///
/// Reads the newest copy of the database in `src/database`, or `database`
/// if one is named (a path, or the name of a copy in that folder). The
/// copy is checked for soundness, its media files are looked for in
/// `src/media`, and what it holds is compared with the manifest.
///
/// A backup that cannot be read at all is an error. One that can be read
/// and has something missing is in the answer.
#[instrument(fields(src = %src.display()))]
pub async fn check_backup(src: &Path, database: Option<&Path>) -> DbResult<BackupCheck> {
    let manifest = read_manifest(src)?;
    let database_dir = src.join(BACKUP_DATABASE_DIR);
    let chosen = match database {
        Some(named) if named.is_file() => named.to_path_buf(),
        Some(named) => {
            let inside = database_dir.join(named);
            if !inside.is_file() {
                return Err(DbError::Backup(format!(
                    "there is no copy of the database at {} or {}",
                    named.display(),
                    inside.display()
                )));
            }
            inside
        }
        None => copies(&database_dir)
            .ok()
            .and_then(|mut found| found.pop())
            .ok_or_else(|| {
                DbError::Backup(format!(
                    "there is no copy of the database in {}",
                    database_dir.display()
                ))
            })?,
    };

    let held = inspect(&chosen).await?;
    let media_dir = src.join(BACKUP_MEDIA_DIR);
    let media_missing: Vec<String> = held
        .media
        .iter()
        .filter(|path| !is_stored(&media_dir, path))
        .cloned()
        .collect();

    let mut manifest_differs = Vec::new();
    if let Some(manifest) = &manifest {
        let is_the_manifests = src.join(&manifest.database) == chosen;
        if database.is_none() && !is_the_manifests {
            manifest_differs.push(format!(
                "the manifest names {}, and the newest copy is {}",
                manifest.database,
                chosen.display()
            ));
        } else if is_the_manifests {
            let pairs = [
                ("channels", manifest.channels, held.channels),
                ("blocks", manifest.blocks, held.blocks),
                ("connections", manifest.connections, held.connections),
            ];
            for (what, said, found) in pairs {
                if said != found {
                    manifest_differs.push(format!(
                        "the manifest says {said} {what}, and the copy has {found}"
                    ));
                }
            }
            if manifest.schema_version != held.schema_version {
                manifest_differs.push(format!(
                    "the manifest says schema {:?}, and the copy has {:?}",
                    manifest.schema_version, held.schema_version
                ));
            }
        }
    }

    Ok(BackupCheck {
        database: chosen,
        schema_version: held.schema_version,
        known_schema: SqliteDatabase::newest_schema(),
        channels: held.channels,
        blocks: held.blocks,
        connections: held.connections,
        media_referenced: held.media.len(),
        media_missing,
        manifest_differs,
        has_manifest: manifest.is_some(),
    })
}

/// Make an archive from a backup, where there is no archive yet.
///
/// Copies a copy of the database (chosen as in [`check_backup`]) to
/// `archive_db` and the backup's media into `media_root`. It refuses if
/// `archive_db` exists: an archive is never written over. The database is
/// left at the schema it was backed up with, and the app brings it up to
/// date when it opens it.
///
/// A backup with media files missing is still restored, since most of an
/// archive is better than none; the report says what was missing.
#[instrument(fields(src = %src.display(), archive = %archive_db.display()))]
pub async fn restore(
    src: &Path,
    database: Option<&Path>,
    archive_db: &Path,
    media_root: &Path,
) -> DbResult<RestoreReport> {
    for beside in ["", "-wal", "-shm"] {
        let file = with_suffix(archive_db, beside);
        if file.exists() {
            return Err(DbError::Backup(format!(
                "there is already an archive at {}. Move it away first; a restore \
                 never writes over one",
                file.display()
            )));
        }
    }
    let check = check_backup(src, database).await?;

    if let Some(parent) = archive_db.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut copied = Mirrored::default();
    let backup_media = src.join(BACKUP_MEDIA_DIR);
    if backup_media.is_dir() {
        mirror(&backup_media, media_root, &mut copied)?;
    }
    // The database last, so that an archive is there only once it is whole.
    let partial = with_suffix(archive_db, PARTIAL_SUFFIX);
    std::fs::copy(&check.database, &partial)?;
    std::fs::rename(&partial, archive_db)?;

    info!(
        copied = copied.copied,
        missing = check.media_missing.len(),
        "Archive restored"
    );
    Ok(RestoreReport {
        check,
        media_copied: copied.copied,
        media_present: copied.present,
        media_bytes: copied.bytes,
    })
}

/// The manifest of a backup, or None if it has none. A manifest written
/// in a later layout than this Garden knows is an error.
fn read_manifest(src: &Path) -> DbResult<Option<BackupManifest>> {
    let file = src.join(BACKUP_MANIFEST);
    if !file.is_file() {
        return Ok(None);
    }
    let bytes = std::fs::read(&file)?;
    #[derive(Deserialize)]
    struct Format {
        format: u32,
    }
    let Format { format } = serde_json::from_slice(&bytes)?;
    if format > BACKUP_FORMAT {
        return Err(DbError::Backup(format!(
            "this backup was written in a later layout ({format}) than this Garden \
             knows ({BACKUP_FORMAT}). Read it with a later Garden"
        )));
    }
    Ok(Some(serde_json::from_slice(&bytes)?))
}

/// Whether a block's media file is in a media folder. A path that would
/// lead out of the folder is not.
fn is_stored(media_dir: &Path, path: &str) -> bool {
    let relative = Path::new(path);
    let stays_inside = relative
        .components()
        .all(|part| matches!(part, std::path::Component::Normal(_)));
    stays_inside && media_dir.join(relative).is_file()
}

/// What a copy of the database holds.
struct Held {
    schema_version: Option<i64>,
    channels: u64,
    blocks: u64,
    connections: u64,
    /// The media files its blocks point to, as paths in the media folder.
    media: Vec<String>,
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
    let media: Vec<String> = sqlx::query_scalar(
        "SELECT json_extract(content_json, '$.file_path') FROM blocks \
         WHERE json_extract(content_json, '$.file_path') IS NOT NULL",
    )
    .fetch_all(&mut conn)
    .await?;
    conn.close().await?;

    Ok(Held {
        media,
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
    let copies = copies(dir)?;
    let excess = copies.len().saturating_sub(keep.max(1));
    for old in &copies[..excess] {
        std::fs::remove_file(old)?;
    }
    Ok(excess)
}

/// The copies of the database in a folder, oldest first.
fn copies(dir: &Path) -> std::io::Result<Vec<PathBuf>> {
    let mut copies: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with(COPY_PREFIX) && n.ends_with(COPY_SUFFIX))
        })
        .collect();
    copies.sort();
    Ok(copies)
}

/// What [`mirror`] did.
#[derive(Default)]
struct Mirrored {
    copied: usize,
    present: usize,
    bytes: u64,
}

/// A file left behind by a copy that was interrupted.
fn is_partial(file: &Path) -> bool {
    file.to_string_lossy().ends_with(PARTIAL_SUFFIX)
}

/// Copy into `to` every file under `from` that is not there, or is there at
/// another size (a copy that was cut short). Nothing in `to` is removed.
fn mirror(from: &Path, to: &Path, report: &mut Mirrored) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let source = entry.path();
        let target = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            mirror(&source, &target, report)?;
        } else if kind.is_file() && !is_partial(&source) {
            let size = entry.metadata()?.len();
            let present = std::fs::metadata(&target).is_ok_and(|m| m.len() == size);
            if present {
                report.present += 1;
            } else {
                let partial = with_suffix(&target, PARTIAL_SUFFIX);
                std::fs::copy(&source, &partial)?;
                std::fs::rename(&partial, &target)?;
                report.copied += 1;
                report.bytes += size;
            }
        }
    }
    Ok(())
}
