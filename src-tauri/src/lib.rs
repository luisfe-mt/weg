mod anki;
mod audio;
mod export;
mod keys;
mod net;
mod tts;
mod wipe;

use tauri_plugin_sql::{Migration, MigrationKind};

/// Must match `DB_URL` in src/lib/db.ts.
const DB_URL: &str = "sqlite:weg.db";

/// Every file in migrations/, in order; build.rs writes the list.
/// Append only: never edit a migration that has shipped, add the next number.
fn migrations() -> Vec<Migration> {
    include!(concat!(env!("OUT_DIR"), "/migrations.rs"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DB_URL, migrations())
                .build(),
        )
        .manage(Box::new(keys::CredentialManager) as keys::Keys)
        .manage(net::Net::default())
        .invoke_handler(tauri::generate_handler![
            keys::set_api_key,
            keys::has_api_key,
            keys::delete_api_key,
            net::set_provider,
            net::get_provider,
            net::ai_request,
            net::grammar_check,
            net::transcribe,
            audio::save_recording,
            export::save_export,
            wipe::delete_all_data,
            wipe::restart_app,
            tts::voice_status,
            tts::synthesize_speech,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use tauri::ipc::Origin;

    /// The permission check Tauri makes before it runs a command, with the capabilities as built.
    #[test]
    fn the_window_may_call_only_the_listed_commands() {
        let mut context: tauri::Context = tauri::generate_context!();
        let authority = context.runtime_authority_mut();
        let allowed = |command: &str, window: &str| {
            authority
                .resolve_access(command, window, window, &Origin::Local)
                .is_some()
        };
        for command in [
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
            // A plugin's, to see that the app's list did not replace the others.
            "plugin:sql|execute",
        ] {
            assert!(allowed(command, "main"), "{command}");
            assert!(!allowed(command, "other"), "{command} from another window");
        }
        assert!(!allowed("unlisted", "main"));
    }

    /// An in-memory database as the app would have it. sqlx, which runs the
    /// migrations in the app, turns foreign keys on.
    fn database_at(version: i64) -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.pragma_update(None, "foreign_keys", true).unwrap();
        apply(&db, 1, version);
        db
    }

    fn apply(db: &Connection, from: i64, to: i64) {
        for m in migrations() {
            if (from..=to).contains(&m.version) {
                db.execute_batch(m.sql).unwrap();
            }
        }
    }

    fn latest() -> Connection {
        database_at(i64::MAX)
    }

    fn strings(db: &Connection, sql: &str) -> Vec<String> {
        let mut statement = db.prepare(sql).unwrap();
        let rows = statement.query_map([], |row| row.get(0)).unwrap();
        rows.map(Result::unwrap).collect()
    }

    const CARD: &str = "INSERT INTO cards (item_id, direction, lemma, state, due, stability,
        difficulty, scheduled_days, learning_steps, reps, lapses, last_review)
        VALUES ('v-haus', 'production', 'Haus', 'new', '2026-01-01T00:00:00.000Z',
        0, 0, 0, 0, 0, 0, NULL)";
    const REVIEW: &str = "INSERT INTO reviews
        (item_id, direction, rating, at, day, answered_by, previous_state)
        VALUES ('v-haus', 'production', 'good', '2026-01-01T00:00:00.000Z',
        '2026-01-01', 'typed', 'new')";
    const LEDGER: &str = "INSERT INTO ledger (day, started_at, seconds, sublevel_id, skill)
        VALUES ('2026-01-01', '2026-01-01T00:00:00.000Z', 60, 'A2.2', 'srs')";

    #[test]
    fn migration_versions_are_sequential_from_one() {
        let versions: Vec<i64> = migrations().iter().map(|m| m.version).collect();
        let expected: Vec<i64> = (1..=versions.len() as i64).collect();
        assert_eq!(versions, expected);
    }

    #[test]
    fn every_table_exists_and_is_strict() {
        let db = latest();
        let tables = strings(
            &db,
            "SELECT name FROM pragma_table_list
             WHERE schema = 'main' AND strict = 1 ORDER BY name",
        );
        assert_eq!(
            tables,
            [
                "ai_calls",
                "app_meta",
                "attempts",
                "cards",
                "error_log",
                "gate_results",
                "gate_scores",
                "known_lemmas",
                "ledger",
                "reviews",
                "texts",
            ]
        );
    }

    #[test]
    fn reviews_and_ledger_are_append_only() {
        let db = latest();
        db.execute_batch(&format!("{CARD}; {REVIEW}; {LEDGER};"))
            .unwrap();

        for table in ["reviews", "ledger"] {
            for sql in [
                format!("UPDATE {table} SET day = '2000-01-01'"),
                format!("DELETE FROM {table}"),
                format!("INSERT OR REPLACE INTO {table} SELECT * FROM {table}"),
            ] {
                let error = db.execute(&sql, []).unwrap_err().to_string();
                assert!(error.contains("append-only"), "{sql}: {error}");
            }
        }
        // Appending still works.
        db.execute_batch(&format!("{REVIEW}; {LEDGER};")).unwrap();
    }

    #[test]
    fn a_ledger_with_a_visit_booked_twice_still_migrates_and_takes_no_third() {
        let db = database_at(2);
        db.execute_batch(&format!("{LEDGER}; {LEDGER};")).unwrap();
        apply(&db, 3, 3);
        db.execute_batch(LEDGER).unwrap();
        assert_eq!(
            strings(&db, "SELECT CAST(count(*) AS TEXT) FROM ledger"),
            ["2"]
        );
    }

    #[test]
    fn a_card_and_its_review_are_written_together_or_not_at_all() {
        let db = latest();
        let write = |rating: &str| {
            db.execute(
                &format!(
                    r#"INSERT INTO review_writes (card, review) VALUES (
                     '{{"itemId":"v-haus","direction":"production","lemma":"Haus","state":"new",
                       "due":"2026-01-01T00:00:00.000Z","stability":0,"difficulty":0,
                       "scheduledDays":0,"learningSteps":0,"reps":0,"lapses":0,
                       "lastReview":null,"suspended":false}}',
                     '{{"itemId":"v-haus","direction":"production","rating":"{rating}",
                       "at":"2026-01-01T00:00:00.000Z","day":"2026-01-01",
                       "answeredBy":"typed","previousState":"new"}}')"#
                ),
                [],
            )
        };
        let count = |table: &str| {
            strings(&db, &format!("SELECT CAST(count(*) AS TEXT) FROM {table}")).remove(0)
        };
        write("superb").unwrap_err();
        assert_eq!((count("cards"), count("reviews")), ("0".into(), "0".into()));
        write("good").unwrap();
        assert_eq!((count("cards"), count("reviews")), ("1".into(), "1".into()));
    }

    #[test]
    fn a_review_needs_its_card() {
        let error = latest().execute(REVIEW, []).unwrap_err().to_string();
        assert!(error.contains("FOREIGN KEY"), "{error}");
    }

    #[test]
    fn ai_calls_has_no_place_for_a_body() {
        let columns = strings(&latest(), "SELECT name FROM pragma_table_info('ai_calls')");
        assert_eq!(
            columns,
            [
                "id",
                "at",
                "role",
                "model",
                "prompt_version",
                "prompt_tokens",
                "completion_tokens",
                "latency_ms",
                "cost_estimate",
            ]
        );
    }

    #[test]
    fn attempts_takes_an_audio_path_but_not_audio() {
        let db = latest();
        let insert = |audio: &str| {
            db.execute(
                &format!(
                    "INSERT INTO attempts (at, sublevel_id, kind, task_id, response, audio_path)
                     VALUES ('2026-01-01T00:00:00.000Z', 'A2.2', 'speaking', 'ts-miete',
                     'Hallo', {audio})"
                ),
                [],
            )
        };
        insert("'recordings/1.wav'").unwrap();
        assert!(insert("x'52494646'").is_err());
    }

    /// The port types' less obvious values: several tags or none, a word that is
    /// also SQL (`right`), a lemma added twice.
    #[test]
    fn stores_error_entries_and_known_lemmas() {
        let db = latest();
        db.execute_batch(
            "INSERT INTO error_log (at, source, sublevel_id, tags, wrong, right) VALUES
             ('2026-01-01T00:00:00.000Z', 'coach', 'A2.2', '[\"case\",\"gender\"]', 'a', 'b'),
             ('2026-01-01T00:00:00.000Z', 'srs', 'A2.2', '[]', '', 'das Haus');
             INSERT OR IGNORE INTO known_lemmas (lemma) VALUES ('Haus');
             INSERT OR IGNORE INTO known_lemmas (lemma) VALUES ('Haus');",
        )
        .unwrap();
        assert_eq!(
            strings(&db, "SELECT right FROM error_log ORDER BY id"),
            ["b", "das Haus"]
        );
        assert_eq!(strings(&db, "SELECT status FROM known_lemmas"), ["known"]);
    }

    #[test]
    fn due_cards_and_ledger_days_use_their_indexes() {
        let db = latest();
        // The cards query is the one card-store.ts sends; stores.test.ts pins its text. Because of
        // the OR it walks all unsuspended cards in due order. A second index on last_review is
        // not used by SQLite here, and 10,000 cards, more than the course holds, take about 5 ms.
        for (query, params, index) in [
            (
                "SELECT item_id, direction, lemma, state, due, stability, difficulty, \
                 scheduled_days, learning_steps, reps, lapses, last_review, suspended \
                 FROM cards WHERE suspended = 0 AND (due <= $1 OR last_review > $2) \
                 ORDER BY due, item_id, direction",
                &["2026", "2027"][..],
                "cards_due",
            ),
            (
                "SELECT * FROM ledger WHERE day = '2026-01-01'",
                &[][..],
                "ledger_day",
            ),
        ] {
            let plan: String = db
                .query_row(
                    &format!("EXPLAIN QUERY PLAN {query}"),
                    rusqlite::params_from_iter(params),
                    |row| row.get(3),
                )
                .unwrap();
            assert!(plan.contains(index), "{plan}");
        }
    }

    /// An existing weg.db has only 0001 applied; upgrading must keep its data.
    #[test]
    fn upgrading_from_the_first_version_keeps_installed_at() {
        let db = database_at(1);
        db.execute(
            "UPDATE app_meta SET value = '2000-01-02 03:04:05' WHERE key = 'installed_at'",
            [],
        )
        .unwrap();
        apply(&db, 2, i64::MAX);
        assert_eq!(
            strings(&db, "SELECT value FROM app_meta WHERE key = 'installed_at'"),
            ["2000-01-02 03:04:05"]
        );
    }
}
