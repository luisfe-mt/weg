//! The learner's recordings: `recordings/<yyyy-mm-dd>/<uuid>.webm` in the app data folder.
//!
//! The WebView hands over sound and gets back a relative path. It never chooses where a file
//! goes, and `read_recording`, the only reader, accepts nothing but such a file. Its one caller is
//! the transcription request in net.rs.

use std::{
    fs,
    io::{Read, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::Serialize;
use tauri::{
    AppHandle, Manager,
    ipc::{InvokeBody, Request},
};
use uuid::Uuid;

/// Over 40 minutes of speech at the recorder's 32 kbit/s, and under Groq's limit of 25 MB.
pub const MAX_RECORDING_BYTES: usize = 10 * 1024 * 1024;
const FOLDER: &str = "recordings";
/// `RecordingKind` in src/ports/speech.ts.
const KINDS: [&str; 5] = ["shadow", "retell", "talk", "gate", "mensch"];

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AudioError {
    BadRequest,
    TooLong,
    Failed,
}

/// Year, month and day of a day counted from 1 January 1970 (Howard Hinnant's `civil_from_days`),
/// so that a folder name needs no date library.
fn date(days_since_1970: u64) -> String {
    let z = days_since_1970 + 719_468;
    let era = z / 146_097;
    let day_of_era = z % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    // Months counted from March, which puts the leap day at the end of the year.
    let mp = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

/// Today in UTC, for a file name.
pub(crate) fn today() -> String {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    date(now.map_or(0, |d| d.as_secs()) / 86_400)
}

/// True when `folder`, with every link resolved, is exactly `parts` below the data folder. A
/// symlink or junction anywhere on the way makes it false.
pub(crate) fn really_is(folder: &Path, data_dir: &Path, parts: &[&str]) -> bool {
    let (Ok(real), Ok(mut expected)) = (fs::canonicalize(folder), fs::canonicalize(data_dir))
    else {
        return false;
    };
    expected.extend(parts);
    real == expected
}

fn save(data_dir: &Path, kind: &str, bytes: &[u8], day: &str) -> Result<String, AudioError> {
    if !KINDS.contains(&kind) || bytes.is_empty() {
        return Err(AudioError::BadRequest);
    }
    if bytes.len() > MAX_RECORDING_BYTES {
        return Err(AudioError::TooLong);
    }
    let folder = data_dir.join(FOLDER).join(day);
    fs::create_dir_all(&folder).map_err(|_| AudioError::Failed)?;
    if !really_is(&folder, data_dir, &[FOLDER, day]) {
        return Err(AudioError::Failed);
    }
    let name = format!("{}.webm", Uuid::new_v4());
    let path = folder.join(&name);
    let mut file = fs::File::create_new(&path).map_err(|_| AudioError::Failed)?;
    if file.write_all(bytes).is_err() {
        drop(file);
        // Half a recording is of no use; if it cannot be removed either, nothing more can be done.
        let _ = fs::remove_file(&path);
        return Err(AudioError::Failed);
    }
    Ok(format!("{FOLDER}/{day}/{name}"))
}

/// The bytes of a recording. `path` must have the form `save` returns, and the file it names must
/// really be there, not behind a link.
pub fn read_recording(data_dir: &Path, path: &str) -> Result<Vec<u8>, AudioError> {
    let parts: Vec<&str> = path.split('/').collect();
    let &[FOLDER, day, name] = parts.as_slice() else {
        return Err(AudioError::BadRequest);
    };
    // Digits and two dashes only, so no "..", drive letter or backslash.
    let is_day = day.len() == 10
        && day.bytes().enumerate().all(|(i, b)| match i {
            4 | 7 => b == b'-',
            _ => b.is_ascii_digit(),
        });
    let is_name = name.strip_suffix(".webm").is_some_and(|stem| {
        Uuid::parse_str(stem).is_ok_and(|id| id.hyphenated().to_string() == stem)
    });
    if !is_day || !is_name {
        return Err(AudioError::BadRequest);
    }
    let file = data_dir.join(FOLDER).join(day).join(name);
    if !really_is(&file, data_dir, &[FOLDER, day, name]) {
        return Err(AudioError::BadRequest);
    }
    let mut bytes = Vec::new();
    fs::File::open(&file)
        .map_err(|_| AudioError::Failed)?
        // One byte more than allowed is enough to know that the file is too big.
        .take(MAX_RECORDING_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| AudioError::Failed)?;
    if bytes.len() > MAX_RECORDING_BYTES {
        return Err(AudioError::TooLong);
    }
    Ok(bytes)
}

/// The sound is the raw body of the call and `kind` a header, so that megabytes are not turned
/// into a JSON list of numbers.
#[tauri::command]
pub async fn save_recording(app: AppHandle, request: Request<'_>) -> Result<String, AudioError> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(AudioError::BadRequest);
    };
    let kind = request
        .headers()
        .get("kind")
        .and_then(|value| value.to_str().ok())
        .ok_or(AudioError::BadRequest)?;
    let data_dir = app.path().app_data_dir().map_err(|_| AudioError::Failed)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| AudioError::Failed)?;
    // The day in UTC: the folder only keeps the files apart.
    save(&data_dir, kind, bytes, &date(now.as_secs() / 86_400))
}

#[cfg(test)]
mod tests {
    use std::{path::PathBuf, process::Command};

    use super::*;

    /// An empty folder of its own, removed afterwards.
    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("weg-audio-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Dir(dir)
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const DAY: &str = "2026-12-25";
    const ID: &str = "0f8fad5b-d9cb-469f-a165-70867728950e";

    /// A junction needs no administrator rights, unlike a symlink.
    fn junction(link: &Path, target: &Path) {
        let made = Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .args([link, target])
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
    }

    #[test]
    fn names_the_day() {
        for (days, expected) in [
            (0, "1970-01-01"),
            (11_016, "2000-02-29"),
            (20_812, "2026-12-25"),
            (20_818, "2026-12-31"),
            (20_819, "2027-01-01"),
        ] {
            assert_eq!(date(days), expected);
        }
    }

    #[test]
    fn saves_under_the_day_and_reads_the_same_bytes_back() {
        let dir = Dir::new("save");
        let path = save(&dir.0, "talk", b"sound", DAY).unwrap();
        let name = path.strip_prefix("recordings/2026-12-25/").unwrap();
        assert!(Uuid::parse_str(name.strip_suffix(".webm").unwrap()).is_ok());
        assert_eq!(read_recording(&dir.0, &path), Ok(b"sound".to_vec()));
        assert_ne!(save(&dir.0, "talk", b"sound", DAY).unwrap(), path);
    }

    #[test]
    fn refuses_an_unknown_kind_nothing_and_too_much() {
        let dir = Dir::new("refuse");
        assert_eq!(
            save(&dir.0, "other", b"x", DAY),
            Err(AudioError::BadRequest)
        );
        assert_eq!(save(&dir.0, "talk", b"", DAY), Err(AudioError::BadRequest));
        assert_eq!(MAX_RECORDING_BYTES, 10_485_760);
        let mut bytes = vec![0; MAX_RECORDING_BYTES + 1];
        assert_eq!(save(&dir.0, "talk", &bytes, DAY), Err(AudioError::TooLong));
        assert!(!dir.0.join(FOLDER).exists());
        bytes.pop();
        let path = save(&dir.0, "talk", &bytes, DAY).unwrap();
        assert_eq!(
            read_recording(&dir.0, &path).map(|b| b.len()),
            Ok(bytes.len())
        );
        // A file that grew after it was saved is still not read.
        bytes.push(0);
        fs::write(dir.0.join(&path), &bytes).unwrap();
        assert_eq!(read_recording(&dir.0, &path), Err(AudioError::TooLong));
    }

    #[test]
    fn reads_nothing_but_a_recording() {
        let dir = Dir::new("escape");
        let day = dir.0.join(FOLDER).join(DAY);
        fs::create_dir_all(&day).unwrap();
        // Every file named below exists, so only the checks stand in the way.
        for file in [
            dir.0.join(format!("{ID}.webm")),
            dir.0.join(FOLDER).join(format!("{ID}.webm")),
            day.join(format!("{ID}.txt")),
            day.join("notes.webm"),
            day.join(format!("{ID}.webm")),
        ] {
            fs::write(file, b"secret").unwrap();
        }
        let good = format!("recordings/{DAY}/{ID}.webm");
        assert!(read_recording(&dir.0, &good).is_ok());
        for path in [
            String::new(),
            format!("{ID}.webm"),
            format!("recordings/{ID}.webm"),
            format!("recordings/../{ID}.webm"),
            format!("recordings/{DAY}/../../{ID}.webm"),
            format!("recordings/{DAY}/../{DAY}/{ID}.webm"),
            format!("recordings\\{DAY}\\{ID}.webm"),
            format!("recordings/{DAY}/{ID}.txt"),
            format!("recordings/{DAY}/{ID}.webm:stream"),
            format!("recordings/{DAY}/notes.webm"),
            format!("other/{DAY}/{ID}.webm"),
            format!("/{good}"),
            day.join(format!("{ID}.webm")).display().to_string(),
        ] {
            assert_eq!(
                read_recording(&dir.0, &path),
                Err(AudioError::BadRequest),
                "{path}"
            );
        }
    }

    #[test]
    fn a_junction_out_of_the_recordings_is_not_followed() {
        let dir = Dir::new("junction");
        let outside = Dir::new("junction-outside");
        fs::write(outside.0.join(format!("{ID}.webm")), b"secret").unwrap();
        fs::create_dir_all(dir.0.join(FOLDER)).unwrap();
        junction(&dir.0.join(FOLDER).join(DAY), &outside.0);
        let path = format!("recordings/{DAY}/{ID}.webm");
        assert_eq!(read_recording(&dir.0, &path), Err(AudioError::BadRequest));
        assert_eq!(save(&dir.0, "talk", b"x", DAY), Err(AudioError::Failed));
        assert_eq!(fs::read_dir(&outside.0).unwrap().count(), 1);
    }
}
