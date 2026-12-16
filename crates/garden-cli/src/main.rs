//! `garden`: work on a Garden archive from the command line.
//!
//! ```text
//! garden backup  <folder> [--data-dir <dir>] [--keep <n>]
//! garden check   <folder> [--database <copy>]
//! garden restore <folder> [--data-dir <dir>] [--database <copy>]
//! ```
//!
//! `backup` can run while the app is open, and from a timer when it is
//! not. `check` only reads. `restore` writes an archive where there is none.

use std::path::PathBuf;
use std::process::ExitCode;

use garden_db::sqlite::{
    backup, check_backup, restore, BackupCheck, SqliteDatabase, BACKUP_DATABASE_DIR,
    BACKUP_MEDIA_DIR, DEFAULT_KEEP,
};

/// The folder the app keeps its archive in, under the data directory.
const APP_DIRNAME: &str = "com.garden.app";
const DATABASE_FILENAME: &str = "garden.db";
const MEDIA_DIRNAME: &str = "media";

const USAGE: &str = "\
garden: work on a Garden archive from the command line

Usage:
  garden backup  <folder> [--data-dir <dir>] [--keep <n>]
  garden check   <folder> [--database <copy>]
  garden restore <folder> [--data-dir <dir>] [--database <copy>]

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

check
  Reads the backup in <folder> and says whether it is whole: that the copy
  of the database is sound, that every media file its blocks point to is
  there, and that it holds what manifest.json says. Nothing is changed.
  Exits with an error if something is missing.

  --database <copy>  Read this copy of the database and not the newest: a
                     path, or the name of a file in <folder>/database.

restore
  Makes an archive from the backup in <folder>: the newest copy of the
  database becomes garden.db, and the media files are copied beside it.
  It refuses if there is an archive there already; move that away first.
  Close the app before restoring. The backup is not changed.

  --data-dir <dir>   Where to make the archive. Otherwise $GARDEN_DATA_DIR,
                     or the folder the app uses.
  --database <copy>  Restore this copy of the database and not the newest.

A backup is plain files, so it can also be restored by hand: copy a
database/garden-*.db to garden.db in the archive's folder and media/
beside it.";

/// What a command was given.
#[derive(Debug, Default, PartialEq)]
struct Args {
    folder: PathBuf,
    data_dir: Option<PathBuf>,
    database: Option<PathBuf>,
    keep: usize,
}

/// Read a command's arguments: one folder, and those of `options` that
/// the command takes.
fn parse(command: &str, options: &[&str], args: &[String]) -> Result<Args, String> {
    let mut folder = None;
    let mut parsed = Args {
        keep: DEFAULT_KEEP,
        ..Args::default()
    };
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        match arg.as_str() {
            flag if flag.starts_with('-') && !options.contains(&flag) => {
                return Err(format!("{command} has no option '{flag}'"));
            }
            "--data-dir" => {
                let value = rest.next().ok_or("--data-dir needs a folder")?;
                parsed.data_dir = Some(PathBuf::from(value));
            }
            "--database" => {
                let value = rest.next().ok_or("--database needs a file")?;
                parsed.database = Some(PathBuf::from(value));
            }
            "--keep" => {
                let value = rest.next().ok_or("--keep needs a number")?;
                parsed.keep =
                    value.parse().ok().filter(|n| *n >= 1).ok_or_else(|| {
                        format!("--keep needs a number of 1 or more, not '{value}'")
                    })?;
            }
            given if folder.is_none() => folder = Some(PathBuf::from(given)),
            extra => return Err(format!("unexpected '{extra}'")),
        }
    }
    parsed.folder = folder.ok_or_else(|| format!("{command} needs a backup folder"))?;
    Ok(parsed)
}

fn parse_backup(args: &[String]) -> Result<Args, String> {
    parse("backup", &["--data-dir", "--keep"], args)
}

fn parse_check(args: &[String]) -> Result<Args, String> {
    parse("check", &["--database"], args)
}

