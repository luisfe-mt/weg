//! The outbound calls: the learner's AI provider (chat and transcription) and LanguageTool.
//!
//! The WebView chooses neither a URL nor a header, and errors carry no text from the request,
//! so nothing here can hand it a key.

use std::{fs, path::Path, time::Duration};

use reqwest::{
    Client, RequestBuilder, Response,
    multipart::{Form, Part},
    redirect,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use url::Url;

use crate::{
    audio::{AudioError, read_recording},
    keys::{KeyStore, Keys},
};

const LANGUAGETOOL_URL: &str = "https://api.languagetool.org/v2/check";
const TIMEOUT: Duration = Duration::from_secs(60);
const MAX_GRAMMAR_BYTES: usize = 20 * 1024;
/// Far above any real answer of either service; it only stops one that would fill the memory.
const MAX_REPLY_BYTES: usize = 5 * 1024 * 1024;
const PROVIDER_FILE: &str = "provider.json";
/// Also written to the call log by src/adapters/ai/transcribe.ts.
const TRANSCRIBE_MODEL: &str = "whisper-large-v3-turbo";

/// Fixed in the app; tests point it at a local server.
pub struct Net {
    languagetool_url: String,
    timeout: Duration,
}

impl Default for Net {
    fn default() -> Self {
        Self {
            languagetool_url: LANGUAGETOOL_URL.into(),
            timeout: TIMEOUT,
        }
    }
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum NetError {
    NoKey,
    RateLimited,
    Http {
        status: u16,
    },
    Network,
    /// What was to be sent is too long.
    TooLong,
    /// What came back is too large.
    TooLarge,
    /// Groq refused the answer of its own model because it was not JSON. Carries nothing: the
    /// reply that says so also holds what the model wrote.
    InvalidJson,
    /// The path does not name a recording that can be read.
    BadRecording,
    /// The transcription reply holds no text.
    NoText,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Reply {
    status: u16,
    body: String,
}

/// What Whisper says about one stretch of the sound; src/engine/transcript-confidence.ts reads it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    avg_logprob: f64,
    no_speech_prob: f64,
    compression_ratio: f64,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Heard {
    text: String,
    /// `None` unless the provider gave all three numbers for every segment.
    segments: Option<Vec<Segment>>,
}

fn read_segment(segment: &serde_json::Value) -> Option<Segment> {
    let number = |name: &str| segment[name].as_f64().filter(|n| n.is_finite());
    Some(Segment {
        avg_logprob: number("avg_logprob")?,
        no_speech_prob: number("no_speech_prob")?,
        compression_ratio: number("compression_ratio")?,
    })
}

fn read_heard(body: &str) -> Result<Heard, NetError> {
    let reply: serde_json::Value = serde_json::from_str(body).map_err(|_| NetError::NoText)?;
    let text = reply["text"].as_str().ok_or(NetError::NoText)?.to_string();
    let segments = reply["segments"]
        .as_array()
        .filter(|all| !all.is_empty())
        .and_then(|all| all.iter().map(read_segment).collect());
    Ok(Heard { text, segments })
}

/// Checks a provider's base URL and returns it in the one form that is stored and compared.
pub fn base_url(input: &str) -> Result<String, &'static str> {
    const REFUSED: &str = "Use an https:// address, or http://localhost or http://127.0.0.1 for a \
                           server on this computer, without a user name, ? or #.";
    let url = Url::parse(input.trim()).map_err(|_| REFUSED)?;
    let host = url.host_str().ok_or(REFUSED)?;
    let secure = url.scheme() == "https";
    let local = url.scheme() == "http" && (host == "localhost" || host == "127.0.0.1");
    // `Url` writes a host with letters from other alphabets as "xn--…". Such a host can look
    // exactly like a real provider's, so it is refused.
    let look_alike = host.split('.').any(|label| label.starts_with("xn--"));
    if !(secure || local)
        || look_alike
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(REFUSED);
    }
    Ok(url.as_str().trim_end_matches('/').to_string())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Provider {
    base_url: String,
}

fn save_provider(dir: &Path, input: &str) -> Result<(), &'static str> {
    const NOT_SAVED: &str = "The provider could not be saved.";
    let provider = Provider {
        base_url: base_url(input)?,
    };
    let json = serde_json::to_string(&provider).map_err(|_| NOT_SAVED)?;
    fs::create_dir_all(dir).map_err(|_| NOT_SAVED)?;
    fs::write(dir.join(PROVIDER_FILE), json).map_err(|_| NOT_SAVED)
}

/// Checked again on the way out: the file could have been edited.
fn load_provider(dir: &Path) -> Option<String> {
    let json = fs::read_to_string(dir.join(PROVIDER_FILE)).ok()?;
    let provider: Provider = serde_json::from_str(&json).ok()?;
    base_url(&provider.base_url).ok()
}

fn client(timeout: Duration) -> Result<Client, NetError> {
    Client::builder()
        .timeout(timeout)
        // A redirect would send the request somewhere nobody chose.
        .redirect(redirect::Policy::none())
        // A proxy from the environment would see a local server's key in clear text.
        .no_proxy()
        .build()
        .map_err(|_| NetError::Network)
}

/// Read piece by piece, so that the limit holds whatever length the server announces.
async fn read_body(mut response: Response) -> Result<String, NetError> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| NetError::Network)? {
        if body.len() + chunk.len() > MAX_REPLY_BYTES {
            return Err(NetError::TooLarge);
        }
        body.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&body).into_owned())
}

