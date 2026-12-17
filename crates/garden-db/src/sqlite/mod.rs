//! SQLite database adapter.
//!
//! This module provides SQLite implementations of the repository traits
//! for desktop and embedded use cases.

mod backup;
mod block;
mod channel;
mod connection;
mod database;
mod util;

pub use backup::{
    backup, check_backup, daily_snapshot, restore, BackupCheck, BackupManifest, BackupReport,
    RestoreReport, BACKUP_DATABASE_DIR, BACKUP_FORMAT, BACKUP_MANIFEST, BACKUP_MEDIA_DIR,
    DEFAULT_KEEP,
};
pub use block::SqliteBlockRepository;
pub use channel::SqliteChannelRepository;
pub use connection::SqliteConnectionRepository;
pub use database::SqliteDatabase;
