use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// The compatible portion of the current `library.json` document.
///
/// Track objects and playlist values remain JSON values for now so fields from
/// older/newer app versions survive a Rust round trip without being discarded.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LibraryDocument {
    #[serde(default)]
    pub tracks: Vec<Value>,
    #[serde(default)]
    pub playlists: Map<String, Value>,
    #[serde(default, rename = "playlistCovers")]
    pub playlist_covers: Map<String, Value>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Default for LibraryDocument {
    fn default() -> Self {
        Self {
            tracks: Vec::new(),
            playlists: Map::new(),
            playlist_covers: Map::new(),
            extra: Map::new(),
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum LibraryError {
    #[error("failed to read library file {path}: {source}")]
    Read {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("library file is not valid JSON: {0}")]
    InvalidJson(#[from] serde_json::Error),
    #[error("library root must be a JSON object")]
    InvalidRoot,
    #[error("failed to serialize library: {0}")]
    Serialize(#[source] serde_json::Error),
    #[error("failed to create temporary library file beside {path}: {source}")]
    CreateTemp {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("failed to write temporary library file: {0}")]
    WriteTemp(#[source] std::io::Error),
    #[error("failed to atomically replace library file {path}: {source}")]
    Persist {
        path: String,
        #[source]
        source: std::io::Error,
    },
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum LibraryOperationError {
    #[error("playlist name cannot be empty")]
    EmptyPlaylistName,
    #[error("playlist was not found")]
    PlaylistNotFound,
    #[error("playlist data is not an array")]
    InvalidPlaylistData,
    #[error("track was not found")]
    TrackNotFound,
    #[error("built-in track is protected and cannot be deleted")]
    BuiltInTrackProtected,
    #[error("no track IDs were provided")]
    NoTrackIds,
    #[error("track ID cannot be empty")]
    InvalidTrackId,
}

#[derive(Debug, thiserror::Error)]
pub enum ManagedPathError {
    #[error("managed filename must be a single relative filename")]
    InvalidFilename,
    #[error("managed file does not exist: {0}")]
    Missing(#[source] std::io::Error),
    #[error("managed path resolves outside the downloads directory")]
    OutsideDownloads,
    #[error("managed path is not a regular file")]
    NotAFile,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PlaylistSnapshot {
    pub name: String,
    pub tracks: Value,
    pub cover: Option<Value>,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct DeleteTracksResult {
    pub deleted_ids: Vec<Value>,
    /// Filenames for the platform adapter to delete only after the updated
    /// library document has been saved successfully.
    pub filenames: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiskFileEntry {
    pub filename: String,
    pub size_bytes: u64,
    pub modified_unix_secs: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ReconcileReport {
    pub changed: bool,
    pub removed_ids: Vec<Value>,
    pub added_filenames: Vec<String>,
}

const SUPPORTED_MEDIA_EXTENSIONS: &[&str] = &[
    "mp3", "m4a", "flac", "wav", "ogg", "opus", "aac", "mp4", "m4v", "webm", "mkv",
];

fn is_supported_disk_media(filename: &str) -> bool {
    let lower = filename.to_ascii_lowercase();
    if lower.is_empty()
        || lower.starts_with('.')
        || lower.ends_with(".part")
        || lower.ends_with(".ytdl")
        || lower.ends_with(".tmp")
        || lower.ends_with(".temp")
        || lower.contains(".tagged.")
    {
        return false;
    }
    let ext = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    SUPPORTED_MEDIA_EXTENSIONS.contains(&ext.as_str())
}

fn stable_disk_hash(input: &str) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in input.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

fn strip_trailing_yt_id(stem: &str) -> &str {
    let trimmed = stem.trim();
    if let Some(open) = trimmed.rfind(" [") {
        if trimmed.ends_with(']') {
            let inner = &trimmed[open + 2..trimmed.len() - 1];
            let valid_len = (6..=16).contains(&inner.len());
            let valid_chars = inner
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
            if valid_len && valid_chars {
                return trimmed[..open].trim();
            }
        }
    }
    trimmed
}

fn parse_disk_track_title_artist(filename: &str) -> (String, String, String) {
    let path = Path::new(filename);
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_uppercase())
        .unwrap_or_else(|| "MP3".to_owned());
    let raw_stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename)
        .replace('_', " ");
    let cleaned = strip_trailing_yt_id(&raw_stem);
    if let Some((artist, title)) = cleaned.split_once(" - ") {
        let a = artist.trim();
        let t = title.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_owned(), a.to_owned(), ext);
        }
    }
    let final_title = if cleaned.is_empty() {
        filename.to_owned()
    } else {
        cleaned.to_owned()
    };
    (final_title, "Local File".to_owned(), ext)
}

impl LibraryDocument {
    /// Read an explicitly supplied library path. A missing file means a new,
    /// empty library; malformed files return an error and are never replaced.
    pub fn load(path: &Path) -> Result<Self, LibraryError> {
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                return Ok(Self::default());
            }
            Err(source) => {
                return Err(LibraryError::Read {
                    path: path.display().to_string(),
                    source,
                });
            }
        };

        Self::from_json_bytes(&bytes)
    }

    /// Parse one captured `library.json` byte snapshot. Importers can use this
    /// to ensure that the verified backup and imported document describe the
    /// same source revision even if the legacy app is still running.
    pub fn from_json_bytes(bytes: &[u8]) -> Result<Self, LibraryError> {
        let value: Value = serde_json::from_slice(bytes)?;
        let object = value.as_object().ok_or(LibraryError::InvalidRoot)?;
        let mut document: Self = serde_json::from_value(Value::Object(object.clone()))?;
        document.normalize_legacy_relationships();
        Ok(document)
    }

    /// Normalize two legacy invariants in memory. This does not write to disk.
    pub fn normalize_legacy_relationships(&mut self) {
        let built_in_ids: Vec<Value> = self
            .tracks
            .iter()
            .filter(|track| Self::is_built_in_track(track))
            .filter_map(|track| track.get("id").cloned())
            .collect();

        if !built_in_ids.is_empty() {
            for playlist in self.playlists.values_mut() {
                if let Some(track_ids) = playlist.as_array_mut() {
                    track_ids.retain(|id| !built_in_ids.iter().any(|built_in| built_in == id));
                }
            }
        }

        for track in &mut self.tracks {
            let Some(playlist_name) = track.get("playlist").and_then(Value::as_str) else {
                continue;
            };
            let playlist_name = playlist_name.to_owned();
            if self.playlists.contains_key(&playlist_name) {
                continue;
            }

            if track.get("album").and_then(Value::as_str) == Some(&playlist_name) {
                track["album"] = Value::String("Single".to_owned());
            }
            if let Some(track_object) = track.as_object_mut() {
                track_object.remove("playlist");
            }
        }
    }

    /// Resolve an existing managed download without allowing traversal,
    /// nested paths, absolute paths, or symlinks that escape the download root.
    pub fn resolve_managed_file(
        downloads_dir: &Path,
        filename: &str,
    ) -> Result<PathBuf, ManagedPathError> {
        let relative = Path::new(filename);
        let mut components = relative.components();
        if filename.is_empty()
            || filename.contains('/')
            || filename.contains('\\')
            || !matches!(components.next(), Some(Component::Normal(_)))
            || components.next().is_some()
        {
            return Err(ManagedPathError::InvalidFilename);
        }

        let root = downloads_dir
            .canonicalize()
            .map_err(ManagedPathError::Missing)?;
        let candidate = root.join(relative);
        let resolved = candidate
            .canonicalize()
            .map_err(ManagedPathError::Missing)?;
        if !resolved.starts_with(&root) || resolved.parent() != Some(root.as_path()) {
            return Err(ManagedPathError::OutsideDownloads);
        }
        if !resolved.is_file() {
            return Err(ManagedPathError::NotAFile);
        }
        Ok(resolved)
    }

    /// Create a playlist in memory. The caller decides when to persist.
    pub fn create_playlist(
        &mut self,
        name: &str,
        cover: Option<Value>,
    ) -> Result<PlaylistSnapshot, LibraryOperationError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(LibraryOperationError::EmptyPlaylistName);
        }

        self.playlists
            .entry(name.to_owned())
            .or_insert_with(|| Value::Array(Vec::new()));

        if let Some(cover) = cover {
            let should_set_cover = self
                .playlist_covers
                .get(name)
                .and_then(Value::as_str)
                .is_none_or(|existing| existing.starts_with("linear-gradient"));
            if should_set_cover {
                self.playlist_covers.insert(name.to_owned(), cover);
            }
        }

        let tracks = self
            .playlists
            .get(name)
            .ok_or(LibraryOperationError::InvalidPlaylistData)?;
        if !tracks.is_array() {
            return Err(LibraryOperationError::InvalidPlaylistData);
        }

        Ok(PlaylistSnapshot {
            name: name.to_owned(),
            tracks: tracks.clone(),
            cover: self.playlist_covers.get(name).cloned(),
        })
    }

    /// Set a playlist cover, creating an empty playlist if needed.
    pub fn set_playlist_cover(
        &mut self,
        name: &str,
        cover: Value,
    ) -> Result<(), LibraryOperationError> {
        let name = name.trim();
        if name.is_empty() {
            return Err(LibraryOperationError::EmptyPlaylistName);
        }
        self.playlists
            .entry(name.to_owned())
            .or_insert_with(|| Value::Array(Vec::new()));
        self.playlist_covers.insert(name.to_owned(), cover);
        Ok(())
    }

    /// Add a track ID once. Built-in tracks cannot be added to custom lists.
    pub fn add_track_to_playlist(
        &mut self,
        track_id: &Value,
        playlist_name: &str,
    ) -> Result<bool, LibraryOperationError> {
        if playlist_name.is_empty() {
            return Err(LibraryOperationError::EmptyPlaylistName);
        }
        if track_id.is_null() {
            return Err(LibraryOperationError::InvalidTrackId);
        }
        if self
            .tracks
            .iter()
            .any(|track| track.get("id") == Some(track_id) && Self::is_built_in_track(track))
        {
            return Ok(false);
        }

        let playlist = self
            .playlists
            .entry(playlist_name.to_owned())
            .or_insert_with(|| Value::Array(Vec::new()));
        let track_ids = playlist
            .as_array_mut()
            .ok_or(LibraryOperationError::InvalidPlaylistData)?;
        if track_ids.iter().any(|existing| existing == track_id) {
            return Ok(false);
        }
        track_ids.push(track_id.clone());
        Ok(true)
    }

    /// Remove a track ID and clear its matching track-to-playlist metadata.
    pub fn remove_track_from_playlist(
        &mut self,
        track_id: &Value,
        playlist_name: &str,
    ) -> Result<(), LibraryOperationError> {
        let playlist = self
            .playlists
            .get_mut(playlist_name)
            .ok_or(LibraryOperationError::PlaylistNotFound)?;
        let track_ids = playlist
            .as_array_mut()
            .ok_or(LibraryOperationError::InvalidPlaylistData)?;
        track_ids.retain(|existing| existing != track_id);

        if let Some(track) = self
            .tracks
            .iter_mut()
            .find(|track| track.get("id") == Some(track_id))
        {
            let matches_playlist =
                track.get("playlist").and_then(Value::as_str) == Some(playlist_name);
            if matches_playlist && let Some(object) = track.as_object_mut() {
                object.remove("playlist");
            }
            let matches_album = track.get("album").and_then(Value::as_str) == Some(playlist_name);
            if matches_album {
                track["album"] = Value::String("Single".to_owned());
            }
        }
        Ok(())
    }

    /// Remove a track from the document and return its optional filename.
    /// This method never deletes a file; the platform adapter must first save
    /// the returned document, then apply the returned file effect safely.
    pub fn delete_track(
        &mut self,
        track_id: &Value,
    ) -> Result<Option<String>, LibraryOperationError> {
        let index = self
            .tracks
            .iter()
            .position(|track| track.get("id") == Some(track_id))
            .ok_or(LibraryOperationError::TrackNotFound)?;
        if Self::is_built_in_track(&self.tracks[index]) {
            return Err(LibraryOperationError::BuiltInTrackProtected);
        }

        let removed = self.tracks.remove(index);
        let filename = removed
            .get("filename")
            .and_then(Value::as_str)
            .map(str::to_owned);
        for playlist in self.playlists.values_mut() {
            if let Some(track_ids) = playlist.as_array_mut() {
                track_ids.retain(|id| id != track_id);
            }
        }
        Ok(filename)
    }

    /// Add or update a track, deduplicating by exact filename or ID so
    /// re-downloads preserve playlist memberships and stay at index 0.
    pub fn add_track(&mut self, mut track: Value) {
        let incoming_filename = track
            .get("filename")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let incoming_id = track.get("id").cloned();

        let existing_idx = self.tracks.iter().position(|existing| {
            if Self::is_built_in_track(existing) {
                return false;
            }
            if let Some(ref fname) = incoming_filename {
                if existing.get("filename").and_then(Value::as_str) == Some(fname.as_str()) {
                    return true;
                }
            }
            if let Some(ref id) = incoming_id {
                if !id.is_null() && existing.get("id") == Some(id) {
                    return true;
                }
            }
            false
        });

        if let Some(idx) = existing_idx {
            let mut merged = self.tracks.remove(idx);
            let preserved_id = merged.get("id").cloned();
            if let (Some(dst), Some(src)) = (merged.as_object_mut(), track.as_object_mut()) {
                for (k, v) in std::mem::take(src) {
                    if k == "id" {
                        continue;
                    }
                    // Avoid wiping an existing playlist or cover with null/empty when updating metadata
                    if (k == "playlist" && v.is_null())
                        || (k == "thumbnail" && v.as_str() == Some(""))
                    {
                        if dst.contains_key(&k) && !dst[&k].is_null() {
                            continue;
                        }
                    }
                    dst.insert(k, v);
                }
                if let Some(pid) = preserved_id {
                    dst.insert("id".to_owned(), pid);
                }
                self.tracks.insert(0, merged);
                return;
            }
        }

        self.tracks.insert(0, track);
    }

    /// Reconcile `library.json` against the files currently present on disk in
    /// the downloads folder. Removes missing tracks (and cleans playlist refs),
    /// updates changed file sizes, deduplicates duplicate filename records, and
    /// indexes untracked media files dropped into the folder externally.
    pub fn reconcile_with_disk(&mut self, disk_files: &[DiskFileEntry]) -> ReconcileReport {
        use std::collections::{HashMap, HashSet};

        let mut report = ReconcileReport::default();
        let disk_map: HashMap<&str, &DiskFileEntry> = disk_files
            .iter()
            .filter(|e| is_supported_disk_media(&e.filename))
            .map(|e| (e.filename.as_str(), e))
            .collect();

        let mut seen_filenames: HashSet<String> = HashSet::new();
        let mut retained = Vec::with_capacity(self.tracks.len());
        let mut removed_set: Vec<Value> = Vec::new();

        for mut track in self.tracks.drain(..) {
            if Self::is_built_in_track(&track) {
                if let Some(fname) = track.get("filename").and_then(Value::as_str) {
                    seen_filenames.insert(fname.to_owned());
                }
                retained.push(track);
                continue;
            }

            let Some(fname) = track
                .get("filename")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
            else {
                if let Some(id) = track.get("id").cloned() {
                    removed_set.push(id);
                }
                report.changed = true;
                continue;
            };

            let Some(disk_entry) = disk_map.get(fname.as_str()) else {
                if let Some(id) = track.get("id").cloned() {
                    removed_set.push(id);
                }
                report.changed = true;
                continue;
            };

            if !seen_filenames.insert(fname.clone()) {
                if let Some(id) = track.get("id").cloned() {
                    // Only treat as removed if another surviving track doesn't share the same ID
                    if !retained.iter().any(|r| r.get("id") == Some(&id)) {
                        removed_set.push(id);
                    }
                }
                report.changed = true;
                continue;
            }

            let current_size = track.get("sizeBytes").and_then(Value::as_u64);
            if current_size != Some(disk_entry.size_bytes) {
                if let Some(obj) = track.as_object_mut() {
                    obj.insert("sizeBytes".to_owned(), Value::from(disk_entry.size_bytes));
                    report.changed = true;
                }
            }

            retained.push(track);
        }

        self.tracks = retained;

        if !removed_set.is_empty() {
            for playlist in self.playlists.values_mut() {
                if let Some(arr) = playlist.as_array_mut() {
                    let before = arr.len();
                    arr.retain(|id| !removed_set.iter().any(|r| r == id));
                    if arr.len() != before {
                        report.changed = true;
                    }
                }
            }
            report.removed_ids = removed_set;
        }

        let mut new_entries: Vec<&DiskFileEntry> = disk_map
            .values()
            .copied()
            .filter(|e| !seen_filenames.contains(&e.filename))
            .collect();
        new_entries.sort_by(|a, b| {
            b.modified_unix_secs
                .cmp(&a.modified_unix_secs)
                .then_with(|| a.filename.cmp(&b.filename))
        });

        for entry in new_entries {
            let (title, artist, format) = parse_disk_track_title_artist(&entry.filename);
            let hash = stable_disk_hash(&entry.filename);
            let id = format!("disk_{hash:016x}");
            let added_at = entry.modified_unix_secs.to_string();
            let new_track = serde_json::json!({
                "id": id,
                "originalId": title,
                "title": title,
                "artist": artist,
                "album": "Local Files",
                "duration": 0,
                "thumbnail": "",
                "filename": entry.filename,
                "format": format,
                "source": "local",
                "sizeBytes": entry.size_bytes,
                "addedAt": added_at,
                "playlist": Value::Null
            });
            self.tracks.insert(0, new_track);
            report.added_filenames.push(entry.filename.clone());
            report.changed = true;
        }

        let before_norm = serde_json::to_vec(&self.playlists).ok();
        let before_tracks = serde_json::to_vec(&self.tracks).ok();
        self.normalize_legacy_relationships();
        if before_norm != serde_json::to_vec(&self.playlists).ok()
            || before_tracks != serde_json::to_vec(&self.tracks).ok()
        {
            report.changed = true;
        }

        report
    }

    /// Delete a set of tracks in memory, protecting built-in tracks and
    /// returning file effects for the platform adapter to apply after save.
    pub fn delete_tracks(
        &mut self,
        track_ids: &[Value],
    ) -> Result<DeleteTracksResult, LibraryOperationError> {
        if track_ids.is_empty() {
            return Err(LibraryOperationError::NoTrackIds);
        }

        let mut result = DeleteTracksResult::default();
        for track_id in track_ids {
            let Some(track) = self
                .tracks
                .iter()
                .find(|track| track.get("id") == Some(track_id))
            else {
                continue;
            };
            if Self::is_built_in_track(track) {
                continue;
            }
            if let Some(filename) = self.delete_track(track_id)? {
                result.filenames.push(filename);
            }
            result.deleted_ids.push(track_id.clone());
        }
        Ok(result)
    }

    /// Remove a playlist and return files to delete if requested. Built-in
    /// tracks remain protected even when deleting all playlist files.
    pub fn delete_playlist(
        &mut self,
        name: &str,
        delete_files: bool,
    ) -> Result<Vec<String>, LibraryOperationError> {
        let track_ids = if let Some(playlist) = self.playlists.get(name) {
            playlist
                .as_array()
                .ok_or(LibraryOperationError::InvalidPlaylistData)?
                .clone()
        } else if self.playlist_covers.contains_key(name)
            || self
                .tracks
                .iter()
                .any(|t| t.get("playlist").and_then(Value::as_str) == Some(name))
        {
            Vec::new()
        } else {
            return Err(LibraryOperationError::PlaylistNotFound);
        };
        let mut filenames = Vec::new();

        if delete_files && !track_ids.is_empty() {
            let result = self.delete_tracks(&track_ids)?;
            filenames = result.filenames;
        } else {
            for track in &mut self.tracks {
                if track.get("playlist").and_then(Value::as_str) == Some(name)
                    && let Some(object) = track.as_object_mut()
                {
                    object.remove("playlist");
                }
                if track.get("album").and_then(Value::as_str) == Some(name)
                    || track.get("album").and_then(Value::as_str) == Some("Downloaded Playlist")
                {
                    track["album"] = Value::String("Single".to_owned());
                }
            }
        }

        self.playlists.remove(name);
        self.playlist_covers.remove(name);
        self.normalize_legacy_relationships();
        Ok(filenames)
    }

    /// Persist only when explicitly called. The temporary file is created in
    /// the destination directory so replacement stays on the same filesystem.
    pub fn save_atomic(&self, path: &Path) -> Result<(), LibraryError> {
        let bytes = serde_json::to_vec_pretty(self).map_err(LibraryError::Serialize)?;
        let parent = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|source| LibraryError::CreateTemp {
            path: path.display().to_string(),
            source,
        })?;

        let mut temporary =
            tempfile::NamedTempFile::new_in(parent).map_err(|source| LibraryError::CreateTemp {
                path: path.display().to_string(),
                source,
            })?;
        temporary
            .write_all(&bytes)
            .map_err(LibraryError::WriteTemp)?;
        temporary
            .as_file()
            .sync_all()
            .map_err(LibraryError::WriteTemp)?;
        temporary
            .persist(path)
            .map_err(|error| LibraryError::Persist {
                path: path.display().to_string(),
                source: error.error,
            })?;
        Ok(())
    }

    /// Persist a new library atomically without replacing a file created by
    /// another process after the caller's initial existence check.
    pub fn save_new_atomic(&self, path: &Path) -> Result<(), LibraryError> {
        let bytes = serde_json::to_vec_pretty(self).map_err(LibraryError::Serialize)?;
        let parent = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(parent).map_err(|source| LibraryError::CreateTemp {
            path: path.display().to_string(),
            source,
        })?;

        let mut temporary =
            tempfile::NamedTempFile::new_in(parent).map_err(|source| LibraryError::CreateTemp {
                path: path.display().to_string(),
                source,
            })?;
        temporary
            .write_all(&bytes)
            .map_err(LibraryError::WriteTemp)?;
        temporary
            .as_file()
            .sync_all()
            .map_err(LibraryError::WriteTemp)?;
        temporary
            .persist_noclobber(path)
            .map_err(|error| LibraryError::Persist {
                path: path.display().to_string(),
                source: error.error,
            })?;
        Ok(())
    }

    fn is_built_in_track(track: &Value) -> bool {
        if track.get("isBuiltIn").and_then(Value::as_bool) == Some(true) {
            return true;
        }
        track
            .get("title")
            .and_then(Value::as_str)
            .is_some_and(|title| title.to_lowercase().contains("never gonna give you up"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_library_is_empty_without_creating_a_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("library.json");

        let library = LibraryDocument::load(&path).unwrap();

        assert!(library.tracks.is_empty());
        assert!(library.playlists.is_empty());
        assert!(!path.exists());
    }

    #[test]
    fn malformed_library_is_reported_and_left_untouched() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("library.json");
        fs::write(&path, b"{broken").unwrap();

        assert!(matches!(
            LibraryDocument::load(&path),
            Err(LibraryError::InvalidJson(_))
        ));
        assert_eq!(fs::read(&path).unwrap(), b"{broken");
    }

    #[test]
    fn parse_snapshot_and_create_only_save_do_not_replace_existing_data() {
        let document = LibraryDocument::from_json_bytes(
            br#"{"tracks":[{"id":"snapshot"}],"playlists":{},"custom":42}"#,
        )
        .unwrap();
        assert_eq!(document.tracks[0]["id"], "snapshot");
        assert_eq!(document.extra.get("custom"), Some(&Value::from(42)));

        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("library.json");
        fs::write(&path, b"existing data").unwrap();
        assert!(document.save_new_atomic(&path).is_err());
        assert_eq!(fs::read(path).unwrap(), b"existing data");
    }

    #[test]
    fn normalization_removes_builtin_references_and_repairs_stale_playlist_names() {
        let json = r#"{
          "tracks": [
            {"id":"builtin","title":"Never Gonna Give You Up"},
            {"id":"normal","title":"Song","playlist":"Deleted","album":"Deleted"}
          ],
          "playlists": {"Mix":["builtin","normal"]},
          "playlistCovers": {}
        }"#;
        let library: Value = serde_json::from_str(json).unwrap();
        let mut library: LibraryDocument = serde_json::from_value(library).unwrap();

        library.normalize_legacy_relationships();

        assert_eq!(library.playlists["Mix"], serde_json::json!(["normal"]));
        assert_eq!(library.tracks[1]["album"], "Single");
        assert!(library.tracks[1].get("playlist").is_none());
    }

    #[test]
    fn round_trip_preserves_unknown_document_and_track_fields() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("library.json");
        let json = r#"{
          "futureRootField":{"enabled":true},
          "tracks":[{"id":"t1","title":"Song","futureTrackField":17}],
          "playlists":{"Road Trip":["t1"]},
          "playlistCovers":{"Road Trip":"cover.png"}
        }"#;
        fs::write(&path, json).unwrap();

        let library = LibraryDocument::load(&path).unwrap();
        library.save_atomic(&path).unwrap();
        let saved: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();

        assert_eq!(saved["futureRootField"]["enabled"], true);
        assert_eq!(saved["tracks"][0]["futureTrackField"], 17);
        assert_eq!(saved["playlists"]["Road Trip"][0], "t1");
        assert_eq!(saved["playlistCovers"]["Road Trip"], "cover.png");
    }

    #[test]
    fn playlist_create_and_add_are_idempotent_and_protect_builtin_tracks() {
        let mut library = LibraryDocument {
            tracks: vec![
                serde_json::json!({"id":"builtin","title":"Never Gonna Give You Up"}),
                serde_json::json!({"id":"song","title":"Song"}),
            ],
            ..LibraryDocument::default()
        };

        let snapshot = library
            .create_playlist("  Favorites  ", Some(Value::String("cover.png".into())))
            .unwrap();
        assert_eq!(snapshot.name, "Favorites");
        assert_eq!(snapshot.tracks, serde_json::json!([]));
        assert_eq!(snapshot.cover, Some(Value::String("cover.png".into())));
        assert!(
            !library
                .add_track_to_playlist(&serde_json::json!("builtin"), "Favorites")
                .unwrap()
        );
        assert!(
            library
                .add_track_to_playlist(&serde_json::json!("song"), "Favorites")
                .unwrap()
        );
        assert!(
            !library
                .add_track_to_playlist(&serde_json::json!("song"), "Favorites")
                .unwrap()
        );
        assert_eq!(library.playlists["Favorites"], serde_json::json!(["song"]));
    }

    #[test]
    fn removing_track_from_playlist_clears_matching_metadata() {
        let mut library: LibraryDocument = serde_json::from_value(serde_json::json!({
            "tracks":[{"id":"song","playlist":"Mix","album":"Mix"}],
            "playlists":{"Mix":["song"]}
        }))
        .unwrap();

        library
            .remove_track_from_playlist(&serde_json::json!("song"), "Mix")
            .unwrap();

        assert_eq!(library.playlists["Mix"], serde_json::json!([]));
        assert!(library.tracks[0].get("playlist").is_none());
        assert_eq!(library.tracks[0]["album"], "Single");
    }

    #[test]
    fn delete_track_returns_file_effect_without_deleting_file_and_protects_builtin() {
        let directory = tempfile::tempdir().unwrap();
        let audio_file = directory.path().join("song.m4a");
        fs::write(&audio_file, b"audio").unwrap();
        let mut library: LibraryDocument = serde_json::from_value(serde_json::json!({
            "tracks":[
                {"id":"builtin","title":"Never Gonna Give You Up"},
                {"id":"song","title":"Song","filename":"song.m4a"}
            ],
            "playlists":{"Mix":["builtin","song"]}
        }))
        .unwrap();

        assert_eq!(
            library.delete_track(&serde_json::json!("builtin")),
            Err(LibraryOperationError::BuiltInTrackProtected)
        );
        let filename = library.delete_track(&serde_json::json!("song")).unwrap();

        assert_eq!(filename.as_deref(), Some("song.m4a"));
        assert!(audio_file.exists());
        assert_eq!(library.playlists["Mix"], serde_json::json!(["builtin"]));
    }

    #[test]
    fn bulk_delete_skips_builtin_tracks_and_returns_deleted_ids_and_files() {
        let mut library: LibraryDocument = serde_json::from_value(serde_json::json!({
            "tracks":[
                {"id":"builtin","title":"Never Gonna Give You Up"},
                {"id":"song","filename":"song.m4a"}
            ],
            "playlists":{"Mix":["builtin","song"]}
        }))
        .unwrap();

        let result = library
            .delete_tracks(&[
                serde_json::json!("builtin"),
                serde_json::json!("song"),
                serde_json::json!("missing"),
            ])
            .unwrap();

        assert_eq!(result.deleted_ids, vec![serde_json::json!("song")]);
        assert_eq!(result.filenames, vec!["song.m4a"]);
        assert_eq!(library.tracks.len(), 1);
        assert_eq!(library.playlists["Mix"], serde_json::json!(["builtin"]));
    }

    #[test]
    fn deleting_playlist_without_files_preserves_tracks_and_cleans_references() {
        let mut library: LibraryDocument = serde_json::from_value(serde_json::json!({
            "tracks":[{"id":"song","playlist":"Mix","album":"Mix"}],
            "playlists":{"Mix":["song"]},
            "playlistCovers":{"Mix":"cover.png"}
        }))
        .unwrap();

        let filenames = library.delete_playlist("Mix", false).unwrap();

        assert!(filenames.is_empty());
        assert_eq!(library.tracks.len(), 1);
        assert!(library.tracks[0].get("playlist").is_none());
        assert_eq!(library.tracks[0]["album"], "Single");
        assert!(!library.playlists.contains_key("Mix"));
        assert!(!library.playlist_covers.contains_key("Mix"));
    }

    #[test]
    fn deleting_playlist_with_files_returns_only_non_builtin_file_effects() {
        let mut library: LibraryDocument = serde_json::from_value(serde_json::json!({
            "tracks":[
                {"id":"builtin","title":"Never Gonna Give You Up"},
                {"id":"song","filename":"song.m4a"}
            ],
            "playlists":{"Mix":["builtin","song"]}
        }))
        .unwrap();

        let filenames = library.delete_playlist("Mix", true).unwrap();

        assert_eq!(filenames, vec!["song.m4a"]);
        assert_eq!(library.tracks.len(), 1);
        assert_eq!(library.tracks[0]["id"], "builtin");
        assert!(library.tracks[0].get("playlist").is_none());
        assert!(!library.playlists.contains_key("Mix"));
    }

    #[test]
    fn managed_file_resolution_accepts_regular_files_under_download_root() {
        let directory = tempfile::tempdir().unwrap();
        let downloads = directory.path().join("downloads");
        fs::create_dir(&downloads).unwrap();
        fs::write(downloads.join("song.m4a"), b"audio").unwrap();

        let resolved = LibraryDocument::resolve_managed_file(&downloads, "song.m4a").unwrap();

        assert_eq!(resolved, downloads.join("song.m4a").canonicalize().unwrap());
    }

    #[test]
    fn managed_file_resolution_rejects_absolute_and_traversal_paths() {
        let directory = tempfile::tempdir().unwrap();
        let downloads = directory.path().join("downloads");
        fs::create_dir(&downloads).unwrap();

        for invalid in [
            "",
            "../outside.m4a",
            "nested/song.m4a",
            "/etc/passwd",
            "..\\outside.m4a",
        ] {
            assert!(matches!(
                LibraryDocument::resolve_managed_file(&downloads, invalid),
                Err(ManagedPathError::InvalidFilename)
            ));
        }
    }

    #[cfg(unix)]
    #[test]
    fn managed_file_resolution_rejects_symlinks_that_escape_download_root() {
        use std::os::unix::fs::symlink;

        let directory = tempfile::tempdir().unwrap();
        let downloads = directory.path().join("downloads");
        fs::create_dir(&downloads).unwrap();
        let outside_file = directory.path().join("outside.m4a");
        fs::write(&outside_file, b"private").unwrap();
        symlink(&outside_file, downloads.join("linked.m4a")).unwrap();

        assert!(matches!(
            LibraryDocument::resolve_managed_file(&downloads, "linked.m4a"),
            Err(ManagedPathError::OutsideDownloads)
        ));
    }

    #[test]
    fn add_track_appends_and_prevents_duplicate_id_or_filename() {
        let mut document = LibraryDocument::default();
        let track1 = serde_json::json!({
            "id": "t-1",
            "title": "First Song",
            "artist": "Artist A",
            "filename": "first.mp3"
        });
        document.add_track(track1.clone());
        assert_eq!(document.tracks.len(), 1);

        // Duplicate addition should be ignored
        document.add_track(track1);
        assert_eq!(document.tracks.len(), 1);

        // Re-downloading same filename preserves existing ID and updates metadata
        document.add_track(serde_json::json!({
            "id": "t-1-new",
            "title": "First Song (Remaster)",
            "artist": "Artist A",
            "filename": "first.mp3",
            "sizeBytes": 4200
        }));
        assert_eq!(document.tracks.len(), 1);
        assert_eq!(document.tracks[0]["id"], "t-1");
        assert_eq!(document.tracks[0]["title"], "First Song (Remaster)");
        assert_eq!(document.tracks[0]["sizeBytes"], 4200);

        let track2 = serde_json::json!({
            "id": "t-2",
            "title": "Second Song",
            "artist": "Artist B",
            "filename": "second.mp3"
        });
        document.add_track(track2);
        assert_eq!(document.tracks.len(), 2);
        assert_eq!(document.tracks[0]["id"], "t-2");
    }

    #[test]
    fn reconcile_with_disk_removes_deleted_files_and_cleans_playlists() {
        let mut document: LibraryDocument = serde_json::from_value(serde_json::json!({
            "tracks": [
                {"id": "builtin", "title": "Never Gonna Give You Up", "filename": "missing-builtin.mp3"},
                {"id": "kept", "title": "Kept Song", "filename": "kept.mp3", "sizeBytes": 100},
                {"id": "gone", "title": "Deleted Song", "filename": "gone.mp3", "sizeBytes": 200}
            ],
            "playlists": {
                "Road": ["kept", "gone"]
            }
        }))
        .unwrap();

        let report = document.reconcile_with_disk(&[DiskFileEntry {
            filename: "kept.mp3".to_owned(),
            size_bytes: 512,
            modified_unix_secs: 1000,
        }]);

        assert!(report.changed);
        assert_eq!(report.removed_ids, vec![serde_json::json!("gone")]);
        assert!(report.added_filenames.is_empty());
        assert_eq!(document.tracks.len(), 2);
        assert_eq!(document.tracks[1]["sizeBytes"], 512);
        assert_eq!(document.playlists["Road"], serde_json::json!(["kept"]));
    }

    #[test]
    fn reconcile_with_disk_indexes_new_media_idempotently_and_skips_temp_files() {
        let mut document = LibraryDocument::default();
        let disk = vec![
            DiskFileEntry {
                filename: "Daft Punk - One More Time [abc123def45].mp3".to_owned(),
                size_bytes: 4096,
                modified_unix_secs: 2000,
            },
            DiskFileEntry {
                filename: "partial.mp3.part".to_owned(),
                size_bytes: 500,
                modified_unix_secs: 2001,
            },
            DiskFileEntry {
                filename: "song.tagged.mp3".to_owned(),
                size_bytes: 600,
                modified_unix_secs: 2002,
            },
        ];

        let first = document.reconcile_with_disk(&disk);
        assert!(first.changed);
        assert_eq!(
            first.added_filenames,
            vec!["Daft Punk - One More Time [abc123def45].mp3"]
        );
        assert_eq!(document.tracks.len(), 1);
        assert_eq!(document.tracks[0]["title"], "One More Time");
        assert_eq!(document.tracks[0]["artist"], "Daft Punk");
        assert_eq!(document.tracks[0]["format"], "MP3");

        let second = document.reconcile_with_disk(&disk);
        assert!(!second.changed);
        assert!(second.added_filenames.is_empty());
        assert!(second.removed_ids.is_empty());
        assert_eq!(document.tracks.len(), 1);
    }
}