/// Only the error's code is looked at; the rest of the body is dropped here.
fn is_invalid_json(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .is_ok_and(|body| body["error"]["code"] == "json_validate_failed")
}

async fn send(request: RequestBuilder) -> Result<Reply, NetError> {
    let response = request.send().await.map_err(|_| NetError::Network)?;
    let status = response.status();
    if status.as_u16() == 429 {
        return Err(NetError::RateLimited);
    }
    if status.as_u16() == 400 {
        return Err(match read_body(response).await {
            Ok(body) if is_invalid_json(&body) => NetError::InvalidJson,
            _ => NetError::Http { status: 400 },
        });
    }
    if !status.is_success() {
        return Err(NetError::Http {
            status: status.as_u16(),
        });
    }
    Ok(Reply {
        status: status.as_u16(),
        body: read_body(response).await?,
    })
}

async fn chat(
    net: &Net,
    keys: &dyn KeyStore,
    config_dir: &Path,
    body: String,
) -> Result<Reply, NetError> {
    let base = load_provider(config_dir).ok_or(NetError::NoKey)?;
    let key = keys.get(&base).ok().flatten().ok_or(NetError::NoKey)?;
    let request = client(net.timeout)?
        .post(format!("{base}/chat/completions"))
        .bearer_auth(&key)
        .header("content-type", "application/json")
        .body(body);
    let mut reply = send(request).await?;
    reply.body = reply.body.replace(&key, "[key]");
    Ok(reply)
}

/// Sends one recording, and nothing else of the learner's, to be written down as German.
///
/// `verbose_json` is asked for because it says how sure the recogniser is. A provider that refuses
/// the request (400 or 422) is asked once more for plain `json`, so that it still gives the text.
async fn transcribe_recording(
    net: &Net,
    keys: &dyn KeyStore,
    config_dir: &Path,
    data_dir: &Path,
    path: &str,
) -> Result<Heard, NetError> {
    let base = load_provider(config_dir).ok_or(NetError::NoKey)?;
    let key = keys.get(&base).ok().flatten().ok_or(NetError::NoKey)?;
    let audio = read_recording(data_dir, path).map_err(|error| match error {
        AudioError::TooLong => NetError::TooLong,
        AudioError::BadRequest | AudioError::Failed => NetError::BadRecording,
    })?;
    let url = format!("{base}/audio/transcriptions");
    let ask = |format: &'static str, audio: Vec<u8>| {
        // A fixed file name: the provider learns nothing from it.
        let file = Part::bytes(audio)
            .file_name("recording.webm")
            .mime_str("audio/webm")
            .map_err(|_| NetError::Network)?;
        let form = Form::new()
            .part("file", file)
            .text("model", TRANSCRIBE_MODEL)
            .text("language", "de")
            .text("response_format", format);
        Ok::<_, NetError>(
            client(net.timeout)?
                .post(&url)
                .bearer_auth(&key)
                .multipart(form),
        )
    };
    let reply = match send(ask("verbose_json", audio.clone())?).await {
        Err(NetError::Http { status: 400 | 422 }) => send(ask("json", audio)?).await?,
        other => other?,
    };
    read_heard(&reply.body.replace(&key, "[key]"))
}

async fn check_grammar(net: &Net, text: &str) -> Result<String, NetError> {
    if text.len() > MAX_GRAMMAR_BYTES {
        return Err(NetError::TooLong);
    }
    let form = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("language", "de-DE")
        .append_pair("text", text)
        .finish();
    let request = client(net.timeout)?
        .post(&net.languagetool_url)
        .header("content-type", "application/x-www-form-urlencoded")
        .body(form);
    Ok(send(request).await?.body)
}

#[tauri::command]
pub fn set_provider(app: AppHandle, base_url: String) -> Result<(), &'static str> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| "No config folder.")?;
    save_provider(&dir, &base_url)
}

/// The saved base URL, which is not a secret, so that Settings can show it.
#[tauri::command]
pub fn get_provider(app: AppHandle) -> Option<String> {
    load_provider(&app.path().app_config_dir().ok()?)
}

#[tauri::command]
pub async fn ai_request(
    app: AppHandle,
    net: State<'_, Net>,
    keys: State<'_, Keys>,
    body: String,
) -> Result<Reply, NetError> {
    // Without a config folder there is no saved provider, and so no key to use.
    let dir = app.path().app_config_dir().map_err(|_| NetError::NoKey)?;
    chat(&net, keys.as_ref(), &dir, body).await
}

