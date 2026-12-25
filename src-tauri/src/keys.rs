//! API keys, in the Windows Credential Manager. No command ever returns one (ADR 0003).
//!
//! A key is filed under the base URL it was saved for, so changing the provider never sends an
//! old key to a new address: `ai_request` only finds a key saved for exactly that URL.

use std::path::Path;

use tauri::{AppHandle, Manager, State};

use crate::{net::base_url, wipe};

/// The name Weg's entries carry in the Credential Manager.
const SERVICE: &str = "io.github.luisfe-mt.weg";

/// Carries no detail on purpose: some keyring errors hold the secret's own bytes.
#[derive(Debug)]
pub struct StoreFailed;

const STORE_FAILED: &str = "The Windows Credential Manager could not be used.";

/// A trait so that tests never touch the real Credential Manager.
pub trait KeyStore: Send + Sync {
    fn set(&self, account: &str, key: &str) -> Result<(), StoreFailed>;
    fn get(&self, account: &str) -> Result<Option<String>, StoreFailed>;
    /// Deleting a key that is not there succeeds.
    fn delete(&self, account: &str) -> Result<(), StoreFailed>;
}

pub struct CredentialManager;

fn entry(account: &str) -> Result<keyring::Entry, StoreFailed> {
    keyring::Entry::new(SERVICE, account).map_err(|_| StoreFailed)
}

impl KeyStore for CredentialManager {
    fn set(&self, account: &str, key: &str) -> Result<(), StoreFailed> {
        entry(account)?.set_password(key).map_err(|_| StoreFailed)
    }

    fn get(&self, account: &str) -> Result<Option<String>, StoreFailed> {
        match entry(account)?.get_password() {
            Ok(key) => Ok(Some(key)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(StoreFailed),
        }
    }

    fn delete(&self, account: &str) -> Result<(), StoreFailed> {
        match entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(StoreFailed),
        }
    }
}

/// What the app keeps as state.
pub type Keys = Box<dyn KeyStore>;

fn save(store: &dyn KeyStore, provider: &str, key: &str) -> Result<(), &'static str> {
    let account = base_url(provider)?;
    let key = key.trim();
    // Printable ASCII fits in a header. Without quotes and backslashes it also looks the same
    // inside JSON, so `ai_request` can find and remove it if a server echoes it back. The
    // minimum length keeps that removal from hitting ordinary words.
    let plain = |c: char| c.is_ascii_graphic() && c != '"' && c != '\\';
    if !(8..=1000).contains(&key.len()) || !key.chars().all(plain) {
        return Err("That does not look like an API key. Copy it again, without spaces.");
    }
    store.set(&account, key).map_err(|_| STORE_FAILED)
}

/// Lists the address first, for "delete all data".
fn save_listed(
    dir: &Path,
    store: &dyn KeyStore,
    provider: &str,
    key: &str,
) -> Result<(), &'static str> {
    wipe::remember(dir, &base_url(provider)?)?;
    save(store, provider, key)
}

fn has(store: &dyn KeyStore, provider: &str) -> Result<bool, &'static str> {
    let key = store.get(&base_url(provider)?).map_err(|_| STORE_FAILED)?;
    Ok(key.is_some())
}

fn delete(store: &dyn KeyStore, provider: &str) -> Result<(), &'static str> {
    store.delete(&base_url(provider)?).map_err(|_| STORE_FAILED)
}

#[tauri::command]
pub fn set_api_key(
    app: AppHandle,
    keys: State<'_, Keys>,
    provider: String,
    key: String,
) -> Result<(), &'static str> {
    let dir = app.path().app_data_dir().map_err(|_| STORE_FAILED)?;
    save_listed(&dir, keys.as_ref(), &provider, &key)
}

