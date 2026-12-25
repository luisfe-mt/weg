-- A card and its review are one answer. The SQL plugin has no transactions, so the two are
-- handed to one statement: inserting into this view writes both or neither.
CREATE VIEW review_writes AS SELECT NULL AS card, NULL AS review;

CREATE TRIGGER review_writes_insert INSTEAD OF INSERT ON review_writes
BEGIN
  INSERT INTO cards (item_id, direction, lemma, state, due, stability, difficulty,
                     scheduled_days, learning_steps, reps, lapses, last_review, suspended)
  VALUES (NEW.card ->> '$.itemId', NEW.card ->> '$.direction', NEW.card ->> '$.lemma',
          NEW.card ->> '$.state', NEW.card ->> '$.due', NEW.card ->> '$.stability',
          NEW.card ->> '$.difficulty', NEW.card ->> '$.scheduledDays',
          NEW.card ->> '$.learningSteps', NEW.card ->> '$.reps', NEW.card ->> '$.lapses',
          NEW.card ->> '$.lastReview', NEW.card ->> '$.suspended')
  ON CONFLICT (item_id, direction) DO UPDATE SET
    lemma = excluded.lemma, state = excluded.state, due = excluded.due,
    stability = excluded.stability, difficulty = excluded.difficulty,
    scheduled_days = excluded.scheduled_days, learning_steps = excluded.learning_steps,
    reps = excluded.reps, lapses = excluded.lapses, last_review = excluded.last_review,
    suspended = excluded.suspended;
  INSERT INTO reviews (item_id, direction, rating, at, day, answered_by, previous_state)
  VALUES (NEW.review ->> '$.itemId', NEW.review ->> '$.direction', NEW.review ->> '$.rating',
          NEW.review ->> '$.at', NEW.review ->> '$.day', NEW.review ->> '$.answeredBy',
          NEW.review ->> '$.previousState');
END;

-- The first answers, which are all that the limit of new words a day needs from the log.
CREATE INDEX reviews_first ON reviews (day, item_id) WHERE previous_state = 'new';

-- One visit to a block is booked once, also when two copies of Weg put right the same one.
-- An ignored insert is not an error. A trigger, not a unique index: an index could not be made
-- on a ledger that already holds a double, and the app would not start. The last condition
-- leaves replacing a row to ledger_no_replace, which refuses it.
CREATE TRIGGER ledger_once BEFORE INSERT ON ledger
WHEN EXISTS (
  SELECT 1 FROM ledger
   WHERE day = NEW.day AND started_at = NEW.started_at AND skill = NEW.skill
     AND sublevel_id = NEW.sublevel_id
)
AND NOT EXISTS (SELECT 1 FROM ledger WHERE id = NEW.id)
BEGIN SELECT RAISE(IGNORE); END;
