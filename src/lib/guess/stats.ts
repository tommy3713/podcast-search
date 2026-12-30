import { type DB, hasTable } from '../db.ts';
import { taipeiDate } from '../format.ts';
import { GUESS_EVENTS, type GuessEvent } from './guess.ts';

export type GuessCounts = Record<GuessEvent, number>;

// One more of today's. The browser says so once a day for each; nothing checks it, since a
// check would need to know who it is. Nothing to write to before the migration.
export function countGuess(db: DB, event: GuessEvent, today = taipeiDate()): void {
  if (!hasTable(db, 'guess_daily')) return;
  db.prepare('INSERT INTO guess_daily (date, event, count) VALUES (?, ?, 1) ON CONFLICT (date, event) DO UPDATE SET count = count + 1').run(today, event);
}

// The days from `from` (Taipei) on, summed; null on a database without the table
export function guessCounts(db: DB, from: string): GuessCounts | null {
  if (!hasTable(db, 'guess_daily')) return null;
  const rows = db.prepare('SELECT event, SUM(count) AS n FROM guess_daily WHERE date >= ? GROUP BY event').all(from) as { event: string; n: number }[];
  const by = new Map(rows.map((r) => [r.event, r.n]));
  return Object.fromEntries(GUESS_EVENTS.map((e) => [e, by.get(e) ?? 0])) as GuessCounts;
}
