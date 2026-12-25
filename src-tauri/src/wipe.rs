//! "Delete all data": the keys in the Credential Manager and the app's own files.
//!
//! The command takes nothing from the WebView. Every name it deletes is written here, inside the
//! app data folder, and whatever could not be deleted is named to the learner.

use std::{collections::BTreeSet, fs, io::ErrorKind, path::Path};

use tauri::{AppHandle, Manager, State};

use crate::{
    audio::really_is,
    keys::{KeyStore, Keys},
    net,
};

/// The addresses a key was ever saved for. The Credential Manager cannot be asked for them.
const ADDRESSES: &str = "key-addresses.json";
/// The preset in Settings, tried even if no list was ever written.
const GROQ: &str = "https://api.groq.com/openai/v1";
/// The database and what SQLite may leave beside it.
const DATABASE: [&str; 4] = ["weg.db", "weg.db-wal", "weg.db-shm", "weg.db-journal"];
const FOLDERS: [&str; 2] = ["recordings", "models"];

fn addresses(dir: &Path) -> BTreeSet<String> {
    let listed = fs::read_to_string(dir.join(ADDRESSES)).ok();
    listed
        .and_then(|json| serde_json::from_str(&json).ok())
        .unwrap_or_default()
}

/// Called before a key is saved, so that no key exists whose address is not listed.
pub fn remember(dir: &Path, address: &str) -> Result<(), &'static str> {
    const NOT_SAVED: &str = "The key could not be saved.";
    let mut all = addresses(dir);
    all.insert(address.into());
    let json = serde_json::to_string(&all).map_err(|_| NOT_SAVED)?;
    fs::create_dir_all(dir).map_err(|_| NOT_SAVED)?;
    fs::write(dir.join(ADDRESSES), json).map_err(|_| NOT_SAVED)
}

fn gone(result: std::io::Result<()>) -> bool {
    !matches!(result, Err(e) if e.kind() != ErrorKind::NotFound)
}

/// Returns what is left, in words for the learner. Empty means everything is gone.
fn wipe(dir: &Path, keys: &dyn KeyStore, current: Option<String>) -> Vec<String> {
    let mut left = Vec::new();

    let mut used = addresses(dir);
    used.insert(GROQ.into());
    used.extend(current);
    let mut keys_gone = true;
    for address in used {
        if keys.delete(&address).is_err() {
            keys_gone = false;
            left.push(format!("The API key for {address}"));
        }
    }

    for name in FOLDERS {
        let folder = dir.join(name);
        if fs::symlink_metadata(&folder).is_err() {
            continue;
        }
        // A link or junction in place of the folder leads to files that are not the app's.
        if !really_is(&folder, dir, &[name]) || !gone(fs::remove_dir_all(&folder)) {
            left.push(format!("The folder {}", folder.display()));
        }
    }

    for name in DATABASE {
        let file = dir.join(name);
        if !gone(fs::remove_file(&file)) {
            left.push(format!("The file {}", file.display()));
        }
    }

    // Kept while a key is left, so that the next try still knows where to look.
    if keys_gone {
        for name in [ADDRESSES, net::PROVIDER_FILE] {
            let file = dir.join(name);
            if !gone(fs::remove_file(&file)) {
                left.push(format!("The file {}", file.display()));
            }
        }
    }
    left
}

/// The WebView closes the database first. When nothing is left, Weg restarts as a new install.
#[tauri::command]
pub async fn delete_all_data(
    app: AppHandle,
    keys: State<'_, Keys>,
) -> Result<Vec<String>, &'static str> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "No data folder. Nothing was deleted.")?;
    let left = wipe(&dir, keys.as_ref(), net::get_provider(app.clone()));
    if left.is_empty() {
        app.request_restart();
    }
    Ok(left)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::keys::tests::FakeKeys;

    const OLD: &str = "https://old.example.org/v1";

    fn temp() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("weg-wipe-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("recordings/2026-12-25")).unwrap();
        fs::write(dir.join("recordings/2026-12-25/a.webm"), "sound").unwrap();
        for name in DATABASE.iter().chain([&net::PROVIDER_FILE]) {
            fs::write(dir.join(name), "x").unwrap();
        }
        dir
    }

    fn with_keys() -> FakeKeys {
        let keys = FakeKeys::default();
        for address in [OLD, GROQ] {
            keys.set(address, "test-key-not-real").unwrap();
        }
        keys
    }

    #[test]
    fn leaves_no_file_and_no_key_also_of_an_earlier_address() {
        let (dir, keys) = (temp(), with_keys());
        remember(&dir, OLD).unwrap();
        assert_eq!(wipe(&dir, &keys, None), Vec::<String>::new());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        assert!(keys.entries.lock().unwrap().is_empty());
        fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn names_a_key_it_could_not_delete_and_keeps_the_list() {
        let dir = temp();
        remember(&dir, OLD).unwrap();
        let keys = FakeKeys {
            broken: true,
            ..FakeKeys::default()
        };
        let left = wipe(&dir, &keys, None);
        assert_eq!(left.len(), 2, "{left:?}");
        assert!(dir.join(ADDRESSES).exists());
        assert!(!dir.join("weg.db").exists());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_junction_in_place_of_the_recordings_is_not_followed() {
        let (dir, elsewhere) = (temp(), temp());
        fs::remove_dir_all(dir.join("recordings")).unwrap();
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(dir.join("recordings"))
            .arg(elsewhere.join("recordings"))
            .output()
            .unwrap();
        assert!(made.status.success());
        let left = wipe(&dir, &with_keys(), None);
        assert_eq!(left.len(), 1, "{left:?}");
        assert!(elsewhere.join("recordings/2026-12-25/a.webm").exists());
        fs::remove_dir(dir.join("recordings")).unwrap();
        fs::remove_dir_all(&dir).unwrap();
        fs::remove_dir_all(&elsewhere).unwrap();
    }
}