fn parse_restore(args: &[String]) -> Result<Args, String> {
    parse("restore", &["--data-dir", "--database"], args)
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

async fn run_backup(args: Args) -> Result<(), String> {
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
        &args.folder,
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
        args.folder.join(BACKUP_MEDIA_DIR).display()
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
            args.folder.join(BACKUP_DATABASE_DIR).display()
        );
    }
    Ok(())
}

/// Say what a backup was found to hold. Returns whether it is whole.
fn print_check(check: &BackupCheck) -> bool {
    println!("database  {}", check.database.display());
    println!(
        "holds     {} blocks in {} channels, schema {}",
        check.blocks,
        check.channels,
        check
            .schema_version
            .map_or("none".to_string(), |v| v.to_string())
    );
    println!(
        "media     {} of {} files the blocks point to are there",
        check.media_referenced - check.media_missing.len(),
        check.media_referenced
    );
    for missing in &check.media_missing {
        println!("missing   {missing}");
    }
    for differs in &check.manifest_differs {
        println!("manifest  {differs}");
    }
    if !check.has_manifest {
        println!("manifest  none; the copy of the database was read on its own");
    }
    if check.needs_newer_garden() {
        println!(
            "note      this copy needs a later Garden to open it (this one knows schema {})",
            check.known_schema
        );
    }
    check.is_whole()
}

async fn run_check(args: Args) -> Result<(), String> {
    let check = check_backup(&args.folder, args.database.as_deref())
        .await
        .map_err(|e| format!("could not read the backup: {e}"))?;
    if print_check(&check) {
        println!("whole     yes");
        Ok(())
    } else {
        Err("the backup is not whole".to_string())
    }
}

async fn run_restore(args: Args) -> Result<(), String> {
    let data_dir = resolve_data_dir(args.data_dir)?;
    let report = restore(
        &args.folder,
        args.database.as_deref(),
        &data_dir.join(DATABASE_FILENAME),
        &data_dir.join(MEDIA_DIRNAME),
    )
    .await
    .map_err(|e| format!("restore failed: {e}"))?;

    let whole = print_check(&report.check);
    println!(
        "restored  {} with {} media files ({}) copied, {} already there",
        data_dir.join(DATABASE_FILENAME).display(),
        report.media_copied,
        megabytes(report.media_bytes),
        report.media_present
    );
    if !whole {
        println!("          the backup was not whole; what it had is restored");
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
        Some("check") => match parse_check(&args[1..]) {
            Ok(parsed) => run_check(parsed).await,
            Err(e) => Err(format!("{e}\n\n{USAGE}")),
        },
        Some("restore") => match parse_restore(&args[1..]) {
            Ok(parsed) => run_restore(parsed).await,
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
        assert_eq!(parsed.folder, PathBuf::from("/mnt/b"));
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
    fn each_command_takes_only_its_own_options() {
        let check = parse_check(&args(&["/b", "--database", "garden-1.db"])).unwrap();
        assert_eq!(check.database, Some(PathBuf::from("garden-1.db")));
        assert!(parse_check(&args(&["/b", "--data-dir", "/a"])).is_err());
        assert!(parse_check(&args(&["/b", "--keep", "2"])).is_err());

        let restore = parse_restore(&args(&["/b", "--data-dir", "/a"])).unwrap();
        assert_eq!(restore.data_dir, Some(PathBuf::from("/a")));
        assert!(parse_restore(&args(&["/b", "--keep", "2"])).is_err());
        assert!(parse_restore(&args(&[])).is_err());
        assert!(parse_backup(&args(&["/b", "--database", "x"])).is_err());
    }

    #[test]
    fn a_given_data_dir_is_used_as_it_is() {
        let dir = resolve_data_dir(Some(PathBuf::from("/somewhere"))).unwrap();
        assert_eq!(dir, PathBuf::from("/somewhere"));
    }
}