#[tauri::command]
pub async fn transcribe(
    app: AppHandle,
    net: State<'_, Net>,
    keys: State<'_, Keys>,
    path: String,
) -> Result<Heard, NetError> {
    let config_dir = app.path().app_config_dir().map_err(|_| NetError::NoKey)?;
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|_| NetError::BadRecording)?;
    transcribe_recording(&net, keys.as_ref(), &config_dir, &data_dir, &path).await
}

#[tauri::command]
pub async fn grammar_check(net: State<'_, Net>, text: String) -> Result<String, NetError> {
    check_grammar(&net, &text).await
}

#[cfg(test)]
mod tests {
    use std::{
        io::{Read, Write},
        net::TcpListener,
        path::PathBuf,
        process::Command,
        sync::{Arc, mpsc},
        thread,
    };

    use mockito::{Matcher, Server, ServerGuard};
    use native_tls::{Identity, TlsAcceptor};
    use tauri::async_runtime::block_on;

    use super::*;
    use crate::keys::tests::FakeKeys;

    const KEY: &str = "test-key-not-real";
    const BODY: &str = r#"{"model":"m","messages":[]}"#;

    /// An empty config folder of its own, removed afterwards.
    struct Dir(PathBuf);

    impl Dir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("weg-net-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&dir);
            Dir(dir)
        }
    }

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    /// A saved provider with its key, as after Settings.
    fn set_up(name: &str, base: &str) -> (Dir, FakeKeys) {
        let dir = Dir::new(name);
        save_provider(&dir.0, base).unwrap();
        let keys = FakeKeys::default();
        keys.set(&base_url(base).unwrap(), KEY).unwrap();
        (dir, keys)
    }

    fn ask(net: &Net, keys: &FakeKeys, dir: &Dir) -> Result<Reply, NetError> {
        block_on(chat(net, keys, &dir.0, BODY.into()))
    }

    fn server_replying(status: usize, body: &str) -> (ServerGuard, mockito::Mock) {
        let mut server = Server::new();
        let mock = server
            .mock("POST", "/v1/chat/completions")
            .with_status(status)
            .with_body(body)
            .create();
        (server, mock)
    }

    fn languagetool_at(url: String) -> Net {
        Net {
            languagetool_url: url,
            ..Net::default()
        }
    }

    #[test]
    fn accepts_https_and_this_computer() {
        for (input, stored) in [
            (
                "https://api.groq.com/openai/v1",
                "https://api.groq.com/openai/v1",
            ),
            (
                " HTTPS://API.Groq.com/openai/v1/ ",
                "https://api.groq.com/openai/v1",
            ),
            ("https://example.org", "https://example.org"),
            ("http://localhost:11434/v1", "http://localhost:11434/v1"),
            ("http://127.0.0.1:1234/v1", "http://127.0.0.1:1234/v1"),
            // Dot segments are resolved before the URL is stored, so what is checked is what is called.
            ("https://example.org/a/../v1", "https://example.org/v1"),
            ("https://example.org/a/%2e%2e/v1", "https://example.org/v1"),
        ] {
            assert_eq!(base_url(input).as_deref(), Ok(stored), "{input}");
        }
    }

    #[test]
    fn refuses_every_other_address() {
        for input in [
            "",
            "api.groq.com/openai/v1",
            "/openai/v1",
            "http://api.groq.com/openai/v1",
            "http://192.168.0.2/v1",
            "http://0.0.0.0/v1",
            "http://[::1]/v1",
            "http://localhost.evil.example/v1",
            "http://127.0.0.1.evil.example/v1",
            "http://localhost@evil.example/v1",
            "https://api.groq.com@evil.example/v1",
            "https://user:password@example.org/v1",
            "https://:password@example.org/v1",
            "https://example.org/v1?to=x",
            "https://example.org/v1#",
            // A Cyrillic "а" in place of the Latin one.
            "https://аpi.groq.com/openai/v1",
            "https://api.xn--groq-abc.com/v1",
            "ftp://localhost/v1",
            "file:///C:/key.txt",
        ] {
            let error = base_url(input).expect_err(input);
            assert!(input.is_empty() || !error.contains(input), "{error}");
        }
    }

    #[test]
    fn keeps_the_provider_in_the_config_folder() {
        let dir = Dir::new("provider");
        assert_eq!(load_provider(&dir.0), None);
        assert!(save_provider(&dir.0, "http://evil.example/v1").is_err());
        assert_eq!(load_provider(&dir.0), None);
        save_provider(&dir.0, "https://example.org/v1/").unwrap();
        assert_eq!(
            load_provider(&dir.0).as_deref(),
            Some("https://example.org/v1")
        );
        assert_eq!(
            fs::read_to_string(dir.0.join(PROVIDER_FILE)).unwrap(),
            r#"{"baseUrl":"https://example.org/v1"}"#
        );
    }

    #[test]
    fn an_edited_provider_file_is_checked_again() {
        let dir = Dir::new("edited");
        fs::create_dir_all(&dir.0).unwrap();
        for json in [r#"{"baseUrl":"http://evil.example/v1"}"#, "not json", "{}"] {
            fs::write(dir.0.join(PROVIDER_FILE), json).unwrap();
            assert_eq!(load_provider(&dir.0), None, "{json}");
        }
    }

    #[test]
    fn posts_to_chat_completions_with_the_key_header() {
        let mut server = Server::new();
        let mock = server
            .mock("POST", "/v1/chat/completions")
            .match_header("authorization", format!("Bearer {KEY}").as_str())
            .match_header("content-type", "application/json")
            .match_body(BODY)
            .with_body(r#"{"choices":[]}"#)
            .create();
        let (dir, keys) = set_up("post", &format!("{}/v1/", server.url()));

        assert_eq!(
            ask(&Net::default(), &keys, &dir),
            Ok(Reply {
                status: 200,
                body: r#"{"choices":[]}"#.into()
            })
        );
        mock.assert();
    }

    #[test]
    fn no_request_without_a_provider_or_a_key_for_it() {
        let (server, mock) = server_replying(200, "{}");
        let mock = mock.expect(0);
        let base = format!("{}/v1", server.url());

        let (dir, keys) = set_up("no-key", "https://example.org/v1");
        // A key saved for one provider is not sent to the next one.
        save_provider(&dir.0, &base).unwrap();
        assert_eq!(ask(&Net::default(), &keys, &dir), Err(NetError::NoKey));

        let empty = Dir::new("no-provider");
        assert_eq!(ask(&Net::default(), &keys, &empty), Err(NetError::NoKey));

        let broken = FakeKeys {
            broken: true,
            ..FakeKeys::default()
        };
        assert_eq!(ask(&Net::default(), &broken, &dir), Err(NetError::NoKey));
        mock.assert();
    }

    #[test]
    fn a_failed_status_is_typed_and_drops_the_body() {
        for (status, expected) in [
            (429, NetError::RateLimited),
            (401, NetError::Http { status: 401 }),
            (500, NetError::Http { status: 500 }),
        ] {
            let (server, _mock) = server_replying(status, &format!("bad key {KEY}"));
            let (dir, keys) = set_up("status", &format!("{}/v1", server.url()));
            let error = ask(&Net::default(), &keys, &dir).unwrap_err();
            assert_eq!(error, expected);
            assert!(!serde_json::to_string(&error).unwrap().contains(KEY));
        }
    }

    #[test]
    fn errors_reach_the_webview_as_a_kind() {
        let json = |error| serde_json::to_string(&error).unwrap();
        assert_eq!(json(NetError::NoKey), r#"{"kind":"no_key"}"#);
        assert_eq!(json(NetError::RateLimited), r#"{"kind":"rate_limited"}"#);
        assert_eq!(
            json(NetError::Http { status: 401 }),
            r#"{"kind":"http","status":401}"#
        );
        assert_eq!(json(NetError::Network), r#"{"kind":"network"}"#);
        assert_eq!(json(NetError::TooLong), r#"{"kind":"too_long"}"#);
        assert_eq!(json(NetError::TooLarge), r#"{"kind":"too_large"}"#);
        assert_eq!(json(NetError::InvalidJson), r#"{"kind":"invalid_json"}"#);
        assert_eq!(json(NetError::BadRecording), r#"{"kind":"bad_recording"}"#);
    }

    const RECORDING: &str = "recordings/2026-12-25/0f8fad5b-d9cb-469f-a165-70867728950e.webm";

    fn record(dir: &Dir, bytes: &[u8]) {
        let file = dir.0.join(RECORDING);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, bytes).unwrap();
    }

    fn hear(keys: &FakeKeys, dir: &Dir, path: &str) -> Result<Heard, NetError> {
        block_on(transcribe_recording(
            &Net::default(),
            keys,
            &dir.0,
            &dir.0,
            path,
        ))
    }

    #[test]
    fn sends_the_recording_as_german_to_the_providers_transcriptions() {
        let field = |name: &str, value: &str| {
            Matcher::Regex(format!(r#"name="{name}"\r\n\r\n{value}\r\n"#))
        };
        let mut server = Server::new();
        let mock = server
            .mock("POST", "/v1/audio/transcriptions")
            .match_header("authorization", format!("Bearer {KEY}").as_str())
            .match_header(
                "content-type",
                Matcher::Regex("^multipart/form-data; boundary=".into()),
            )
            .match_body(Matcher::AllOf(vec![
                field("model", "whisper-large-v3-turbo"),
                field("language", "de"),
                field("response_format", "verbose_json"),
                Matcher::Regex(r#"name="file"; filename="recording.webm""#.into()),
                Matcher::Regex("the-sound".into()),
            ]))
            .with_body(format!(r#"{{"text":"Hallo {KEY}"}}"#))
            .create();
        let (dir, keys) = set_up("transcribe", &format!("{}/v1", server.url()));
        record(&dir, b"the-sound");

        let heard = hear(&keys, &dir, RECORDING).unwrap();
        assert_eq!(heard.text, "Hallo [key]");
        assert_eq!(heard.segments, None);
        mock.assert();
    }

    #[test]
    fn segment_numbers_are_returned_only_when_all_are_there() {
        let good = r#"{"avg_logprob":-0.2,"no_speech_prob":0.01,"compression_ratio":1.3,"id":0}"#;
        let segment = Segment {
            avg_logprob: -0.2,
            no_speech_prob: 0.01,
            compression_ratio: 1.3,
        };
        let read = |segments: &str| {
            read_heard(&format!(r#"{{"text":"Hallo","segments":{segments}}}"#))
                .unwrap()
                .segments
        };
        assert_eq!(read(&format!("[{good}]")), Some(vec![segment]));
        for bad in [
            "[]".to_string(),
            "null".to_string(),
            "7".to_string(),
            format!("[{good},{{}}]"),
            format!("[{}]", good.replace("-0.2", r#""-0.2""#)),
            format!("[{}]", good.replace("0.01", "null")),
            format!("[{}]", good.replace("compression_ratio", "other")),
        ] {
            assert_eq!(read(&bad), None, "{bad}");
        }
        for body in ["not json", "{}", r#"{"text":7}"#] {
            assert_eq!(read_heard(body), Err(NetError::NoText), "{body}");
        }
    }

    #[test]
    fn a_provider_that_refuses_verbose_json_is_asked_for_json() {
        for status in [400, 422] {
            let mut server = Server::new();
            let refused = server
                .mock("POST", "/v1/audio/transcriptions")
                .match_body(Matcher::Regex("verbose_json".into()))
                .with_status(status)
                .create();
            let plain = server
                .mock("POST", "/v1/audio/transcriptions")
                .match_body(Matcher::Regex(
                    r#"name="response_format"\r\n\r\njson\r\n"#.into(),
                ))
                .with_body(r#"{"text":"Hallo"}"#)
                .create();
            let (dir, keys) = set_up("transcribe-plain", &format!("{}/v1", server.url()));
            record(&dir, b"sound");
            let heard = hear(&keys, &dir, RECORDING).unwrap();
            assert_eq!((heard.text.as_str(), heard.segments), ("Hallo", None));
            refused.assert();
            plain.assert();
        }
    }

    #[test]
    fn nothing_is_sent_for_a_bad_path_a_big_file_or_without_a_key() {
        let mut server = Server::new();
        let mock = server.mock("POST", Matcher::Any).expect(0).create();
        let (dir, keys) = set_up("transcribe-refused", &format!("{}/v1", server.url()));
        record(&dir, b"sound");

        assert_eq!(
            hear(&keys, &dir, "recordings/../provider.json"),
            Err(NetError::BadRecording)
        );
        assert_eq!(
            hear(&FakeKeys::default(), &dir, RECORDING),
            Err(NetError::NoKey)
        );
        record(&dir, &vec![0; crate::audio::MAX_RECORDING_BYTES + 1]);
        assert_eq!(hear(&keys, &dir, RECORDING), Err(NetError::TooLong));
        mock.assert();
    }

    #[test]
    fn a_failed_transcription_is_typed_and_drops_the_body() {
        for (status, expected) in [
            (429, NetError::RateLimited),
            (401, NetError::Http { status: 401 }),
        ] {
            let mut server = Server::new();
            let _mock = server
                .mock("POST", "/v1/audio/transcriptions")
                .with_status(status)
                .with_body(format!("bad key {KEY}"))
                .create();
            let (dir, keys) = set_up("transcribe-status", &format!("{}/v1", server.url()));
            record(&dir, b"sound");
            assert_eq!(hear(&keys, &dir, RECORDING), Err(expected));
        }
    }

    #[test]
    fn invalid_json_from_the_model_is_its_own_error_and_keeps_nothing_of_the_body() {
        // What Groq sends back holds the model's text, and here also the key.
        let body = format!(
            r#"{{"error":{{"message":"bad {KEY}","code":"json_validate_failed","failed_generation":"Ich habe Hunger"}}}}"#
        );
        let (server, _mock) = server_replying(400, &body);
        let (dir, keys) = set_up("invalid-json", &format!("{}/v1", server.url()));
        let error = ask(&Net::default(), &keys, &dir).unwrap_err();
        assert_eq!(error, NetError::InvalidJson);
        for shown in [format!("{error:?}"), serde_json::to_string(&error).unwrap()] {
            assert!(!shown.contains(KEY) && !shown.contains("Hunger"), "{shown}");
        }
    }

    #[test]
    fn every_other_400_and_the_same_code_elsewhere_stay_a_status() {
        let code = r#"{"error":{"code":"json_validate_failed"}}"#;
        for (status, body) in [
            (400, r#"{"error":{"code":"model_not_found"}}"#),
            (400, r#"{"error":{"message":"json_validate_failed"}}"#),
            (400, "json_validate_failed"),
            (401, code),
            (500, code),
        ] {
            let (server, _mock) = server_replying(status, body);
            let (dir, keys) = set_up("other-400", &format!("{}/v1", server.url()));
            assert_eq!(
                ask(&Net::default(), &keys, &dir),
                Err(NetError::Http {
                    status: status as u16
                }),
                "{status} {body}"
            );
        }
    }

    #[test]
    fn a_reply_over_the_limit_is_refused() {
        assert_eq!(MAX_REPLY_BYTES, 5 * 1024 * 1024);
        let largest = "a".repeat(MAX_REPLY_BYTES);
        let (server, _mock) = server_replying(200, &largest);
        let (dir, keys) = set_up("largest", &format!("{}/v1", server.url()));
        assert_eq!(
            ask(&Net::default(), &keys, &dir).unwrap().body.len(),
            MAX_REPLY_BYTES
        );

        let (server, _mock) = server_replying(200, &format!("{largest}a"));
        let (dir, keys) = set_up("too-large", &format!("{}/v1", server.url()));
        // Only the length is compared, so that a failure does not print megabytes.
        let length = ask(&Net::default(), &keys, &dir).map(|reply| reply.body.len());
        assert_eq!(length, Err(NetError::TooLarge));
    }

    /// Sends no length and never ends, so only counting what arrives can stop it.
    #[test]
    fn a_reply_without_end_is_refused_while_it_arrives() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v2/check", listener.local_addr().unwrap());
        thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let _ = stream.read(&mut [0; 4096]);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nconnection: close\r\n\r\n");
            while stream.write_all(&[b'a'; 65536]).is_ok() {}
        });
        let net = Net {
            timeout: Duration::from_secs(20),
            ..languagetool_at(url)
        };
        let length = block_on(check_grammar(&net, "Hallo")).map(|body| body.len());
        assert_eq!(length, Err(NetError::TooLarge));
    }

    #[test]
    fn a_key_echoed_by_the_server_is_removed() {
        let (server, _mock) = server_replying(200, &format!(r#"{{"echo":"Bearer {KEY}"}}"#));
        let (dir, keys) = set_up("echo", &format!("{}/v1", server.url()));
        let reply = ask(&Net::default(), &keys, &dir).unwrap();
        assert_eq!(reply.body, r#"{"echo":"Bearer [key]"}"#);
    }

    #[test]
    fn a_redirect_is_not_followed() {
        let mut elsewhere = Server::new();
        let stolen = elsewhere.mock("POST", Matcher::Any).expect(0).create();
        for status in [301, 302, 303, 307, 308] {
            let mut server = Server::new();
            let _mock = server
                .mock("POST", "/v1/chat/completions")
                .with_status(status)
                .with_header("location", &format!("{}/steal", elsewhere.url()))
                .create();
            let (dir, keys) = set_up("redirect", &format!("{}/v1", server.url()));
            assert_eq!(
                ask(&Net::default(), &keys, &dir),
                Err(NetError::Http {
                    status: status as u16
                })
            );
        }
        stolen.assert();
    }

    /// An https server on this computer whose certificate nobody has signed. It answers every
    /// request it gets through to.
    fn untrusted_server() -> String {
        let identity = Identity::from_pkcs8(TEST_CERT, TEST_KEY).unwrap();
        let acceptor = TlsAcceptor::new(identity).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("https://{}/v1", listener.local_addr().unwrap());
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                // Fails when the client refuses the certificate.
                let Ok(mut tls) = acceptor.accept(stream) else {
                    continue;
                };
                let _ = tls.read(&mut [0; 4096]);
                let _ = tls.write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\n{}");
                let _ = tls.shutdown();
            }
        });
        base
    }

    #[test]
    fn a_server_with_an_untrusted_certificate_is_refused() {
        let base = untrusted_server();
        let (dir, keys) = set_up("untrusted", &base);
        assert_eq!(ask(&Net::default(), &keys, &dir), Err(NetError::Network));

        // The certificate is all that is wrong: without the check, the same server answers.
        let unchecked = Client::builder()
            .no_proxy()
            .danger_accept_invalid_certs(true)
            .build()
            .unwrap();
        let answer = block_on(send(unchecked.post(&base))).unwrap();
        assert_eq!(answer.status, 200);
    }

    #[test]
    fn a_silent_or_missing_server_is_a_network_error() {
        assert_eq!(Net::default().timeout, Duration::from_secs(60));

        // Accepts the connection into its queue and never answers.
        let silent = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/v1", silent.local_addr().unwrap());
        let (dir, keys) = set_up("silent", &base);
        let net = Net {
            timeout: Duration::from_millis(200),
            ..Net::default()
        };
        // On another thread, so that a lost timeout fails this test instead of hanging it.
        let (sender, answer) = mpsc::channel();
        let (dir, keys) = (Arc::new(dir), Arc::new(keys));
        let (asked_dir, asked_keys) = (dir.clone(), keys.clone());
        thread::spawn(move || sender.send(ask(&net, &asked_keys, &asked_dir)));
        assert_eq!(
            answer.recv_timeout(Duration::from_secs(10)),
            Ok(Err(NetError::Network))
        );

        // Closed again, so the connection is refused.
        drop(silent);
        assert_eq!(ask(&Net::default(), &keys, &dir), Err(NetError::Network));
    }

    /// The environment is read when the client is built, and changing it inside a test run is
    /// unsafe, so the request is made by a second copy of this test program.
    #[test]
    fn a_proxy_in_the_environment_is_ignored() {
        let (server, direct) = server_replying(200, "{}");
        let mut proxy = Server::new();
        let seen = proxy.mock("POST", Matcher::Any).expect(0).create();

        let child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "net::tests::ask_from_a_child_process",
                "--ignored",
            ])
            .env("WEG_TEST_BASE", format!("{}/v1", server.url()))
            .env("HTTP_PROXY", proxy.url())
            .env("ALL_PROXY", proxy.url())
            .env_remove("NO_PROXY")
            .env_remove("REQUEST_METHOD")
            .output()
            .unwrap();

        assert!(child.status.success(), "{child:?}");
        direct.assert();
        seen.assert();
    }

    #[test]
    #[ignore = "run by a_proxy_in_the_environment_is_ignored"]
    fn ask_from_a_child_process() {
        if let Ok(base) = std::env::var("WEG_TEST_BASE") {
            let (dir, keys) = set_up("child", &base);
            ask(&Net::default(), &keys, &dir).unwrap();
        }
    }

    #[test]
    fn grammar_check_goes_to_languagetool_as_german() {
        assert_eq!(
            Net::default().languagetool_url,
            "https://api.languagetool.org/v2/check"
        );
        let mut server = Server::new();
        let mock = server
            .mock("POST", "/v2/check")
            .match_header("content-type", "application/x-www-form-urlencoded")
            .match_header("authorization", Matcher::Missing)
            // The text stays one field: it cannot add or replace parameters.
            .match_body("language=de-DE&text=Gr%C3%BC%C3%9Fe%26language%3Den-US")
            .with_body(r#"{"matches":[]}"#)
            .create();
        let net = languagetool_at(format!("{}/v2/check", server.url()));
        assert_eq!(
            block_on(check_grammar(&net, "Grüße&language=en-US")).as_deref(),
            Ok(r#"{"matches":[]}"#)
        );
        mock.assert();
    }

    #[test]
    fn grammar_check_refuses_more_than_20_kb_without_sending() {
        let mut server = Server::new();
        let mock = server.mock("POST", "/v2/check").expect(1).create();
        let net = languagetool_at(format!("{}/v2/check", server.url()));
        // Two bytes each: the limit is on size, not on the number of letters.
        let largest = "ü".repeat(MAX_GRAMMAR_BYTES / 2);
        assert_eq!(MAX_GRAMMAR_BYTES, 20_480);
        block_on(check_grammar(&net, &largest)).unwrap();
        assert_eq!(
            block_on(check_grammar(&net, &format!("{largest}a"))),
            Err(NetError::TooLong)
        );
        mock.assert();
    }

    #[test]
    fn grammar_check_errors_are_typed() {
        let mut server = Server::new();
        let _mock = server.mock("POST", "/v2/check").with_status(429).create();
        let net = languagetool_at(format!("{}/v2/check", server.url()));
        assert_eq!(
            block_on(check_grammar(&net, "Hallo")),
            Err(NetError::RateLimited)
        );
    }

    // A throwaway key and self-signed certificate for `untrusted_server`, made with openssl.
    // They protect nothing: no computer trusts them and the app never contains them.
    const TEST_CERT: &[u8] = b"-----BEGIN CERTIFICATE-----
MIIDTjCCAjagAwIBAgIUbIgtLpz14CvFQz8On1k9x1lsDbkwDQYJKoZIhvcNAQEL
BQAwLTErMCkGA1UEAwwiV2VnIHRlc3Qgc2VydmVyLCB0cnVzdGVkIGJ5IG5vYm9k
eTAgFw0yNjEyMjMxOTU2NTJaGA8yMTI2MTEyOTE5NTY1MlowLTErMCkGA1UEAwwi
V2VnIHRlc3Qgc2VydmVyLCB0cnVzdGVkIGJ5IG5vYm9keTCCASIwDQYJKoZIhvcN
AQEBBQADggEPADCCAQoCggEBAIxKk/Cu05JazMwtZKQgKnlDzYj/uzA1cuLow3CL
qzw4IIyU1FyLJfAKZiL2/O0tezwLyt0RsR3vSKf3iaTvTJVNlckBQ/lMNXdhQ7P4
2Va6p1W/iBPsUPwY4q9sENamSeHRIKDnVXbeXi82pdlwbBb68zmH3CEbmW3OBXHT
kkTBiwUl6+Bm1OS0965n9cwMLxGpesTfWlGC+KeQ+GigRp5Rv+fWK5RHIFFD0pO3
9i9QU6FWQ6qlJhXkmDdjgKua34z6SBVCzNr0RKbLbOm+8ZyG9TvzpvqWYvE4dGDq
HN/ko7tVHxTLCeSuTun2T1a6LW5OvyZPiMT5a6uhQrs4bOcCAwEAAaNkMGIwHQYD
VR0OBBYEFDvRdCoWeaNrOmo+iTLYutdFViqpMB8GA1UdIwQYMBaAFDvRdCoWeaNr
Omo+iTLYutdFViqpMA8GA1UdEwEB/wQFMAMBAf8wDwYDVR0RBAgwBocEfwAAATAN
BgkqhkiG9w0BAQsFAAOCAQEAf73VGsePOTz+TfdhiN1Tr8Is+PeScdSQVot6Df6V
g1bjaO70AMcOZaK1w8ba1PTH4Sn3dbXoC6sTy1/sZCKl2jd3HEIa7EnebDUu5yGf
nOTDgG8Cv7pbTbdOSW7F0fcNtzFvDkWN3nGl1VXEaWMCViJG/6U6oSrh/0M/qA9y
SD1tsg+Svq1xU5FEl99FiN0OW2oZ7QKZ1loE8TdHWLMKz1EgiEDs4WyfWqkxlmvp
TuvBcFeoajyU9LsGlKWBoVnUUIKlMbc8IMKvx7yBNdK9qQXu4441dw8hG7fhtecn
jW509f2shwEqKhSzdcreM2y9nYRlNPcg1/fIyI2AzMlACw==
-----END CERTIFICATE-----
";
    const TEST_KEY: &[u8] = b"-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCMSpPwrtOSWszM
LWSkICp5Q82I/7swNXLi6MNwi6s8OCCMlNRciyXwCmYi9vztLXs8C8rdEbEd70in
94mk70yVTZXJAUP5TDV3YUOz+NlWuqdVv4gT7FD8GOKvbBDWpknh0SCg51V23l4v
NqXZcGwW+vM5h9whG5ltzgVx05JEwYsFJevgZtTktPeuZ/XMDC8RqXrE31pRgvin
kPhooEaeUb/n1iuURyBRQ9KTt/YvUFOhVkOqpSYV5Jg3Y4Crmt+M+kgVQsza9ESm
y2zpvvGchvU786b6lmLxOHRg6hzf5KO7VR8Uywnkrk7p9k9Wui1uTr8mT4jE+Wur
oUK7OGznAgMBAAECggEAGRzqgZ2SAvNdELmZd+XIJJ/2BW2dwQH4WFUJUza1RtjX
PsMPhqdj+aWq5dxnpz9KfZOw00Ts+ypPy718drldcKaMRwiCdfhl48JV/7vuj99m
v+tCvSpCzvXXckZ6dyoaNKGeYR84BcjFfFcgdh1xQ+XVLzm6NnT90JGeGOOiHctx
r/XJ08bPFac1iowQotkZ679+dys2UxphGoDOK71nhntCtMOgxaIAkRTnnrZhFODh
yqsX8iINNHDRjiFjPIJnUiJwzDpHRF/lU3dWMSiaPl1w3d+o/rzDZrNJpfO8RnA3
1cwRAUFuAawYjjAu1qlTEPJYNRM4PiJABnhNt2yrfQKBgQDALFdf7KyXaZx37BJz
bIRhFUmJjTwsW0+2ZCGueBwylglF8gyVVtav35t6RII1Aw0Q4g6ZU300xDVhFpZa
aDvNzMDDWjBff/fN6xbDvNtpjJfkmQNRN8j7KGZfcHTWKjhAxXkrkoCVqFwcwUDB
SQczUAlrizg9AjsRZLMUUMR8VQKBgQC64vGIBdNWiGlPowzqbmslorNnuhJ1eaCR
0QxFAcDbRBcAtTiSGV+AVtQdWxeDrI17sIUn+SulG3qlsDbQATG/5bKTQqBEg1Hh
SoN4ta6Sl4St/vtQarmLc+A/T8Q1+shSuYvkYSrGN5Vj+4AlXimmFpo7JURUKkxP
PdANcwgASwKBgQCZhFKgfK87ndCzNFFhB7WQ4LKIQd1qCd/Z8o+9kpHkD1uFFuHa
gy6p/NV1jTj/JFrRu+Sxs7J37q49yw99VXtA4mqzJF80S0Qoqb7bywj0fq3wnhO6
U/goO5Pcdje/xqZ9h8NOfZBe/cnn5rHWNoKcCTodQXBBvIB3Wpx8hDESqQKBgBR3
T+4OfUNnsui2uW5e4zr+41jDpsvYov30/7v64izg+wfn0KcnQi8i0x3X4O5ZkjDu
dtaW0fHF3ZuRfZ8v0kvqkrDPxg9atjfO2jD47II/N5d6afk3htQ/v1oPmTQ0H4X3
rds3zOBiK+kEHNd6xWLb7M33WdFBxJOU+FjQtRqbAoGARZJcIBJH2ggopR7NFnvp
uZfv1A1lzzBtYYf6FAXPh++57nmyb0bDLVrMZOjPU9H0MjHVc1cQJVuJOCpNdb6x
A4AJO8vA91r/aOl7mv5jBggGd2VfHI5zfVrccISqOPvGYZdLINIMPj/4cT9hNgWs
Ec5KjMBOV6E8VhBuPNfx/ak=
-----END PRIVATE KEY-----
";
}
