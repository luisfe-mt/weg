//! "Delete all data": the keys in the Credential Manager and the app's own files.
//!
//! The command takes nothing from the WebView. Every name it deletes is written here, inside the
//! app data folder, and whatever could not be deleted is named to the learner.

use std::{collections::BTreeSet, fs, io::ErrorKind, path::Path};

use serde::Serialize;

use tauri::{AppHandle, Manager, State};

use crate::{
    audio::really_is,
    keys::{KeyStore, Keys},
    net,
};

/// The addresses a key was ever saved for. The Credential Manager cannot be asked for them.
const ADDRESSES: &str = "key-addresses.json";
/// The list is written here first and renamed, so that it is never half written.
const NEW_ADDRESSES: &str = "key-addresses.tmp";
/// A list that could not be read, kept until "delete all" has told the learner about it.
const DAMAGED_ADDRESSES: &str = "key-addresses.damaged";
/// The preset in Settings, tried even if no list was ever written.
const GROQ: &str = "https://api.groq.com/openai/v1";
/// The database and what SQLite may leave beside it.
const DATABASE: [&str; 4] = ["weg.db", "weg.db-wal", "weg.db-shm", "weg.db-journal"];
const FOLDERS: [&str; 2] = ["recordings", "models"];

/// Something that could not be deleted; the screen words it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", content = "name", rename_all = "kebab-case")]
pub enum Left {
    Key(String),
    Folder(String),
    File(String),
    OldKeys(String),
}

enum ListError {
    /// The file is there and cannot be opened.
    Unreadable,
    /// It is there and is not a list.
    Damaged,
}

/// A missing list is an empty one. One that cannot be read is not.
fn addresses(dir: &Path) -> Result<BTreeSet<String>, ListError> {
    match fs::read(dir.join(ADDRESSES)) {
        Ok(json) => serde_json::from_slice(&json).map_err(|_| ListError::Damaged),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(BTreeSet::new()),
        Err(_) => Err(ListError::Unreadable),
    }
}

/// Called before a key is saved, so that no key exists whose address is not listed.
pub fn remember(dir: &Path, address: &str) -> Result<(), &'static str> {
    const NOT_SAVED: &str = "The key could not be saved.";
    fs::create_dir_all(dir).map_err(|_| NOT_SAVED)?;
    let mut all = match addresses(dir) {
        Ok(all) => all,
        Err(ListError::Unreadable) => return Err(NOT_SAVED),
        Err(ListError::Damaged) => {
            fs::rename(dir.join(ADDRESSES), dir.join(DAMAGED_ADDRESSES)).map_err(|_| NOT_SAVED)?;
            BTreeSet::new()
        }
    };
    all.insert(address.into());
    let json = serde_json::to_string(&all).map_err(|_| NOT_SAVED)?;
    let new = dir.join(NEW_ADDRESSES);
    fs::write(&new, json).map_err(|_| NOT_SAVED)?;
    fs::rename(new, dir.join(ADDRESSES)).map_err(|_| NOT_SAVED)
}

fn gone(result: std::io::Result<()>) -> bool {
    !matches!(result, Err(e) if e.kind() != ErrorKind::NotFound)
}

/// Returns what is left. Empty means that everything Weg knows of is gone.
fn wipe(dir: &Path, keys: &dyn KeyStore, current: Option<String>) -> Vec<Left> {
    let mut left = Vec::new();

    let listed = addresses(dir);
    let known = listed.is_ok() && fs::symlink_metadata(dir.join(DAMAGED_ADDRESSES)).is_err();
    if !known {
        left.push(Left::OldKeys(String::new()));
    }
    let mut used = listed.unwrap_or_default();
    used.insert(GROQ.into());
    used.extend(current);
    let mut keys_gone = true;
    for address in used {
        if keys.delete(&address).is_err() {
            keys_gone = false;
            left.push(Left::Key(address));
        }
    }

    for name in FOLDERS {
        let folder = dir.join(name);
        if fs::symlink_metadata(&folder).is_err() {
            continue;
        }
        // A link or junction in place of the folder leads to files that are not the app's.
        if !really_is(&folder, dir, &[name]) || !gone(fs::remove_dir_all(&folder)) {
            left.push(Left::Folder(folder.display().to_string()));
        }
    }

    for name in DATABASE {
        let file = dir.join(name);
        if !gone(fs::remove_file(&file)) {
            left.push(Left::File(file.display().to_string()));
        }
    }

    // Kept while a key is left, so that the next try still knows its address. A damaged list
    // goes too: the learner has been told, and a later run must be able to finish.
    if keys_gone {
        for name in [
            ADDRESSES,
            NEW_ADDRESSES,
            DAMAGED_ADDRESSES,
            net::PROVIDER_FILE,
        ] {
            let file = dir.join(name);
            if !gone(fs::remove_file(&file)) {
                left.push(Left::File(file.display().to_string()));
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
) -> Result<Vec<Left>, &'static str> {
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

/// After a wipe that left something, the database is closed and only a new start helps.
#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.request_restart();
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
        assert_eq!(wipe(&dir, &keys, None), []);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        assert!(keys.entries.lock().unwrap().is_empty());
        fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn also_deletes_the_key_of_the_current_address_that_is_not_listed() {
        let (dir, keys) = (temp(), with_keys());
        assert_eq!(wipe(&dir, &keys, Some(OLD.into())), []);
        assert!(keys.entries.lock().unwrap().is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_damaged_list_is_reported_once_and_then_gone() {
        let (dir, keys) = (temp(), with_keys());
        fs::write(dir.join(ADDRESSES), "[\"https://ol").unwrap();
        assert_eq!(wipe(&dir, &keys, None), [Left::OldKeys(String::new())]);
        assert_eq!(wipe(&dir, &keys, None), []);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_damaged_list_is_still_reported_after_another_key_was_saved() {
        let (dir, keys) = (temp(), with_keys());
        fs::write(dir.join(ADDRESSES), "not a list").unwrap();
        remember(&dir, GROQ).unwrap();
        assert!(dir.join(DAMAGED_ADDRESSES).exists());
        assert_eq!(wipe(&dir, &keys, None), [Left::OldKeys(String::new())]);
        assert!(!dir.join(DAMAGED_ADDRESSES).exists());
        fs::remove_dir_all(&dir).unwrap();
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
        assert_eq!(left, [Left::Key(GROQ.into()), Left::Key(OLD.into())]);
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
