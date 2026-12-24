//! German speech with the voice built into Windows (ADR 0002). Nothing is downloaded or sent.
//!
//! The text is always read as plain text, never as SSML, and only ever by a German voice.
//! Stopping is the WebView's job: it gets the sound and plays it.

use serde::Serialize;
use tauri::{async_runtime::spawn_blocking, ipc::Response};
use windows::{
    Media::SpeechSynthesis::{SpeechSynthesisStream, SpeechSynthesizer, VoiceInformation},
    Storage::Streams::DataReader,
    core::HSTRING,
};

/// A text of lesson 1 has at most 125 words, about 700 letters.
const MAX_CHARS: usize = 2000;
/// Letters alone do not bound the sound: digits are read as long numbers. Windows makes 32 kB a
/// second, and 132 words at half speed came to 3.2 MB.
const MAX_WAV_BYTES: u64 = 16 * 1024 * 1024;
const MIN_SPEED: f64 = 0.5;
const MAX_SPEED: f64 = 2.0;

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SpeechError {
    NoVoice,
    Failed,
    TooLong,
    BadRequest,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Status {
    Ready,
    NoVoice,
}

struct Voice {
    id: String,
    language: String,
}

/// A trait so that tests need neither a German voice nor Windows speech.
trait Engine {
    fn voices(&self) -> Result<Vec<Voice>, SpeechError>;
    /// A WAV file of `text`, read by exactly the voice `id`.
    fn speak(&self, id: &str, text: &str, speed: f64) -> Result<Vec<u8>, SpeechError>;
}

/// Windows does not say whether a voice works on this computer or sends the text away. Microsoft's
/// own installed voices (`MSTTS_…`) do work here; any other voice is left out, because we cannot
/// tell.
fn runs_on_this_computer(voice: &Voice) -> bool {
    voice
        .id
        .split_once(r"\Speech_OneCore\Voices\Tokens\")
        .is_some_and(|(_, token)| token.starts_with("MSTTS_"))
}

/// The voice to use: German, on this computer, from Germany if there is a choice.
fn german_voice(voices: Vec<Voice>) -> Option<Voice> {
    voices
        .into_iter()
        .filter(|v| v.language.split('-').next() == Some("de") && runs_on_this_computer(v))
        .min_by_key(|v| v.language != "de-DE")
}

fn status(engine: &dyn Engine) -> Result<Status, SpeechError> {
    Ok(match german_voice(engine.voices()?) {
        Some(_) => Status::Ready,
        None => Status::NoVoice,
    })
}

/// Without control characters: Windows drops everything after a NUL. Line breaks and tabs stay
/// word breaks.
fn spoken_text(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_whitespace() { ' ' } else { c })
        .filter(|c| !c.is_control())
        .collect()
}

/// How many bytes to copy out of Windows, checked before any memory is taken for them.
fn readable_size(size: u64) -> Result<u32, SpeechError> {
    u32::try_from(size)
        .ok()
        .filter(|_| size <= MAX_WAV_BYTES)
        .ok_or(SpeechError::TooLong)
}

fn synthesize(engine: &dyn Engine, text: &str, speed: f64) -> Result<Vec<u8>, SpeechError> {
    let text = spoken_text(text);
    if text.trim().is_empty() || !(MIN_SPEED..=MAX_SPEED).contains(&speed) {
        return Err(SpeechError::BadRequest);
    }
    if text.chars().count() > MAX_CHARS {
        return Err(SpeechError::TooLong);
    }
    let voice = german_voice(engine.voices()?).ok_or(SpeechError::NoVoice)?;
    engine.speak(&voice.id, &text, speed)
}

struct Windows;

fn installed() -> windows::core::Result<Vec<VoiceInformation>> {
    let all = SpeechSynthesizer::AllVoices()?;
    // Not `into_iter()`: it unwraps inside, and a panic ends a release build.
    (0..all.Size()?).map(|i| all.GetAt(i)).collect()
}

fn speech_stream(
    voice: &VoiceInformation,
    text: &str,
    speed: f64,
) -> windows::core::Result<SpeechSynthesisStream> {
    let synthesizer = SpeechSynthesizer::new()?;
    synthesizer.SetVoice(voice)?;
    synthesizer.Options()?.SetSpeakingRate(speed)?;
    synthesizer
        .SynthesizeTextToStreamAsync(&HSTRING::from(text))?
        .join()
}

fn read(stream: &SpeechSynthesisStream, size: u32) -> windows::core::Result<Vec<u8>> {
    let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
    let mut bytes = vec![0; reader.LoadAsync(size)?.join()? as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(bytes)
}

fn wav(voice: &VoiceInformation, text: &str, speed: f64) -> Result<Vec<u8>, SpeechError> {
    let failed = |_: windows::core::Error| SpeechError::Failed;
    let stream = speech_stream(voice, text, speed).map_err(failed)?;
    let size = readable_size(stream.Size().map_err(failed)?)?;
    read(&stream, size).map_err(failed)
}

impl Engine for Windows {
    fn voices(&self) -> Result<Vec<Voice>, SpeechError> {
        let voice = |v: VoiceInformation| {
            Ok(Voice {
                id: v.Id()?.to_string(),
                language: v.Language()?.to_string(),
            })
        };
        installed()
            .and_then(|all| all.into_iter().map(voice).collect())
            .map_err(|_: windows::core::Error| SpeechError::Failed)
    }

    fn speak(&self, id: &str, text: &str, speed: f64) -> Result<Vec<u8>, SpeechError> {
        let all = installed().map_err(|_| SpeechError::Failed)?;
        // Without this exact voice Windows would read with its default one, often English.
        let voice = all
            .iter()
            .find(|v| v.Id().is_ok_and(|found| found == id))
            .ok_or(SpeechError::Failed)?;
        wav(voice, text, speed)
    }
}

// Windows speech calls wait for their answer, so both run on a thread made for waiting.

#[tauri::command]
pub async fn voice_status() -> Result<Status, SpeechError> {
    spawn_blocking(|| status(&Windows))
        .await
        .map_err(|_| SpeechError::Failed)?
}

#[tauri::command]
pub async fn synthesize_speech(text: String, speed: f64) -> Result<Response, SpeechError> {
    let bytes = spawn_blocking(move || synthesize(&Windows, &text, speed))
        .await
        .map_err(|_| SpeechError::Failed)??;
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;

    const ROOT: &str = r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens\";

    fn voice(token: &str, language: &str) -> Voice {
        Voice {
            id: format!("{ROOT}{token}"),
            language: language.into(),
        }
    }

    /// Remembers what it was asked to say. `None` for the voices makes the service fail.
    struct Fake {
        voices: Option<Vec<(&'static str, &'static str)>>,
        spoken: RefCell<Vec<(String, String, f64)>>,
    }

    impl Fake {
        fn new(voices: &[(&'static str, &'static str)]) -> Self {
            Fake {
                voices: Some(voices.to_vec()),
                spoken: RefCell::default(),
            }
        }
    }

    impl Engine for Fake {
        fn voices(&self) -> Result<Vec<Voice>, SpeechError> {
            let voices = self.voices.as_ref().ok_or(SpeechError::Failed)?;
            Ok(voices.iter().map(|(t, l)| voice(t, l)).collect())
        }

        fn speak(&self, id: &str, text: &str, speed: f64) -> Result<Vec<u8>, SpeechError> {
            let token = id.trim_start_matches(ROOT).to_string();
            self.spoken.borrow_mut().push((token, text.into(), speed));
            Ok(b"RIFF".to_vec())
        }
    }

    const ENGLISH: (&str, &str) = ("MSTTS_V110_enUS_ZiraM", "en-US");
    const AUSTRIAN: (&str, &str) = ("MSTTS_V110_deAT_MichaelM", "de-AT");
    const HEDDA: (&str, &str) = ("MSTTS_V110_deDE_HeddaM", "de-DE");

    #[test]
    fn speaks_with_the_german_voice_from_germany_first() {
        for (voices, chosen) in [
            (vec![ENGLISH, AUSTRIAN, HEDDA], HEDDA.0),
            (vec![ENGLISH, AUSTRIAN], AUSTRIAN.0),
        ] {
            let engine = Fake::new(&voices);
            assert_eq!(status(&engine), Ok(Status::Ready));
            assert_eq!(synthesize(&engine, "Hallo", 0.8), Ok(b"RIFF".to_vec()));
            assert_eq!(
                *engine.spoken.borrow(),
                [(chosen.to_string(), "Hallo".to_string(), 0.8)]
            );
        }
    }

    #[test]
    fn markup_reaches_the_voice_as_the_same_plain_text() {
        let engine = Fake::new(&[HEDDA]);
        let text = "<speak><break time=\"9s\"/>Hallo & <b>du</b></speak>";
        synthesize(&engine, text, 1.0).unwrap();
        assert_eq!(engine.spoken.borrow()[0].1, text);
    }

    #[test]
    fn never_reads_german_with_another_language_or_an_unknown_voice() {
        for voices in [
            vec![],
            vec![ENGLISH],
            // Low German is its own language, not German.
            vec![("MSTTS_V110_nds", "nds-DE")],
            // A voice someone else installed could send the text to a server.
            vec![("CloudVoice_deDE", "de-DE")],
        ] {
            let engine = Fake::new(&voices);
            assert_eq!(status(&engine), Ok(Status::NoVoice), "{voices:?}");
            assert_eq!(synthesize(&engine, "Hallo", 1.0), Err(SpeechError::NoVoice));
            assert!(engine.spoken.borrow().is_empty());
        }
        // The same name outside the folder of Windows' own voices.
        let elsewhere = Voice {
            id: r"HKEY_LOCAL_MACHINE\SOFTWARE\Other\Tokens\MSTTS_V110_deDE_X".into(),
            language: "de-DE".into(),
        };
        assert!(german_voice(vec![elsewhere]).is_none());
    }

    #[test]
    fn a_failing_speech_service_is_not_a_missing_voice() {
        let engine = Fake {
            voices: None,
            ..Fake::new(&[])
        };
        assert_eq!(status(&engine), Err(SpeechError::Failed));
        assert_eq!(synthesize(&engine, "Hallo", 1.0), Err(SpeechError::Failed));
    }

    #[test]
    fn refuses_text_that_is_too_long_or_empty_and_odd_speeds() {
        let engine = Fake::new(&[HEDDA]);
        // Two bytes each: the limit counts letters.
        let longest = "ü".repeat(MAX_CHARS);
        assert_eq!(MAX_CHARS, 2000);
        synthesize(&engine, &longest, MIN_SPEED).unwrap();
        synthesize(&engine, "a", MAX_SPEED).unwrap();
        assert_eq!(
            synthesize(&engine, &format!("{longest}a"), 1.0),
            Err(SpeechError::TooLong)
        );
        for (text, speed) in [
            ("", 1.0),
            (" \n", 1.0),
            ("a", 0.4),
            ("a", 2.1),
            ("a", f64::NAN),
        ] {
            assert_eq!(
                synthesize(&engine, text, speed),
                Err(SpeechError::BadRequest),
                "{text:?} {speed}"
            );
        }
        assert_eq!(engine.spoken.borrow().len(), 2);
    }

    #[test]
    fn control_characters_never_reach_the_voice() {
        let engine = Fake::new(&[HEDDA]);
        synthesize(&engine, "Ein\0s\u{7}\r\nzwei\tdrei\u{9f}.", 1.0).unwrap();
        assert_eq!(engine.spoken.borrow()[0].1, "Eins  zwei drei.");
        assert_eq!(
            synthesize(&engine, "\0\u{1b}", 1.0),
            Err(SpeechError::BadRequest)
        );
    }

    #[test]
    fn a_sound_over_16_mb_is_not_read() {
        assert_eq!(MAX_WAV_BYTES, 16_777_216);
        assert_eq!(readable_size(MAX_WAV_BYTES), Ok(16_777_216));
        for size in [MAX_WAV_BYTES + 1, u64::from(u32::MAX) + 1] {
            assert_eq!(readable_size(size), Err(SpeechError::TooLong));
        }
    }

    #[test]
    fn errors_and_states_reach_the_webview_as_words() {
        let json = |error| serde_json::to_string(&error).unwrap();
        assert_eq!(json(SpeechError::NoVoice), r#"{"kind":"no_voice"}"#);
        assert_eq!(json(SpeechError::Failed), r#"{"kind":"failed"}"#);
        assert_eq!(json(SpeechError::TooLong), r#"{"kind":"too_long"}"#);
        assert_eq!(json(SpeechError::BadRequest), r#"{"kind":"bad_request"}"#);
        assert_eq!(
            serde_json::to_string(&[Status::Ready, Status::NoVoice]).unwrap(),
            r#"["ready","no_voice"]"#
        );
    }
}
