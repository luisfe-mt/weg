-- 1 where the Coach and LanguageTool both see a mistake but not which fix is right (#113). Such a row
-- has its kind in tags and an empty "right": no reader may take it for a confirmed form.
ALTER TABLE error_log ADD COLUMN unconfirmed INTEGER NOT NULL DEFAULT 0 CHECK (unconfirmed IN (0, 1));
