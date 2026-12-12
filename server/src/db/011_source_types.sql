-- 011_source_types.sql — source_type enum additions.
--
-- Two groups:
--
-- 1. Missing values. pocket_save, wallabag_entry, wallabag_star and
--    opml_subscription were written by their connectors and mapped in the
--    ontology, but never added to the Postgres enum — so those imports died
--    with "invalid input value for enum source_type" on a fresh database.
--
-- 2. New values for the connectors absorbed from socialMediaArchiver:
--    rss_entry (feed posts) and discord_transcript (voice-session utterances).
--
-- Also adds items.date_estimated: a date resolved from a relative string
-- ("1 month ago") is a month-wide claim, not a day, and a date-filtered
-- analysis should be able to see that.

ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'pocket_save';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'wallabag_entry';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'wallabag_star';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'opml_subscription';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'rss_entry';
ALTER TYPE source_type ADD VALUE IF NOT EXISTS 'discord_transcript';

ALTER TABLE items
  ADD COLUMN IF NOT EXISTS date_estimated BOOLEAN NOT NULL DEFAULT FALSE;
