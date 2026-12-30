import type { DB } from '../db.ts';
import { formatDate, taipeiDate } from '../format.ts';
import type { PlayPoint } from '../seek.ts';
import { stockPlayPoints } from '../stock-pages.ts';
import { guessDay, pickDay } from './guess.ts';
import questions from './questions.json' with { type: 'json' };

export type Question = { no: number; t: number; text: string; about?: string };
export type DailyQuestion = Question & { year: number; date: string; line: string; audioUrl: string; point: PlayPoint | null };
export type Daily = { day: number; years: number[]; questions: DailyQuestion[] };

export const QUESTIONS: Question[] = questions;

type Row = { publishedAt: string; audioUrl: string; line: string | null };

// Today's three with their answers, which the page carries (it is a game, not an exam). The year
// is the episode's own date, never typed by hand. Only live episodes count, so a snapshot
// without some of them (the dev fixtures) still has a game with the rest, or none.
export function dailyGuess(db: DB, today = taipeiDate()): Daily | null {
  const read = db.prepare(
    `SELECT published_at AS publishedAt, audio_url AS audioUrl, CASE WHEN json_valid(summary_json) THEN json_extract(summary_json, '$.line') END AS line
     FROM episodes WHERE episode_no = ? AND status = 'done'`,
  );
  const live = QUESTIONS.flatMap((q) => {
    const row = read.get(q.no) as Row | undefined;
    return row ? [{ ...q, row }] : [];
  });
  const day = guessDay(today);
  const picked = pickDay(live, day);
  if (!picked.length) return null;
  const points = stockPlayPoints(db, { episodes: picked.map((q) => ({ no: q.no, notes: [{ t: q.t, text: '' }] })) });
  const span = db.prepare(`SELECT MIN(published_at) AS a, MAX(published_at) AS b FROM episodes WHERE status = 'done'`).get() as { a: string; b: string };
  const yearOf = (iso: string) => Number(taipeiDate(new Date(iso)).slice(0, 4));
  const [first, last] = [yearOf(span.a), yearOf(span.b)];
  return {
    day,
    years: Array.from({ length: last - first + 1 }, (_, i) => first + i),
    questions: picked.map(({ row, ...q }) => ({
      ...q,
      year: yearOf(row.publishedAt),
      date: formatDate(row.publishedAt),
      line: row.line ?? '',
      audioUrl: row.audioUrl,
      point: points.get(`${q.no}:${q.t}`) ?? null,
    })),
  };
}