#[tauri::command]
pub fn has_api_key(keys: State<'_, Keys>, provider: String) -> Result<bool, &'static str> {
    has(keys.as_ref(), &provider)
}

#[tauri::command]
pub fn delete_api_key(keys: State<'_, Keys>, provider: String) -> Result<(), &'static str> {
    delete(keys.as_ref(), &provider)
}

#[cfg(test)]
pub mod tests {
    use std::{collections::HashMap, sync::Mutex};

    use super::*;

    /// In memory. `broken` makes every call fail, as a locked store would.
    #[derive(Default)]
    pub struct FakeKeys {
        pub entries: Mutex<HashMap<String, String>>,
        pub broken: bool,
    }

    impl FakeKeys {
        fn check(&self) -> Result<(), StoreFailed> {
            if self.broken {
                Err(StoreFailed)
            } else {
                Ok(())
            }
        }
    }

    impl KeyStore for FakeKeys {
        fn set(&self, account: &str, key: &str) -> Result<(), StoreFailed> {
            self.check()?;
            let mut entries = self.entries.lock().unwrap();
            entries.insert(account.into(), key.into());
            Ok(())
        }

        fn get(&self, account: &str) -> Result<Option<String>, StoreFailed> {
            self.check()?;
            Ok(self.entries.lock().unwrap().get(account).cloned())
        }

        fn delete(&self, account: &str) -> Result<(), StoreFailed> {
            self.check()?;
            self.entries.lock().unwrap().remove(account);
            Ok(())
        }
    }

    const PROVIDER: &str = "https://api.groq.com/openai/v1";
    const KEY: &str = "test-key-not-real";

    #[test]
    fn saves_finds_and_deletes_a_key() {
        let store = FakeKeys::default();
        assert_eq!(has(&store, PROVIDER), Ok(false));
        save(&store, PROVIDER, &format!("  {KEY}\n")).unwrap();
        assert_eq!(has(&store, PROVIDER), Ok(true));
        assert_eq!(store.entries.lock().unwrap()[PROVIDER], KEY);
        delete(&store, PROVIDER).unwrap();
        assert_eq!(has(&store, PROVIDER), Ok(false));
        delete(&store, PROVIDER).unwrap();
    }

    #[test]
    fn a_saved_key_has_its_address_listed() {
        let dir = std::env::temp_dir().join(format!("weg-keys-{}", uuid::Uuid::new_v4()));
        save_listed(&dir, &FakeKeys::default(), PROVIDER, KEY).unwrap();
        let list = std::fs::read_to_string(dir.join("key-addresses.json")).unwrap();
        assert_eq!(list, format!(r#"["{PROVIDER}"]"#));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_key_belongs_to_one_address() {
        let store = FakeKeys::default();
        save(&store, &format!("{PROVIDER}/"), KEY).unwrap();
        assert_eq!(has(&store, "HTTPS://API.GROQ.COM/openai/v1"), Ok(true));
        assert_eq!(has(&store, "https://api.groq.com/other"), Ok(false));
        assert_eq!(
            has(&store, "https://api.groq.com.evil.example/openai/v1"),
            Ok(false)
        );
    }

    #[test]
    fn refuses_a_bad_key_or_provider_without_repeating_it() {
        let store = FakeKeys::default();
        for key in [
            "",
            "short",
            "two words here",
            "line\nbreak-inside",
            "quote\"inside-key",
            "back\\slash-key",
            "schlüssel-schlüssel",
            &"k".repeat(1001),
        ] {
            let error = save(&store, PROVIDER, key).unwrap_err();
            assert!(key.is_empty() || !error.contains(key), "{error}");
        }
        assert!(save(&store, "http://evil.example/v1", KEY).is_err());
        assert!(save(&store, "groq", KEY).is_err());
        assert!(store.entries.lock().unwrap().is_empty());
    }

    #[test]
    fn a_failing_store_is_reported_without_detail() {
        let store = FakeKeys {
            broken: true,
            ..FakeKeys::default()
        };
        assert_eq!(save(&store, PROVIDER, KEY), Err(STORE_FAILED));
        assert_eq!(has(&store, PROVIDER), Err(STORE_FAILED));
        assert_eq!(delete(&store, PROVIDER), Err(STORE_FAILED));
    }
}
