//! Writes an export of the learner's data into their Downloads folder.
//!
//! The WebView hands over the text and which of two kinds it is. Folder and name are chosen
//! here, and nothing that exists is ever overwritten.

use std::{fs, io::Write, path::Path};

use tauri::{AppHandle, Manager};

use crate::audio::today;

const FAILED: &str = "The file could not be written to the Downloads folder.";

fn save(folder: &Path, kind: &str, contents: &str, day: &str) -> Result<String, &'static str> {
    let (stem, extension) = match kind {
        "json" => ("weg-data", "json"),
        "anki" => ("weg-anki", "txt"),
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
        if file.write_all(contents.as_bytes()).is_err() {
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
) -> Result<String, &'static str> {
    let folder = app.path().download_dir().map_err(|_| FAILED)?;
    save(&folder, &kind, &contents, &today())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_overwrites_and_takes_only_the_two_kinds() {
        let folder = std::env::temp_dir().join(format!("weg-export-{}", uuid::Uuid::new_v4()));
        let first = save(&folder, "json", "one", "2026-12-25").unwrap();
        let second = save(&folder, "json", "two", "2026-12-25").unwrap();
        assert!(first.ends_with("weg-data-2026-12-25.json"), "{first}");
        assert!(second.ends_with("weg-data-2026-12-25-2.json"), "{second}");
        assert_eq!(fs::read_to_string(&first).unwrap(), "one");
        let anki = save(&folder, "anki", "three", "2026-12-25").unwrap();
        assert!(anki.ends_with("weg-anki-2026-12-25.txt"), "{anki}");
        assert!(save(&folder, "../x", "four", "2026-12-25").is_err());
        assert_eq!(fs::read_dir(&folder).unwrap().count(), 3);
        fs::remove_dir_all(&folder).unwrap();
    }
}
