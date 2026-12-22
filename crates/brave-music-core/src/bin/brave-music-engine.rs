use std::env;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::ExitCode;
use std::time::UNIX_EPOCH;

use brave_music_core::library::{DiskFileEntry, LibraryDocument};
use serde_json::{Value, json};

fn scan_downloads_dir(downloads_dir: &Path) -> Result<Vec<DiskFileEntry>, String> {
    if !downloads_dir.exists() {
        return Ok(Vec::new());
    }
    let read_dir = fs::read_dir(downloads_dir)
        .map_err(|err| format!("failed to read downloads directory {}: {err}", downloads_dir.display()))?;

    let mut entries = Vec::new();
    for item in read_dir {
        let entry = match item {
            Ok(v) => v,
            Err(_) => continue,
        };
        let metadata = match entry.metadata() {
            Ok(m) if m.is_file() => m,
            _ => continue,
        };
        let Some(filename) = entry.file_name().into_string().ok() else {
            continue;
        };
        let modified_unix_secs = metadata
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        entries.push(DiskFileEntry {
            filename,
            size_bytes: metadata.len(),
            modified_unix_secs,
        });
    }
    Ok(entries)
}

fn compute_total_size_bytes(doc: &LibraryDocument) -> u64 {
    doc.tracks
        .iter()
        .filter_map(|t| t.get("sizeBytes").and_then(Value::as_u64))
        .sum()
}

fn cmd_reconcile(db_path: &Path, downloads_dir: &Path) -> Result<Value, String> {
    let mut doc = LibraryDocument::load(db_path).map_err(|e| e.to_string())?;
    let disk_files = scan_downloads_dir(downloads_dir)?;
    let report = doc.reconcile_with_disk(&disk_files);
    if report.changed {
        doc.save_atomic(db_path).map_err(|e| e.to_string())?;
    }
    Ok(json!({
        "success": true,
        "changed": report.changed,
        "removedIds": report.removed_ids,
        "addedFilenames": report.added_filenames,
        "trackCount": doc.tracks.len(),
        "playlistCount": doc.playlists.len(),
        "totalSizeBytes": compute_total_size_bytes(&doc),
    }))
}

fn remove_managed_files(downloads_dir: &Path, filenames: &[String]) {
    for filename in filenames {
        if let Ok(resolved) = LibraryDocument::resolve_managed_file(downloads_dir, filename) {
            let _ = fs::remove_file(resolved);
        }
    }
}

fn cmd_delete_track(db_path: &Path, downloads_dir: &Path, track_id: &str) -> Result<Value, String> {
    let mut doc = LibraryDocument::load(db_path).map_err(|e| e.to_string())?;
    let id_val = Value::String(track_id.to_owned());
    let filename = doc.delete_track(&id_val).map_err(|e| e.to_string())?;
    doc.save_atomic(db_path).map_err(|e| e.to_string())?;
    if let Some(ref f) = filename {
        remove_managed_files(downloads_dir, std::slice::from_ref(f));
    }
    Ok(json!({
        "success": true,
        "deletedFilename": filename,
    }))
}

fn cmd_delete_tracks(db_path: &Path, downloads_dir: &Path) -> Result<Value, String> {
    let mut raw = String::new();
    std::io::stdin()
        .read_to_string(&mut raw)
        .map_err(|e| format!("failed to read trackIds from stdin: {e}"))?;
    let track_ids: Vec<Value> = serde_json::from_str(&raw)
        .map_err(|e| format!("invalid trackIds JSON array: {e}"))?;
    let mut doc = LibraryDocument::load(db_path).map_err(|e| e.to_string())?;
    let res = doc.delete_tracks(&track_ids).map_err(|e| e.to_string())?;
    doc.save_atomic(db_path).map_err(|e| e.to_string())?;
    remove_managed_files(downloads_dir, &res.filenames);
    Ok(json!({
        "success": true,
        "deletedCount": res.deleted_ids.len(),
        "deletedIds": res.deleted_ids,
    }))
}

fn cmd_delete_playlist(
    db_path: &Path,
    downloads_dir: &Path,
    name: &str,
    delete_files: bool,
) -> Result<Value, String> {
    let mut doc = LibraryDocument::load(db_path).map_err(|e| e.to_string())?;
    let filenames = doc
        .delete_playlist(name, delete_files)
        .map_err(|e| e.to_string())?;
    doc.save_atomic(db_path).map_err(|e| e.to_string())?;
    if delete_files {
        remove_managed_files(downloads_dir, &filenames);
    }
    Ok(json!({
        "success": true,
        "deletedFileCount": filenames.len(),
    }))
}

