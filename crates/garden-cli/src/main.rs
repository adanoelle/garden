//! `garden`: work on a Garden archive from the command line.
//!
//! One command so far:
//!
//! ```text
//! garden backup <folder> [--data-dir <dir>] [--keep <n>]
//! ```
//!
//! It can run while the app is open, and from a timer when it is not.

use std::path::PathBuf;
use std::process::ExitCode;

use garden_db::sqlite::{
    backup, SqliteDatabase, BACKUP_DATABASE_DIR, BACKUP_MEDIA_DIR, DEFAULT_KEEP,
};

/// The folder the app keeps its archive in, under the data directory.
const APP_DIRNAME: &str = "com.garden.app";
const DATABASE_FILENAME: &str = "garden.db";
const MEDIA_DIRNAME: &str = "media";

const USAGE: &str = "\
garden: work on a Garden archive from the command line

Usage:
  garden backup <folder> [--data-dir <dir>] [--keep <n>]

backup
  Writes a copy of the archive into <folder>: a new, complete copy of the
  database under database/, and under media/ every media file that is not
  there yet. The archive is not changed, and the app may be open.

  --data-dir <dir>  The archive's folder. Otherwise $GARDEN_DATA_DIR, or the
                    folder the app uses.
  --keep <n>        How many copies of the database to keep (default 14).

  manifest.json in <folder> says which Garden and schema wrote the backup
  and what it holds. A backup opens in the Garden that wrote it and in
  every later one.

To restore: close the app, copy the newest database/garden-*.db over
garden.db in the archive's folder (removing garden.db-wal and garden.db-shm
if they are there), and copy media/ back.";

struct BackupArgs {
    dest: PathBuf,
    data_dir: Option<PathBuf>,
    keep: usize,
}

fn parse_backup(args: &[String]) -> Result<BackupArgs, String> {
    let mut dest = None;
    let mut data_dir = None;
    let mut keep = DEFAULT_KEEP;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            "--data-dir" => {
                let value = rest.next().ok_or("--data-dir needs a folder")?;
                data_dir = Some(PathBuf::from(value));
            }
            "--keep" => {
                let value = rest.next().ok_or("--keep needs a number")?;
                keep =
                    value.parse().ok().filter(|n| *n >= 1).ok_or_else(|| {
                        format!("--keep needs a number of 1 or more, not '{value}'")
                    })?;
            }
            flag if flag.starts_with('-') => return Err(format!("unknown option '{flag}'")),
            folder if dest.is_none() => dest = Some(PathBuf::from(folder)),
            extra => return Err(format!("unexpected '{extra}'")),
        }
    }
    Ok(BackupArgs {
        dest: dest.ok_or("backup needs a folder to write to")?,
        data_dir,
        keep,
    })
}

/// The archive's folder: as given, or `$GARDEN_DATA_DIR`, or where the app
/// keeps it on this system.
fn resolve_data_dir(given: Option<PathBuf>) -> Result<PathBuf, String> {
    if let Some(dir) = given {
        return Ok(dir);
    }
    let var = |name: &str| {
        std::env::var_os(name)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    if let Some(dir) = var("GARDEN_DATA_DIR") {
        return Ok(dir);
    }
    let home = var("HOME").ok_or("cannot find the home folder; pass --data-dir")?;
    let base = if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        var("XDG_DATA_HOME").unwrap_or_else(|| home.join(".local/share"))
    };
    Ok(base.join(APP_DIRNAME))
}

async fn run_backup(args: BackupArgs) -> Result<(), String> {
    let data_dir = resolve_data_dir(args.data_dir)?;
    let db_path = data_dir.join(DATABASE_FILENAME);
    // Opening a database that is not there would create an empty one.
    if !db_path.is_file() {
        return Err(format!("no archive at {}", db_path.display()));
    }

    let db = SqliteDatabase::new(&db_path)
        .await
        .map_err(|e| format!("could not open {}: {e}", db_path.display()))?;
    let now = chrono::Local::now().naive_local();
    let result = backup(
        &db,
        &data_dir.join(MEDIA_DIRNAME),
        &args.dest,
        now,
        args.keep,
    )
    .await;
    db.close().await;
    let report = result.map_err(|e| format!("backup failed: {e}"))?;

    println!("database  {}", report.database.display());
    println!(
        "media     {} copied ({}), {} already there, in {}",
        report.media_copied,
        megabytes(report.media_bytes),
        report.media_present,
        args.dest.join(BACKUP_MEDIA_DIR).display()
    );
    println!(
        "holds     {} blocks in {} channels, schema {}",
        report.manifest.blocks,
        report.manifest.channels,
        report
            .manifest
            .schema_version
            .map_or("none".to_string(), |v| v.to_string())
    );
    if report.pruned > 0 {
        println!(
            "removed   {} older database {} from {}",
            report.pruned,
            if report.pruned == 1 { "copy" } else { "copies" },
            args.dest.join(BACKUP_DATABASE_DIR).display()
        );
    }
    Ok(())
}

fn megabytes(bytes: u64) -> String {
    format!("{:.1} MB", bytes as f64 / 1_000_000.0)
}

#[tokio::main]
async fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("backup") => match parse_backup(&args[1..]) {
            Ok(parsed) => run_backup(parsed).await,
            Err(e) => Err(format!("{e}\n\n{USAGE}")),
        },
        Some("help" | "--help" | "-h") | None => {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Some(other) => Err(format!("unknown command '{other}'\n\n{USAGE}")),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("garden: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(words: &[&str]) -> Vec<String> {
        words.iter().map(|w| w.to_string()).collect()
    }

    #[test]
    fn backup_takes_a_folder_and_options_in_any_order() {
        let parsed = parse_backup(&args(&["--keep", "3", "/mnt/b", "--data-dir", "/a"])).unwrap();
        assert_eq!(parsed.dest, PathBuf::from("/mnt/b"));
        assert_eq!(parsed.data_dir, Some(PathBuf::from("/a")));
        assert_eq!(parsed.keep, 3);

        let plain = parse_backup(&args(&["/mnt/b"])).unwrap();
        assert_eq!(plain.keep, DEFAULT_KEEP);
        assert_eq!(plain.data_dir, None);
    }

    #[test]
    fn backup_refuses_what_it_does_not_understand() {
        assert!(parse_backup(&args(&[])).is_err());
        assert!(parse_backup(&args(&["/a", "/b"])).is_err());
        assert!(parse_backup(&args(&["/a", "--keep", "0"])).is_err());
        assert!(parse_backup(&args(&["/a", "--keep"])).is_err());
        assert!(parse_backup(&args(&["/a", "--force"])).is_err());
    }

    #[test]
    fn a_given_data_dir_is_used_as_it_is() {
        let dir = resolve_data_dir(Some(PathBuf::from("/somewhere"))).unwrap();
        assert_eq!(dir, PathBuf::from("/somewhere"));
    }
}
