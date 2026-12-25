-- A review save that was given up on can arrive after the same card was answered again. Its review
-- is still logged, but its older card state must not replace the newer one.
--
-- Older means fewer answers (reps), or as many and an earlier last answer. Reps come first, so a
-- clock that was set back does not stop the next answer from being saved.
DROP TRIGGER review_writes_insert;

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
    suspended = excluded.suspended
  WHERE excluded.reps > cards.reps
     OR (excluded.reps = cards.reps AND excluded.last_review >= coalesce(cards.last_review, ''));
  INSERT INTO reviews (item_id, direction, rating, at, day, answered_by, previous_state)
  VALUES (NEW.review ->> '$.itemId', NEW.review ->> '$.direction', NEW.review ->> '$.rating',
          NEW.review ->> '$.at', NEW.review ->> '$.day', NEW.review ->> '$.answeredBy',
          NEW.review ->> '$.previousState');
END;