fn cmd_health() -> Value {
    json!({
        "success": true,
        "engine": "brave-music-engine",
        "version": env!("CARGO_PKG_VERSION"),
        "os": env::consts::OS,
        "arch": env::consts::ARCH,
    })
}

fn run(args: &[String]) -> Result<Value, String> {
    let Some(subcmd) = args.get(1).map(String::as_str) else {
        return Err("missing subcommand (reconcile|delete-track|delete-tracks|delete-playlist|health)".to_owned());
    };
    match subcmd {
        "health" => Ok(cmd_health()),
        "reconcile" => {
            let db_path = args.get(2).ok_or("usage: reconcile <db_path> <downloads_dir>")?;
            let dl_dir = args.get(3).ok_or("usage: reconcile <db_path> <downloads_dir>")?;
            cmd_reconcile(Path::new(db_path), Path::new(dl_dir))
        }
        "delete-track" => {
            let db_path = args.get(2).ok_or("usage: delete-track <db_path> <downloads_dir> <track_id>")?;
            let dl_dir = args.get(3).ok_or("usage: delete-track <db_path> <downloads_dir> <track_id>")?;
            let track_id = args.get(4).ok_or("usage: delete-track <db_path> <downloads_dir> <track_id>")?;
            cmd_delete_track(Path::new(db_path), Path::new(dl_dir), track_id)
        }
        "delete-tracks" => {
            let db_path = args.get(2).ok_or("usage: delete-tracks <db_path> <downloads_dir>")?;
            let dl_dir = args.get(3).ok_or("usage: delete-tracks <db_path> <downloads_dir>")?;
            cmd_delete_tracks(Path::new(db_path), Path::new(dl_dir))
        }
        "delete-playlist" => {
            let db_path = args.get(2).ok_or("usage: delete-playlist <db_path> <downloads_dir> <name> [delete_files]")?;
            let dl_dir = args.get(3).ok_or("usage: delete-playlist <db_path> <downloads_dir> <name> [delete_files]")?;
            let name = args.get(4).ok_or("usage: delete-playlist <db_path> <downloads_dir> <name> [delete_files]")?;
            let delete_files = args.get(5).map(|v| v == "1" || v == "true").unwrap_or(false);
            cmd_delete_playlist(Path::new(db_path), Path::new(dl_dir), name, delete_files)
        }
        other => Err(format!("unknown subcommand: {other}")),
    }
}

fn main() -> ExitCode {
    let args: Vec<String> = env::args().collect();
    match run(&args) {
        Ok(value) => {
            println!("{value}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            eprintln!("{}", json!({ "success": false, "error": message }));
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;

    #[test]
    fn reconcile_removes_deleted_disk_track_and_cleans_playlist() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path: PathBuf = dir.path().join("library.json");
        let dl_dir: PathBuf = dir.path().join("downloads");
        fs::create_dir_all(&dl_dir).expect("mkdir");
        fs::write(dl_dir.join("song-a.mp3"), b"12345").expect("write a");

        let mut doc = LibraryDocument::default();
        doc.add_track(json!({
            "id": "t1",
            "title": "Song A",
            "filename": "song-a.mp3",
            "playlist": "Favs"
        }));
        doc.add_track(json!({
            "id": "t2",
            "title": "Song B Deleted",
            "filename": "song-b.mp3",
            "playlist": "Favs"
        }));
        doc.create_playlist("Favs", None).expect("playlist");
        doc.add_track_to_playlist(&json!("t1"), "Favs").expect("add t1");
        doc.add_track_to_playlist(&json!("t2"), "Favs").expect("add t2");
        doc.save_atomic(&db_path).expect("save");

        let report = cmd_reconcile(&db_path, &dl_dir).expect("reconcile");
        assert_eq!(report["changed"], Value::Bool(true));
        assert_eq!(report["trackCount"], Value::from(1));
        let updated = LibraryDocument::load(&db_path).expect("reload");
        assert_eq!(updated.tracks.len(), 1);
        assert_eq!(updated.playlists["Favs"], json!(["t1"]));
    }
}
