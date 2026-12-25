//! Builds an Anki package (`.apkg`): a zip holding `collection.anki2`, an SQLite collection in
//! Anki's schema version 11, and `media`, an empty list. The schema is written from its public
//! description (AnkiDroid wiki, "Database Structure"); no code of Anki's is used.
//!
//! Every word is a new card in Anki: review dates are not carried over.

use std::io::{Cursor, Write};

use rusqlite::{Connection, DatabaseName, params};
use serde::Deserialize;
use serde_json::json;
use sha1::{Digest, Sha1};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

/// One card. The fields are HTML, already escaped by the WebView side.
#[derive(Deserialize)]
pub struct Note {
    /// The same for the same card in every export, so that Anki updates it and does not double it.
    pub id: String,
    pub front: String,
    pub back: String,
}

/// Fixed for good: Anki knows Weg's note type and deck again by these numbers.
const MODEL_ID: i64 = 1_734_000_000_001;
const DECK_ID: i64 = 1_734_000_000_002;

const SCHEMA: &str = "
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null,
  scm integer not null, ver integer not null, dty integer not null, usn integer not null,
  ls integer not null, conf text not null, models text not null, decks text not null,
  dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null,
  mod integer not null, usn integer not null, tags text not null, flds text not null,
  sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null,
  ord integer not null, mod integer not null, usn integer not null, type integer not null,
  queue integer not null, due integer not null, ivl integer not null, factor integer not null,
  reps integer not null, lapses integer not null, left integer not null, odue integer not null,
  odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null,
  ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null,
  time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn ON notes (usn);
CREATE INDEX ix_cards_usn ON cards (usn);
CREATE INDEX ix_revlog_usn ON revlog (usn);
CREATE INDEX ix_cards_nid ON cards (nid);
CREATE INDEX ix_cards_sched ON cards (did, queue, due);
CREATE INDEX ix_revlog_cid ON revlog (cid);
CREATE INDEX ix_notes_csum ON notes (csum);
";

/// A number from a text: the same every time. Anki reads an id as the millisecond the card was
/// added, so all of them lie between September 2001 and September 2020, never in the future.
fn number(text: &str) -> i64 {
    let hash = Sha1::digest(text.as_bytes());
    let mut eight = [0; 8];
    eight.copy_from_slice(&hash[..8]);
    1_000_000_000_000 + (u64::from_be_bytes(eight) % 600_000_000_000) as i64
}

/// The checksum of the first field, to find duplicates: the first 8 hex digits of its SHA-1. The
/// public description does not say what is done with tags or entities; tags are left out here,
/// entities stay.
fn checksum(text: &str) -> i64 {
    let hash = Sha1::digest(text.as_bytes());
    i64::from(u32::from_be_bytes([hash[0], hash[1], hash[2], hash[3]]))
}

fn without_tags(html: &str) -> String {
    let mut inside = false;
    html.chars()
        .filter(|&c| match c {
            '<' => {
                inside = true;
                false
            }
            '>' => {
                inside = false;
                false
            }
            _ => !inside,
        })
        .collect()
}

fn note_type() -> serde_json::Value {
    let field = |name: &str, ord: u8| {
        json!({"name": name, "ord": ord, "sticky": false, "rtl": false, "font": "Arial",
               "size": 20, "media": []})
    };
    json!({
        "id": MODEL_ID, "name": "Weg", "type": 0, "mod": 1_734_000_000, "usn": -1, "sortf": 0,
        "did": DECK_ID, "tags": [], "vers": [], "req": [[0, "any", [0]]],
        "flds": [field("Front", 0), field("Back", 1)],
        "tmpls": [{"name": "Card 1", "ord": 0, "qfmt": "{{Front}}",
                   "afmt": "{{FrontSide}}<hr id=answer>{{Back}}", "did": null,
                   "bqfmt": "", "bafmt": ""}],
        "css": ".card { font-family: Arial; font-size: 24px; text-align: center; }",
        "latexPre": "", "latexPost": ""
    })
}

