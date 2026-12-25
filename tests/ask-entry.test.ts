import { beforeEach, describe, expect, it } from 'vitest';
import { type DB, openDb } from '@/lib/db.ts';
import { ENTRIES } from '@/lib/ask/entry.ts';
import { askStats, entryDays, getAsk, listAsks, parseAskFilter } from '@/lib/ask/log.ts';
import { logAsk, logQuotaRejection, taipeiDate } from '@/lib/ask/quota.ts';
import { formatStats, rollupAskDaily } from '../worker/stats.ts';

let db: DB;
beforeEach(() => {
  db = openDb(':memory:');
});

const tomorrow = () => taipeiDate(new Date(Date.now() + 86_400_000));
const asked = (rows: { entry: string; asks: number }[] | null | undefined) => rows?.filter((r) => r.asks);

describe('where questions are asked from', () => {
  it('is kept on the row, filtered by and shown', () => {
    const home = logAsk(db, { userId: 'u1', question: 'a', outcome: 'answered', entry: 'home' })!;
    const old = logAsk(db, { userId: 'u1', question: 'b', outcome: 'answered' })!;
    expect(getAsk(db, home)!.entry).toBe('home');
    expect(getAsk(db, old)!.entry).toBeNull();
    expect(listAsks(db, parseAskFilter({ entry: 'home' })).rows.map((r) => [r.id, r.entry])).toEqual([[home, 'home']]);
    expect(parseAskFilter({ entry: 'elsewhere' })).toEqual({});
  });

  it('counts first answers only, and a question turned away', () => {
    const id = logAsk(db, { userId: 'u1', question: 'a', outcome: 'no_source', entry: 'episode' })!;
    logAsk(db, { userId: 'u1', question: 'a', outcome: 'answered', retryOf: id });
    logQuotaRejection(db, 'u2', 'b', undefined, 'home');
    logAsk(db, { userId: 'u3', question: 'c', outcome: 'answered' }); // the previous release's web
    const s = askStats(db, new Date(0));
    expect(s.entries!.map((e) => e.entry)).toEqual([...ENTRIES]);
    expect(asked(s.entries)).toEqual([{ entry: 'home', asks: 1 }, { entry: 'episode', asks: 1 }]);
    expect(s.asks).toBe(3);
  });

  it('keeps daily counts once the rows are gone, the same however often they are rolled up', () => {
    logAsk(db, { userId: 'u1', question: 'a', outcome: 'answered', entry: 'home' });
    logAsk(db, { userId: 'u1', question: 'b', outcome: 'answered', entry: 'home' });
    rollupAskDaily(db, tomorrow());
    rollupAskDaily(db, tomorrow());
    db.exec('DELETE FROM ask_log');
    rollupAskDaily(db, tomorrow());
    expect(asked(entryDays(db, 28, tomorrow()))).toEqual([{ entry: 'home', asks: 2 }]);
    // Finished days only
    expect(asked(entryDays(db, 28, taipeiDate()))).toEqual([]);
  });

  it('is listed in Telegram, most first', () => {
    logAsk(db, { userId: 'u1', question: 'a', outcome: 'answered', entry: 'ask' });
    for (const q of ['b', 'c']) logAsk(db, { userId: 'u1', question: q, outcome: 'answered', entry: 'episode_suggested' });
    expect(formatStats('x', askStats(db, new Date(0)))).toContain('🚪 集數頁（建議題） 2・問答頁 1\n');
  });

  it('does without on a database the migration has not reached', () => {
    db.exec('ALTER TABLE ask_log DROP COLUMN entry; DROP TABLE ask_entry_daily');
    const id = logAsk(db, { userId: 'u1', question: 'a', outcome: 'answered', entry: 'home' })!;
    expect(getAsk(db, id)!.entry).toBeNull();
    expect(askStats(db, new Date(0))).not.toHaveProperty('entries');
    expect(listAsks(db, { entry: 'home' }).rows).toEqual([]);
    expect(entryDays(db, 28)).toBeNull();
  });
});
