// A listener's answer made public (/a/<code>), when they press 分享 on it: a copy of the
// question, the answer and the passages it cites, taken from their own ask_log row, never from
// the browser. No account, rating or searches. It stays after the row is purged, until the
// sharer cancels it or an admin takes it down; either empties the copy at once.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { type DB, hasTable, toDbTime } from '../db.ts';
import { userTag } from './log.ts';
import { taipeiDate, taipeiDayStart } from './quota.ts';
import type { LoggedSource } from './record.ts';
import { episodeLabel, labelBlocks, parseAnswer } from './render.ts';

export const SHARE_DAILY_LIMIT = 10;

// 70 random bits in letters and digits that survive being read aloud or linkified: a code
// can't be guessed, and nothing on the site lists them
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const CODE_CHARS = 14;
const CODE = new RegExp(`^[${ALPHABET}]{${CODE_CHARS}}$`);
export const isShareCode = (s: string) => CODE.test(s);
const newCode = () => [...randomBytes(CODE_CHARS)].map((b) => ALPHABET[b % ALPHABET.length]).join('');

// What cancels a share: worked out from its code, so nothing is stored, and only whoever
// shared it is told. Under its own label, like the ids in anon.ts.
export function shareKey(code: string): string | null {
  const secret = process.env.NEXTAUTH_SECRET;
  return secret ? createHmac('sha256', secret).update(`gooaye share key\n${code}`).digest('hex').slice(0, 32) : null;
}

// The label the log puts in front of each citing line (blocksToText); the page works it out again
const LINE_LABEL = /^(- )?(?:EP\d{1,4}・)*EP\d{1,4}(?: 等 \d+ 集)?｜/gm;
export const withoutLabels = (answer: string) => answer.replace(LINE_LABEL, '$1');

function parseSources(json: string | null): LoggedSource[] {
  try {
    const v: unknown = JSON.parse(json ?? '[]');
    return (Array.isArray(v) ? v : []).filter(
      (s): s is LoggedSource =>
        !!s && typeof s === 'object' && Number.isInteger(s.n) && Number.isInteger(s.ep) && typeof s.t === 'number' && typeof s.text === 'string',
    );
  } catch {
    return [];
  }
}

export type ShareResult =
  | { ok: true; code: string; key: string }
  | { ok: false; reason: 'missing' | 'no_source' | 'limit' | 'removed' | 'unavailable' };

// Shares one of the account's (or, signed out, the visitor's) own answers. Sharing it again
// gives the same page and its key, so a listener who lost the key can still cancel.
export function shareAnswer(db: DB, userId: string, askId: number, now = new Date()): ShareResult {
  if (!hasTable(db, 'shares')) return { ok: false, reason: 'unavailable' };
  return db.transaction((): ShareResult => {
    const row = db.prepare('SELECT user_id, outcome, question, answer, sources_json, created_at FROM ask_log WHERE id = ?').get(askId) as
      | { user_id: string; outcome: string | null; question: string; answer: string | null; sources_json: string | null; created_at: string }
      | undefined;
    if (!row || row.user_id !== userId) return { ok: false, reason: 'missing' };
    const before = db.prepare('SELECT code, removed_by FROM shares WHERE ask_id = ?').all(askId) as { code: string; removed_by: string | null }[];
    // Taken down by an admin: not put back by pressing 分享 again
    if (before.some((s) => s.removed_by === 'admin')) return { ok: false, reason: 'removed' };
    const live = before.find((s) => s.removed_by === null);
    const code = live?.code ?? newCode();
    const key = shareKey(code);
    if (!key) return { ok: false, reason: 'unavailable' };
    if (live) return { ok: true, code, key };
    // An answer citing nothing says the show has nothing on it: no page worth making
    const sources = parseSources(row.sources_json);
    if (row.outcome !== 'answered' || !row.answer || !sources.length) return { ok: false, reason: 'no_source' };
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM shares WHERE user_id = ? AND created_at >= ?').get(userId, toDbTime(taipeiDayStart(taipeiDate(now)))) as { n: number };
    if (n >= SHARE_DAILY_LIMIT) return { ok: false, reason: 'limit' };
    db.prepare('INSERT INTO shares (code, ask_id, user_id, question, answer, sources_json, asked_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      code,
      askId,
      userId,
      row.question,
      withoutLabels(row.answer),
      JSON.stringify(sources),
      row.created_at,
      toDbTime(now),
    );
    return { ok: true, code, key };
  }).immediate();
}