fn deck(id: i64, name: &str) -> serde_json::Value {
    json!({
        "id": id, "name": name, "mod": 1_734_000_000, "usn": -1, "desc": "", "dyn": 0,
        "conf": 1, "collapsed": false, "browserCollapsed": false, "extendNew": 0,
        "extendRev": 0, "lrnToday": [0, 0], "revToday": [0, 0], "newToday": [0, 0],
        "timeToday": [0, 0]
    })
}

fn deck_options() -> serde_json::Value {
    json!({"1": {
        "id": 1, "name": "Default", "mod": 0, "usn": 0, "maxTaken": 60, "autoplay": true,
        "timer": 0, "replayq": true, "dyn": false,
        "new": {"delays": [1, 10], "ints": [1, 4, 0], "initialFactor": 2500, "order": 1,
                "perDay": 20, "bury": false},
        "rev": {"perDay": 200, "ease4": 1.3, "ivlFct": 1, "maxIvl": 36500, "bury": false},
        "lapse": {"delays": [10], "mult": 0, "minInt": 1, "leechFails": 8, "leechAction": 0}
    }})
}

/// The collection as the bytes of an SQLite file. `now` is in seconds: Anki replaces a note it
/// already has only with a newer one.
fn collection(notes: &[Note], now: i64) -> rusqlite::Result<Vec<u8>> {
    let db = Connection::open_in_memory()?;
    db.execute_batch(SCHEMA)?;
    let mid = MODEL_ID.to_string();
    let did = DECK_ID.to_string();
    let models = json!({ mid: note_type() });
    let decks = json!({"1": deck(1, "Default"), did: deck(DECK_ID, "Weg")});
    db.execute(
        "INSERT INTO col VALUES (1, ?1, ?2, ?2, 11, 0, 0, 0, '{}', ?3, ?4, ?5, '{}')",
        params![
            now,
            now * 1000,
            models.to_string(),
            decks.to_string(),
            deck_options().to_string()
        ],
    )?;
    for (position, note) in notes.iter().enumerate() {
        // U+001F separates the fields.
        let front = note.front.replace('\u{1f}', " ");
        let back = note.back.replace('\u{1f}', " ");
        let id = number(&note.id);
        let sort = without_tags(&front);
        db.execute(
            "INSERT INTO notes VALUES (?1, ?2, ?3, ?4, -1, '', ?5, ?6, ?7, 0, '')",
            params![
                id,
                note.id,
                MODEL_ID,
                now,
                format!("{front}\u{1f}{back}"),
                sort,
                checksum(&sort)
            ],
        )?;
        db.execute(
            "INSERT INTO cards VALUES (?1, ?1, ?2, 0, ?3, -1, 0, 0, ?4, 0, 0, 0, 0, 0, 0, 0, 0, '')",
            params![id, DECK_ID, now, position as i64],
        )?;
    }
    Ok(db.serialize(DatabaseName::Main)?.to_vec())
}

/// The bytes of the `.apkg`. `None` if it could not be built.
pub fn package(notes: &[Note], now: i64) -> Option<Vec<u8>> {
    let collection = collection(notes, now).ok()?;
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (name, bytes) in [
        ("collection.anki2", collection.as_slice()),
        ("media", b"{}".as_slice()),
    ] {
        zip.start_file(name, stored).ok()?;
        zip.write_all(bytes).ok()?;
    }
    Some(zip.finish().ok()?.into_inner())
}

#[cfg(test)]
mod tests {
    use std::{fs, io::Read};

    use zip::ZipArchive;

    use super::*;

    fn note(id: &str, front: &str, back: &str) -> Note {
        Note {
            id: id.into(),
            front: front.into(),
            back: back.into(),
        }
    }

