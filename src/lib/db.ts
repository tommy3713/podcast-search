import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';

export type DB = Database.Database;

export const EMBEDDING_DIM = 1536;

// Each entry upgrades the schema by one version (PRAGMA user_version). Append only.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE episodes (
    id            INTEGER PRIMARY KEY,
    episode_no    INTEGER NOT NULL UNIQUE,
    guid          TEXT    NOT NULL UNIQUE,
    title         TEXT    NOT NULL,
    published_at  TEXT    NOT NULL,              -- ISO 8601, UTC
    audio_url     TEXT    NOT NULL,
    duration      INTEGER,                       -- seconds, from RSS until transcribed
    status        TEXT    NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'transcribing', 'summarizing', 'done', 'failed')),
    error         TEXT,
    retries       INTEGER NOT NULL DEFAULT 0,
    segments_json TEXT,                          -- [{ start, end, text }]
    summary_json  TEXT,                          -- see src/lib/summary.ts
    cost_usd      REAL,
    created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE INDEX episodes_status ON episodes (status, episode_no);

  CREATE TABLE chunks (
    id         INTEGER PRIMARY KEY,
    episode_id INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    idx        INTEGER NOT NULL,
    start_sec  INTEGER NOT NULL,
    text       TEXT    NOT NULL,
    UNIQUE (episode_id, idx)
  );

  -- Trigram needs queries of 3+ characters; shorter terms fall back to LIKE on chunks.
  CREATE VIRTUAL TABLE chunks_fts USING fts5 (text, content = 'chunks', content_rowid = 'id', tokenize = 'trigram');
  CREATE TRIGGER chunks_ai AFTER INSERT ON chunks BEGIN
    INSERT INTO chunks_fts (rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER chunks_ad AFTER DELETE ON chunks BEGIN
    INSERT INTO chunks_fts (chunks_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;

  -- rowid = chunks.id. vec0 tables don't cascade, so delete rows here when chunks are deleted.
  CREATE VIRTUAL TABLE chunks_vec USING vec0 (embedding float[${EMBEDDING_DIM}]);

  CREATE TABLE mentions (
    id         INTEGER PRIMARY KEY,
    episode_id INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    category   TEXT    NOT NULL,
    name       TEXT    NOT NULL,
    code       TEXT,                             -- ticker, only for category 股票
    detail     TEXT,
    quote      TEXT,
    start_sec  INTEGER NOT NULL
  );
  CREATE INDEX mentions_category ON mentions (category, episode_id);

  CREATE TABLE ask_usage (
    user_id TEXT    NOT NULL,
    date    TEXT    NOT NULL,                    -- YYYY-MM-DD, Asia/Taipei
    count   INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, date)
  );

  CREATE TABLE ask_log (
    id              INTEGER PRIMARY KEY,
    user_id         TEXT NOT NULL,
    question        TEXT NOT NULL,
    tool_calls_json TEXT,
    created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE INDEX ask_log_created ON ask_log (created_at);
  `,
  // Checkpoints so a retry only re-runs (and re-pays for) the step that failed
  `
  ALTER TABLE episodes ADD COLUMN summary_draft_json TEXT; -- summary waiting for embedding + publish
  ALTER TABLE episodes ADD COLUMN failed_step TEXT;        -- transcribe | summarize | embed
  `,
  // Q&A outcomes and cost; rows from before this have NULLs
  `
  ALTER TABLE ask_log ADD COLUMN outcome TEXT;        -- see AskOutcome in src/lib/ask/quota.ts
  ALTER TABLE ask_log ADD COLUMN answer TEXT;         -- final answer text as streamed, [n] citations included
  ALTER TABLE ask_log ADD COLUMN cited INTEGER;       -- distinct sources the answer cites
  ALTER TABLE ask_log ADD COLUMN hits INTEGER;        -- results returned by all tool calls
  ALTER TABLE ask_log ADD COLUMN ms INTEGER;
  ALTER TABLE ask_log ADD COLUMN input_tokens INTEGER;
  ALTER TABLE ask_log ADD COLUMN output_tokens INTEGER;
  ALTER TABLE ask_log ADD COLUMN cost_usd REAL;

  -- Daily totals rolled up from ask_log every night; kept forever (ask_log is purged after 30 days)
  CREATE TABLE ask_daily (
    date      TEXT PRIMARY KEY,                   -- YYYY-MM-DD, Asia/Taipei
    asks      INTEGER NOT NULL,
    users     INTEGER NOT NULL,
    answered  INTEGER NOT NULL,
    no_source INTEGER NOT NULL,
    moderated INTEGER NOT NULL,
    quota     INTEGER NOT NULL,
    failed    INTEGER NOT NULL,                   -- timeout, aborted or error
    cost_usd  REAL    NOT NULL,
    avg_ms    INTEGER
  );

  -- Small facts the worker must remember across restarts (e.g. the last weekly digest)
  CREATE TABLE worker_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `,
  // Older episodes added by /backfill: polls don't retry them, the next backfill does
  `
  ALTER TABLE episodes ADD COLUMN source TEXT NOT NULL DEFAULT 'rss'; -- rss | backfill
  `,
  // The summary's chapters and key points, embedded so search can find a passage by the
  // written words of its summary rather than the spoken words of the transcript. Only used
  // to rank transcript chunks; the model never sees these texts.
  `
  CREATE TABLE summary_points (
    id         INTEGER PRIMARY KEY,
    episode_id INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    start_sec  INTEGER NOT NULL,                 -- start of the chapter the point belongs to
    end_sec    INTEGER,                          -- start of the next chapter; NULL: end of the episode
    text       TEXT    NOT NULL
  );
  CREATE INDEX summary_points_episode ON summary_points (episode_id);

  -- rowid = summary_points.id; like chunks_vec, delete rows here when points are deleted
  CREATE VIRTUAL TABLE summary_points_vec USING vec0 (embedding float[${EMBEDDING_DIM}]);
  `,
  // How far Chromium's seeks into the episode's audio land from where they say (SeekTable in
  // src/lib/seek.ts, made by worker/seek-table.ts). NULL: not worked out yet
  `
  ALTER TABLE episodes ADD COLUMN seek_json TEXT;
  `,
  // Each chunk's text as toneless pinyin (src/lib/pinyin.ts), rowid = chunks.id, so search
  // can find a name the speech-to-text wrote with other characters that sound the same.
  // Contentless: only the index is kept (about 7 MB for 212 episodes). The worker writes the
  // rows (pinyin needs JS); the trigger deletes them, so a release that doesn't know this
  // table (the previous one, during a deploy or a rollback) can't leave a row behind for a
  // chunk id it reuses. A chunk without a row isn't worked out yet (indexPinyin).
  `
  CREATE VIRTUAL TABLE chunks_pinyin USING fts5 (pinyin, content = '', contentless_delete = 1, tokenize = 'unicode61');
  CREATE TRIGGER chunks_pinyin_ad AFTER DELETE ON chunks BEGIN
    DELETE FROM chunks_pinyin WHERE rowid = old.id;
  END;
  `,
  // An admin's corrections to transcripts (src/lib/transcript-edits.ts). The web only inserts
  // rows; the worker applies them on its queue, re-indexes the episode and marks them, and
  // puts them back after a retranscription. Pending: applied_at and error both NULL.
  `
  CREATE TABLE transcript_edits (
    id         INTEGER PRIMARY KEY,
    episode_id INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    seg_start  REAL    NOT NULL,                 -- start of the segment edited (segments_json)
    old_text   TEXT    NOT NULL,                 -- the segment's whole text before the edit
    new_text   TEXT    NOT NULL,                 -- and after
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    applied_at TEXT,
    error      TEXT                              -- why it couldn't be applied (or put back)
  );
  CREATE INDEX transcript_edits_episode ON transcript_edits (episode_id, id);
  `,
  // Listeners' typo reports (src/lib/reports.ts), which an admin accepts or rejects in
  // /admin/reports. The reporter's account id is kept ASK_LOG_DAYS (nightly sets it NULL), for
  // the daily limit and abuse. Accepting turns a report into transcript_edits and/or
  // summary_edits rows, which the worker applies like any edit.
  `
  CREATE TABLE typo_reports (
    id          INTEGER PRIMARY KEY,
    episode_id  INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    target      TEXT    NOT NULL CHECK (target IN ('transcript', 'summary')),
    at_sec      REAL,                            -- transcript: start of the paragraph selected
    original    TEXT    NOT NULL,                -- the words selected
    suggestion  TEXT    NOT NULL,                -- what they should be
    note        TEXT,
    user_id     TEXT,                            -- NULL after ASK_LOG_DAYS
    status      TEXT    NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    resolved_at TEXT,
    notified_at TEXT                             -- when the worker told Telegram about it
  );
  CREATE INDEX typo_reports_status ON typo_reports (status, id);
  CREATE INDEX typo_reports_user ON typo_reports (user_id, created_at);

  ALTER TABLE transcript_edits ADD COLUMN report_id INTEGER; -- the report it came from, if any

  -- An admin's correction of a summary: every occurrence of old_text in the episode's summary
  -- (its line, key points, chapters, quotes, stocks' names and notes, mentions) becomes
  -- new_text. Applied by the worker like transcript_edits, and again after a re-summary.
  CREATE TABLE summary_edits (
    id         INTEGER PRIMARY KEY,
    episode_id INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    old_text   TEXT    NOT NULL,
    new_text   TEXT    NOT NULL,
    report_id  INTEGER,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    applied_at TEXT,
    error      TEXT
  );
  CREATE INDEX summary_edits_episode ON summary_edits (episode_id, id);
  `,
  // Rules the worker applies to every new transcript (worker/text.ts normalizeText), edited in
  // /admin/rules: the known mishearings that were hardcoded in FIXES, seeded here so nothing
  // changes until an admin changes them. Applying one to episodes already live goes through
  // transcript_edits / summary_edits (fix_id). And the Whisper prompt, edited in
  // /admin/whisper: the newest row is the one used, none means the built-in one (WHISPER_PROMPT);
  // each episode records the one it was transcribed with (NULL: the built-in one, or from
  // before this was recorded).
  `
  CREATE TABLE text_fixes (
    id          INTEGER PRIMARY KEY,
    original    TEXT    NOT NULL UNIQUE,
    replacement TEXT    NOT NULL,
    note        TEXT,
    enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  INSERT INTO text_fixes (original, replacement, note) VALUES
    ('聖風宮', '謝孟恭', '主持人的名字'),
    ('謝夢恭', '謝孟恭', '主持人的名字'),
    ('沈夢恭', '謝孟恭', '主持人的名字'),
    ('谷海', '股癌', '節目名稱'),
    ('古愛', '股癌', '節目名稱');

  CREATE TABLE whisper_prompts (
    id         INTEGER PRIMARY KEY,
    text       TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  ALTER TABLE episodes ADD COLUMN whisper_prompt_id INTEGER;

  ALTER TABLE transcript_edits ADD COLUMN fix_id INTEGER; -- the rule it came from, if any
  ALTER TABLE summary_edits ADD COLUMN fix_id INTEGER;
  `,
  // The sources an answer cites, so /admin/asks can link its [n] and show the passages:
  // JSON [{ n, ep, t, text, label }] in the order first cited (LoggedSource). Purged with the
  // row after ASK_LOG_DAYS; NULL on rows from before this and on questions never answered.
  `
  ALTER TABLE ask_log ADD COLUMN sources_json TEXT;
  `,
  // 擴大搜尋 on /ask: a question answered once more in broad mode, free for the listener and
  // counted toward the site's daily cap. ask_retries holds the ask_log id it broadens (the
  // primary key, so a second try at the same question fails even in parallel) and the Taipei
  // day; no account id. Rows go with their question (purgeAskLog) and never into a backup or a
  // snapshot, since ask_log ids start over when a restore begins with an empty log.
  // retry_of: on the broad answer's own row, the question it broadened.
  `
  CREATE TABLE ask_retries (ask_id INTEGER PRIMARY KEY, date TEXT NOT NULL);
  CREATE INDEX ask_retries_date ON ask_retries (date);
  ALTER TABLE ask_log ADD COLUMN retry_of INTEGER;
  CREATE INDEX ask_log_retry_of ON ask_log (retry_of) WHERE retry_of IS NOT NULL;
  `,
  // A listener's rating of an answer on /ask (src/lib/ask/rating.ts): good | bad, and with bad
  // why: a JSON array of RatingReason keys and a note, both optional. On the answer's own row,
  // so they're purged with it after ASK_LOG_DAYS and never in a backup; ask_daily keeps the
  // counts (DEFAULT 0, so the previous release's rollup still inserts).
  `
  ALTER TABLE ask_log ADD COLUMN rating TEXT;
  ALTER TABLE ask_log ADD COLUMN rating_reasons TEXT;
  ALTER TABLE ask_log ADD COLUMN rating_note TEXT;
  ALTER TABLE ask_log ADD COLUMN rated_at TEXT;
  ALTER TABLE ask_daily ADD COLUMN good INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE ask_daily ADD COLUMN bad INTEGER NOT NULL DEFAULT 0;
  `,
  // Listeners' feedback (src/lib/feedback.ts): a bug, a wish or anything else, sent from the
  // header's button, read in /admin/feedback. email is only there when the listener typed one
  // to hear back (an admin answers by hand, from their own mail); it and the account id
  // (for the daily limit) are set NULL after FEEDBACK_KEEP_DAYS by nightly.
  `
  CREATE TABLE feedback (
    id          INTEGER PRIMARY KEY,
    user_id     TEXT,
    email       TEXT,
    kind        TEXT    NOT NULL CHECK (kind IN ('bug', 'idea', 'other')),
    body        TEXT    NOT NULL,
    page        TEXT,                            -- the path it was sent from
    client_json TEXT,                            -- a bug's browser, screen and theme, if allowed
    status      TEXT    NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'replied', 'closed')),
    admin_note  TEXT,
    created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    resolved_at TEXT                             -- when it last left 'new'
  );
  CREATE INDEX feedback_status ON feedback (status, id);
  CREATE INDEX feedback_user ON feedback (user_id, created_at);
  `,
  // A one-off repair of transcripts made before suspect segments were handled (worker/repair.ts,
  // Telegram /repair): one row per episode repaired, with every window transcribed again and
  // what it held before and after, so a wrong one can be found and put right by hand
  `
  CREATE TABLE transcript_repairs (
    id             INTEGER PRIMARY KEY,
    episode_id     INTEGER NOT NULL REFERENCES episodes (id) ON DELETE CASCADE,
    windows        INTEGER NOT NULL,             -- spans transcribed again
    recovered      INTEGER NOT NULL,
    dropped        INTEGER NOT NULL,
    kept           INTEGER NOT NULL,
    cost_usd       REAL    NOT NULL,
    changes_json   TEXT    NOT NULL,             -- RepairChange[] (worker/transcribe.ts)
    created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  );
  CREATE INDEX transcript_repairs_episode ON transcript_repairs (episode_id);
  -- 1: a transcript from before the transcribe step repaired its own spans; set on every one
  -- there is now, cleared by the next transcription (saveSegments) or by the repair
  ALTER TABLE episodes ADD COLUMN repair_due INTEGER NOT NULL DEFAULT 0;
  UPDATE episodes SET repair_due = 1 WHERE segments_json IS NOT NULL;
  `,
  // Which page a question was asked from (src/lib/ask/entry.ts): on its row, purged with it, and
  // counted per day, kept like ask_daily. NULL on rows from before this and on 擴大搜尋 answers.
  `
  ALTER TABLE ask_log ADD COLUMN entry TEXT;
  CREATE TABLE ask_entry_daily (
    date  TEXT    NOT NULL,                      -- YYYY-MM-DD, Asia/Taipei
    entry TEXT    NOT NULL,
    asks  INTEGER NOT NULL,
    PRIMARY KEY (date, entry)
  ) WITHOUT ROWID;
  `,
  // Answers listeners made public (src/lib/ask/share.ts, /a/<code>): a copy, kept after the
  // question's row is purged, until cancelled or taken down
  `
  CREATE TABLE shares (
    id           INTEGER PRIMARY KEY,
    code         TEXT    NOT NULL UNIQUE,        -- random, the page's address
    ask_id       INTEGER,                        -- its ask_log row; NULL once that is purged
    user_id      TEXT,                           -- who shared it, for the daily limit; NULL with ask_id
    question     TEXT    NOT NULL,
    answer       TEXT    NOT NULL,               -- without the lines' episode labels
    sources_json TEXT    NOT NULL,               -- LoggedSource[], the ones it cites
    asked_at     TEXT    NOT NULL,
    created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    removed_at   TEXT,                           -- the three above are emptied with it
    removed_by   TEXT                            -- sharer | admin
  );
  CREATE INDEX shares_ask ON shares (ask_id);
  CREATE INDEX shares_user ON shares (user_id, created_at);
  `,
  // How many browsers a day started, finished and shared the daily quiz (src/lib/guess/stats.ts):
  // counts only, nothing about who
  `
  CREATE TABLE guess_daily (
    date  TEXT    NOT NULL,                      -- YYYY-MM-DD, Asia/Taipei
    event TEXT    NOT NULL,                      -- start | finish | again | share
    count INTEGER NOT NULL,
    PRIMARY KEY (date, event)
  ) WITHOUT ROWID;
  `,
];

export function defaultDbPath(): string {
  return process.env.DB_PATH ?? path.resolve('data/app.db');
}

// The format of the created_at / updated_at columns, for comparing against them
export function toDbTime(d: Date): string {
  return `${d.toISOString().slice(0, 19)}Z`;
}

// Whether a column exists. The web never migrates, so it reads a column a newer migration
// added only when it's there: a local snapshot from before it still opens, and a process that
// started before the deploy's migration sees it once it runs (not cached, for that; it's a
// lookup in the schema, microseconds).
export function hasColumn(db: DB, table: string, column: string): boolean {
  return db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, column) !== undefined;
}

// For a table a later release adds: the previous release, and a local snapshot opened
// readonly (never migrated), may not have it
export function hasTable(db: DB, name: string): boolean {
  return db.prepare('SELECT 1 FROM sqlite_master WHERE type = ? AND name = ?').get('table', name) !== undefined;
}

// Episodes visible on the site. Shared by the web and the worker's backup checks so
// "live" means the same thing everywhere.
export function countLiveEpisodes(db: DB): number {
  return (db.prepare(`SELECT COUNT(*) AS n FROM episodes WHERE status = 'done'`).get() as { n: number }).n;
}

// The worker opens read-write and runs migrations. The web app opens readonly for pages
// and Q&A tools, plus one read-write connection (migrate: false) for quota and ask_log.
export function openDb(file = defaultDbPath(), opts: { readonly?: boolean; migrate?: boolean } = {}): DB {
  if (!opts.readonly && file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file, { readonly: opts.readonly ?? false, fileMustExist: opts.readonly ?? false });
  sqliteVec.load(db);
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  if (!opts.readonly) {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    if (opts.migrate ?? true) migrate(db);
  }
  return db;
}

export function migrate(db: DB): void {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function toVecBlob(embedding: number[]): Buffer {
  const arr = new Float32Array(embedding);
  return Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength);
}