// Empties the copy; the row stays without words (an admin's keeps the answer from being shared
// again) until nightly deletes it (worker/shares.ts). False when there is no such live share.
export function removeShare(db: DB, code: string, by: 'sharer' | 'admin', now = new Date()): boolean {
  if (!hasTable(db, 'shares')) return false;
  return (
    db
      .prepare(`UPDATE shares SET question = '', answer = '', sources_json = '[]', removed_at = ?, removed_by = ? WHERE code = ? AND removed_at IS NULL`)
      .run(toDbTime(now), by, code).changes > 0
  );
}

// gone: no such live share; wrong: it is still up, and this key isn't its own (after
// NEXTAUTH_SECRET changed, every old key is), which the sharer must not take for cancelled
export function cancelShare(db: DB, code: string, key: string): 'ok' | 'gone' | 'wrong' {
  if (!getShare(db, code)) return 'gone';
  const right = shareKey(code);
  const [a, b] = [Buffer.from(key), Buffer.from(right ?? '')];
  if (!right || a.length !== b.length || !timingSafeEqual(a, b)) return 'wrong';
  return removeShare(db, code, 'sharer') ? 'ok' : 'gone';
}

export type Share = { code: string; question: string; answer: string; sources: Record<number, LoggedSource>; askedAt: string };

// A live share, or null: no such code, cancelled, or taken down
export function getShare(db: DB, code: string): Share | null {
  if (!isShareCode(code) || !hasTable(db, 'shares')) return null;
  const r = db.prepare('SELECT question, answer, sources_json, asked_at FROM shares WHERE code = ? AND removed_at IS NULL').get(code) as
    | { question: string; answer: string; sources_json: string; asked_at: string }
    | undefined;
  if (!r) return null;
  return { code, question: r.question, answer: r.answer, sources: Object.fromEntries(parseSources(r.sources_json).map((s) => [s.n, s])), askedAt: r.asked_at };
}

// The answer as one line of plain text with its episodes, for the page's description
export function plainAnswer(share: Pick<Share, 'answer' | 'sources'>): string {
  const epOf = new Map(Object.values(share.sources).map((s) => [s.n, s.ep]));
  return labelBlocks(parseAnswer(share.answer, new Set(epOf.keys())), epOf)
    .map((b) => `${b.eps.length ? `${episodeLabel(b.eps)} ` : ''}${b.parts.map((p) => (p.kind === 'cite' ? '' : p.text)).join('').trim()}`)
    .join(' ');
}

// ── /admin/shares ─────────────────────────────────────────────────────────────────────

export type AdminShare = { code: string; question: string; createdAt: string; askId: number | null; user: string | null; removedAt: string | null; removedBy: string | null };

// Newest first; null on a database without the table
export function listShares(db: DB, limit: number, offset: number): { items: AdminShare[]; more: boolean; live: number } | null {
  if (!hasTable(db, 'shares')) return null;
  const rows = db
    .prepare('SELECT code, question, created_at, ask_id, user_id, removed_at, removed_by FROM shares ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?')
    .all(limit + 1, offset) as { code: string; question: string; created_at: string; ask_id: number | null; user_id: string | null; removed_at: string | null; removed_by: string | null }[];
  const { live } = db.prepare('SELECT COUNT(*) AS live FROM shares WHERE removed_at IS NULL').get() as { live: number };
  return {
    items: rows.slice(0, limit).map((r) => ({
      code: r.code,
      question: r.question,
      createdAt: r.created_at,
      askId: r.ask_id,
      user: r.user_id && userTag(r.user_id),
      removedAt: r.removed_at,
      removedBy: r.removed_by,
    })),
    more: rows.length > limit,
    live,
  };
}
