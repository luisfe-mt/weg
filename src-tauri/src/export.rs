//! Writes an export of the learner's data into their Downloads folder.
//!
//! The WebView hands over the text and which of two kinds it is: the JSON itself, or the Anki
//! notes as JSON, from which anki.rs builds the package. Folder and name are chosen
//! here, and nothing that exists is ever overwritten.

use std::{
    fs,
    io::Write,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::{anki, audio::today};

/// Why there is no file; the screen words it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ExportError {
    /// The Anki package could not be put together.
    NotBuilt,
    /// Nothing could be written to the Downloads folder.
    NotWritten,
}

const FAILED: ExportError = ExportError::NotWritten;

fn save(folder: &Path, kind: &str, contents: &[u8], day: &str) -> Result<String, ExportError> {
    let (stem, extension) = match kind {
        "json" => ("weg-data", "json"),
        "anki" => ("weg-anki", "apkg"),
        _ => return Err(FAILED),
    };
    fs::create_dir_all(folder).map_err(|_| FAILED)?;
    for number in 1..1000 {
        let suffix = if number == 1 {
            String::new()
        } else {
            format!("-{number}")
        };
        let path = folder.join(format!("{stem}-{day}{suffix}.{extension}"));
        let mut file = match fs::File::create_new(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(FAILED),
        };
        if file.write_all(contents).is_err() {
            drop(file);
            // Half an export would pass for a whole one.
            let _ = fs::remove_file(&path);
            return Err(FAILED);
        }
        return Ok(path.display().to_string());
    }
    Err(FAILED)
}

/// Resolves to the path of the new file, to be shown to the learner.
#[tauri::command]
pub async fn save_export(
    app: AppHandle,
    kind: String,
    contents: String,
) -> Result<String, ExportError> {
    let folder = app.path().download_dir().map_err(|_| FAILED)?;
    let bytes = match kind.as_str() {
        "anki" => {
            let now = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| FAILED)?;
            let notes: Vec<anki::Note> =
                serde_json::from_str(&contents).map_err(|_| ExportError::NotBuilt)?;
            anki::package(&notes, now.as_secs() as i64).ok_or(ExportError::NotBuilt)?
        }
        _ => contents.into_bytes(),
    };
    save(&folder, &kind, &bytes, &today())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_overwrites_and_takes_only_the_two_kinds() {
        let folder = std::env::temp_dir().join(format!("weg-export-{}", uuid::Uuid::new_v4()));
        let first = save(&folder, "json", b"one", "2026-12-25").unwrap();
        let second = save(&folder, "json", b"two", "2026-12-25").unwrap();
        assert!(first.ends_with("weg-data-2026-12-25.json"), "{first}");
        assert!(second.ends_with("weg-data-2026-12-25-2.json"), "{second}");
        assert_eq!(fs::read_to_string(&first).unwrap(), "one");
        let anki = save(&folder, "anki", b"three", "2026-12-25").unwrap();
        assert!(anki.ends_with("weg-anki-2026-12-25.apkg"), "{anki}");
        assert!(save(&folder, "../x", b"four", "2026-12-25").is_err());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 3);
        fs::remove_dir_all(&folder).unwrap();
    }
}
