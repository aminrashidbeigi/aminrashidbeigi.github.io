CREATE TABLE IF NOT EXISTS applications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  talk       TEXT NOT NULL,
  lang       TEXT NOT NULL,
  email      TEXT NOT NULL,
  name       TEXT NOT NULL DEFAULT '',  -- optional fields are '' when left empty
  role       TEXT NOT NULL DEFAULT '',
  workplace  TEXT NOT NULL DEFAULT '',  -- company / country, as typed
  experience TEXT NOT NULL DEFAULT '',  -- 0-2 | 3-5 | 6-10 | 10+
  state      TEXT NOT NULL DEFAULT 'applied',  -- applied | confirmed | waitlist | declined | no_show
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_applications_talk ON applications (talk, state);

-- Anonymous feedback after a session: no name, email, IP address or time of day. Kept: the
-- retention cleanup does not touch it.
CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  talk       TEXT NOT NULL,
  lang       TEXT NOT NULL,
  rating     INTEGER,                   -- 1-5, NULL when skipped
  improve    TEXT NOT NULL DEFAULT '',  -- what to keep or change next time
  takeaway   TEXT NOT NULL DEFAULT '',  -- a takeaway or decision they leave with
  share      INTEGER NOT NULL DEFAULT 0,  -- 1: the takeaway may be quoted without a name
  topic      TEXT NOT NULL DEFAULT '',  -- a question for a future table talk
  created_at TEXT NOT NULL DEFAULT (date('now'))  -- the date only
);
CREATE INDEX IF NOT EXISTS idx_feedback_talk ON feedback (talk);
