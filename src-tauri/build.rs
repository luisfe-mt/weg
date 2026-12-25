use std::{env, fs, path::PathBuf};

/// The app's own commands. Listing them makes each one need an `allow-…` line in
/// capabilities/default.json. A new command goes here, there and into lib.rs.
const COMMANDS: &[&str] = &[
    "set_api_key",
    "has_api_key",
    "delete_api_key",
    "set_provider",
    "get_provider",
    "ai_request",
    "grammar_check",
    "transcribe",
    "save_recording",
    "save_export",
    "delete_all_data",
    "restart_app",
    "voice_status",
    "synthesize_speech",
];

fn main() {
    write_migration_list();
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("run the Tauri build script");
}

/// Turns migrations/NNNN_name.sql into the list lib.rs includes, so that adding a
/// migration means adding a file. A failure here stops the build, never the app.
fn write_migration_list() {
    println!("cargo:rerun-if-changed=migrations");
    let root = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("set by cargo"));

    let mut files: Vec<(i64, String, PathBuf)> = fs::read_dir(root.join("migrations"))
        .expect("read migrations/")
        .map(|entry| entry.expect("read migrations/").path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "sql"))
        .map(|path| {
            // A misnamed file must not be skipped silently.
            let (version, name) = path
                .file_stem()
                .and_then(|stem| stem.to_str())
                .and_then(|stem| stem.split_once('_'))
                .filter(|(number, _)| number.len() == 4)
                .and_then(|(number, name)| Some((number.parse().ok()?, name.to_string())))
                .unwrap_or_else(|| panic!("{} is not named NNNN_name.sql", path.display()));
            (version, name, path)
        })
        .collect();
    files.sort();

    let entries: String = files
        .iter()
        .map(|(version, name, path)| {
            format!(
                "Migration {{ version: {version}, description: {name:?}, \
                 sql: include_str!({path:?}), kind: MigrationKind::Up }},\n"
            )
        })
        .collect();

    let out = PathBuf::from(env::var("OUT_DIR").expect("set by cargo"));
    fs::write(out.join("migrations.rs"), format!("vec![\n{entries}]\n"))
        .expect("write migrations.rs");
}
