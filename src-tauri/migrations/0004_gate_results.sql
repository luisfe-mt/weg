-- Gate attempts (ARCHITECTURE section 4): one row per sitting, one per scored criterion.
-- Every attempt is kept. Only the human rating of a score can be written later.

CREATE TABLE gate_results (
  id            TEXT PRIMARY KEY NOT NULL,
  at            TEXT NOT NULL,
  sublevel_id   TEXT NOT NULL,
  total_percent REAL NOT NULL CHECK (total_percent BETWEEN 0 AND 100),
  outcome       TEXT NOT NULL CHECK (outcome IN ('pass', 'fail', 'needs-review'))
) STRICT;

-- task_id and criterion name entries of the curriculum's gate test, so no foreign keys.
CREATE TABLE gate_scores (
  result_id      TEXT NOT NULL REFERENCES gate_results (id),
  task_id        TEXT NOT NULL,
  criterion      TEXT NOT NULL,
  -- The Examiner's. The human rater's goes beside it, never over it.
  band           INTEGER NOT NULL CHECK (band BETWEEN 0 AND 5),
  reason         TEXT NOT NULL,
  confidence     TEXT NOT NULL CHECK (confidence IN ('high', 'low')),
  model          TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  human_band     INTEGER CHECK (human_band BETWEEN 0 AND 5),
  rater_note     TEXT,
  PRIMARY KEY (result_id, task_id, criterion)
) STRICT;

-- The SQL plugin has no transactions (see 0003): inserting into this view writes a result
-- and all its scores, or nothing.
CREATE VIEW gate_writes AS SELECT NULL AS result;

CREATE TRIGGER gate_writes_insert INSTEAD OF INSERT ON gate_writes
BEGIN
  INSERT INTO gate_results (id, at, sublevel_id, total_percent, outcome)
  VALUES (NEW.result ->> '$.id', NEW.result ->> '$.at', NEW.result ->> '$.sublevelId',
          NEW.result ->> '$.totalPercent', NEW.result ->> '$.outcome');
  INSERT INTO gate_scores (result_id, task_id, criterion, band, reason, confidence, model,
                           prompt_version)
  SELECT NEW.result ->> '$.id', value ->> '$.taskId', value ->> '$.criterion', value ->> '$.band',
         value ->> '$.reason', value ->> '$.confidence', value ->> '$.model',
         value ->> '$.promptVersion'
    FROM json_each(NEW.result, '$.scores');
END;

-- As for reviews and ledger in 0002: *_no_replace because INSERT OR REPLACE removes the old
-- row without firing a delete trigger.
CREATE TRIGGER gate_results_no_update BEFORE UPDATE ON gate_results
BEGIN SELECT RAISE(ABORT, 'gate_results is append-only'); END;

CREATE TRIGGER gate_results_no_delete BEFORE DELETE ON gate_results
BEGIN SELECT RAISE(ABORT, 'gate_results is append-only'); END;

CREATE TRIGGER gate_results_no_replace BEFORE INSERT ON gate_results
WHEN EXISTS (SELECT 1 FROM gate_results WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'gate_results is append-only'); END;

-- human_band and rater_note are left out of the list on purpose.
CREATE TRIGGER gate_scores_no_update BEFORE UPDATE OF
  result_id, task_id, criterion, band, reason, confidence, model, prompt_version ON gate_scores
BEGIN SELECT RAISE(ABORT, 'gate_scores keeps what the Examiner said'); END;

CREATE TRIGGER gate_scores_no_delete BEFORE DELETE ON gate_scores
BEGIN SELECT RAISE(ABORT, 'gate_scores is append-only'); END;

CREATE TRIGGER gate_scores_no_replace BEFORE INSERT ON gate_scores
WHEN EXISTS (
  SELECT 1 FROM gate_scores
   WHERE result_id = NEW.result_id AND task_id = NEW.task_id AND criterion = NEW.criterion
)
BEGIN SELECT RAISE(ABORT, 'gate_scores is append-only'); END;