    /// Unzips the package and opens its collection as the file Anki would open.
    fn open(package: &[u8]) -> Connection {
        let mut zip = ZipArchive::new(Cursor::new(package)).unwrap();
        assert_eq!(zip.len(), 2);
        let mut media = String::new();
        zip.by_name("media")
            .unwrap()
            .read_to_string(&mut media)
            .unwrap();
        assert_eq!(media, "{}");
        let mut bytes = Vec::new();
        zip.by_name("collection.anki2")
            .unwrap()
            .read_to_end(&mut bytes)
            .unwrap();
        let file = std::env::temp_dir().join(format!("weg-anki-{}.anki2", uuid::Uuid::new_v4()));
        fs::write(&file, bytes).unwrap();
        let memory = {
            let on_disk = Connection::open(&file).unwrap();
            let check: String = on_disk
                .query_row("PRAGMA integrity_check", [], |row| row.get(0))
                .unwrap();
            assert_eq!(check, "ok");
            let mut memory = Connection::open_in_memory().unwrap();
            rusqlite::backup::Backup::new(&on_disk, &mut memory)
                .unwrap()
                .step(-1)
                .unwrap();
            memory
        };
        fs::remove_file(&file).unwrap();
        memory
    }

    fn one<T: rusqlite::types::FromSql>(db: &Connection, sql: &str) -> T {
        db.query_row(sql, [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn holds_one_note_and_one_new_card_for_each_entry() {
        let front = "die Tür &amp; der Schlüssel<br><i>Öffnen &quot;Sie&quot;!</i>";
        let notes = [
            note("weg-v-tuer-recognition", front, "door"),
            note("weg-v-tuer-production", "door", front),
        ];
        let db = open(&package(&notes, 1_800_000_000).unwrap());
        assert_eq!(one::<i64>(&db, "SELECT ver FROM col"), 11);
        assert_eq!(one::<i64>(&db, "SELECT count(*) FROM notes"), 2);
        assert_eq!(
            one::<i64>(
                &db,
                "SELECT count(*) FROM cards c JOIN notes n ON n.id = c.nid
                 WHERE c.type = 0 AND c.queue = 0"
            ),
            2
        );
        assert_eq!(
            one::<String>(
                &db,
                "SELECT flds FROM notes WHERE guid = 'weg-v-tuer-recognition'"
            ),
            format!("{front}\u{1f}door")
        );
        let decks: String = one(&db, "SELECT decks FROM col");
        assert!(decks.contains(r#""name":"Weg""#), "{decks}");
    }

    #[test]
    fn the_sort_field_and_checksum_are_of_the_front_without_tags() {
        let db = open(&package(&[note("weg-x", "<i>abc</i>", "d")], 100).unwrap());
        assert_eq!(one::<String>(&db, "SELECT sfld FROM notes"), "abc");
        // SHA-1 of "abc" begins a9993e36.
        assert_eq!(one::<i64>(&db, "SELECT csum FROM notes"), 0xa999_3e36);
    }

    #[test]
    fn a_field_cannot_bring_the_separator() {
        let db = open(&package(&[note("weg-x", "a\u{1f}b", "c\u{1f}d")], 100).unwrap());
        assert_eq!(one::<String>(&db, "SELECT flds FROM notes"), "a b\u{1f}c d");
    }

    #[test]
    fn no_card_is_added_in_the_future() {
        for id in ["", "weg-v-haus-production", "weg-v-tuer-recognition"] {
            assert!((1_000_000_000_000..1_600_000_000_000).contains(&number(id)));
        }
    }

    #[test]
    fn a_later_export_keeps_the_ids_and_is_newer() {
        let notes = [note("weg-v-haus-production", "house", "das Haus")];
        let read = |now| {
            let db = open(&package(&notes, now).unwrap());
            (
                one::<i64>(&db, "SELECT id FROM notes"),
                one::<i64>(&db, "SELECT id FROM cards"),
                one::<String>(&db, "SELECT guid FROM notes"),
                one::<i64>(&db, "SELECT mod FROM notes"),
            )
        };
        let (first, later) = (read(100), read(200));
        assert_eq!((first.0, first.1, &first.2), (later.0, later.1, &later.2));
        assert!(later.3 > first.3);
    }

    #[test]
    fn a_learner_without_cards_gets_an_empty_deck() {
        let db = open(&package(&[], 100).unwrap());
        assert_eq!(one::<i64>(&db, "SELECT count(*) FROM cards"), 0);
    }
}
