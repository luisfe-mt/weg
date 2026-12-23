-- Learner data for the core loop (ARCHITECTURE section 4). Columns follow the types in
-- src/ports/ in snake_case. Times are UTC ISO strings, so text order is time order.
-- A day is the learner's local day, YYYY-MM-DD. *_id columns that name grammar points,
-- words or tasks refer to curriculum files, so they cannot be foreign keys.

CREATE TABLE cards (
  item_id        TEXT NOT NULL,
  direction      TEXT NOT NULL CHECK (direction IN ('production', 'recognition')),
  lemma          TEXT NOT NULL,
  state          TEXT NOT NULL CHECK (state IN ('new', 'learning', 'review', 'relearning')),
  due            TEXT NOT NULL,
  stability      REAL NOT NULL,
  difficulty     REAL NOT NULL,
  scheduled_days INTEGER NOT NULL,
  learning_steps INTEGER NOT NULL,
  reps           INTEGER NOT NULL,
  lapses         INTEGER NOT NULL,
  last_review    TEXT,
  suspended      INTEGER NOT NULL DEFAULT 0 CHECK (suspended IN (0, 1)),
  PRIMARY KEY (item_id, direction)
) STRICT;

CREATE INDEX cards_due ON cards (due) WHERE suspended = 0;

CREATE TABLE reviews (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id        TEXT NOT NULL,
  direction      TEXT NOT NULL,
  rating         TEXT NOT NULL CHECK (rating IN ('again', 'hard', 'good', 'easy')),
  at             TEXT NOT NULL,
  day            TEXT NOT NULL,
  answered_by    TEXT NOT NULL CHECK (answered_by IN ('typed', 'spoken', 'self')),
  previous_state TEXT NOT NULL
    CHECK (previous_state IN ('new', 'learning', 'review', 'relearning')),
  FOREIGN KEY (item_id, direction) REFERENCES cards (item_id, direction)
) STRICT;

CREATE INDEX reviews_at ON reviews (at);

-- day is not in LedgerEntry: the store derives it from started_at with Clock.localDay.
CREATE TABLE ledger (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  day         TEXT NOT NULL,
  started_at  TEXT NOT NULL,
  seconds     INTEGER NOT NULL CHECK (seconds >= 0),
  sublevel_id TEXT NOT NULL,
  skill       TEXT NOT NULL
    CHECK (skill IN ('srs', 'grammar', 'input', 'speaking', 'writing', 'gate', 'mensch'))
) STRICT;

CREATE INDEX ledger_day ON ledger (day);

-- status is always 'known' today; KnownLemmas.add only gives the lemma.
CREATE TABLE known_lemmas (
  lemma  TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL DEFAULT 'known'
) STRICT;

CREATE TABLE error_log (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  at               TEXT NOT NULL,
  source           TEXT NOT NULL CHECK (source IN ('srs', 'drill', 'coach', 'languagetool')),
  sublevel_id      TEXT NOT NULL,
  -- A JSON array of error tags, possibly empty.
  tags             TEXT NOT NULL CHECK (json_valid(tags) AND json_type(tags) = 'array'),
  grammar_point_id TEXT,
  item_id          TEXT,
  wrong            TEXT NOT NULL,
  right            TEXT NOT NULL
) STRICT;

CREATE TABLE texts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  sublevel_id      TEXT NOT NULL,
  theme_id         TEXT NOT NULL,
  grammar_point_id TEXT NOT NULL,
  title            TEXT NOT NULL,
  text             TEXT NOT NULL,
  coverage         REAL NOT NULL CHECK (coverage BETWEEN 0 AND 1),
  model            TEXT NOT NULL,
  prompt_version   TEXT NOT NULL,
  created_at       TEXT NOT NULL
) STRICT;

CREATE TABLE attempts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  at          TEXT NOT NULL,
  sublevel_id TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('writing', 'speaking', 'retell')),
  -- The write task, talk scenario or reading text answered. No foreign key: only
  -- the last of these is a table.
  task_id     TEXT NOT NULL,
  -- What the learner typed, or the transcript of what they said.
  response    TEXT NOT NULL,
  -- JSON {corrections, moreCount}; NULL when there is no feedback.
  feedback    TEXT CHECK (feedback IS NULL OR json_valid(feedback)),
  -- Path of the recording inside the app data folder. The audio itself stays a file.
  audio_path  TEXT
) STRICT;

-- No request or response bodies, ever.
CREATE TABLE ai_calls (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  at                TEXT NOT NULL,
  role              TEXT NOT NULL
    CHECK (role IN ('partner', 'coach', 'generator', 'examiner', 'transcribe')),
  model             TEXT NOT NULL,
  prompt_version    TEXT,
  prompt_tokens     INTEGER NOT NULL,
  completion_tokens INTEGER NOT NULL,
  latency_ms        INTEGER NOT NULL,
  cost_estimate     REAL
) STRICT;

-- reviews and ledger are append-only. The *_no_replace triggers are needed because
-- INSERT OR REPLACE removes the old row without firing a delete trigger.
CREATE TRIGGER reviews_no_update BEFORE UPDATE ON reviews
BEGIN SELECT RAISE(ABORT, 'reviews is append-only'); END;

CREATE TRIGGER reviews_no_delete BEFORE DELETE ON reviews
BEGIN SELECT RAISE(ABORT, 'reviews is append-only'); END;

CREATE TRIGGER reviews_no_replace BEFORE INSERT ON reviews
WHEN EXISTS (SELECT 1 FROM reviews WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'reviews is append-only'); END;

CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;

CREATE TRIGGER ledger_no_delete BEFORE DELETE ON ledger
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;

CREATE TRIGGER ledger_no_replace BEFORE INSERT ON ledger
WHEN EXISTS (SELECT 1 FROM ledger WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'ledger is append-only'); END;
