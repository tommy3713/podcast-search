import { type DB, hasTable, toDbTime } from '@/lib/db.ts';
import { taipeiDate, taipeiDayStart } from '@/lib/ask/quota.ts';

// Nightly, after the ask_log purge: a share stops saying whose it was and which question once
// that question is gone (as /about says; ask_log ids can also start over), and removed shares,
// already without words, are deleted: a cancelled one the night after its day (until then it
// counts toward the day's shares), one an admin took down once its question is gone and can't
// be shared again. The count is for the night's VACUUM, which clears what the rows held.
export function purgeShares(db: DB, now = new Date()): number {
  if (!hasTable(db, 'shares')) return 0;
  return db.transaction(() => {
    const forgot = db
      .prepare('UPDATE shares SET user_id = NULL, ask_id = NULL WHERE (user_id IS NOT NULL OR ask_id IS NOT NULL) AND (ask_id IS NULL OR ask_id NOT IN (SELECT id FROM ask_log))')
      .run().changes;
    const deleted = db
      .prepare(`DELETE FROM shares WHERE removed_at < ? AND (removed_by = 'sharer' OR ask_id IS NULL)`)
      .run(toDbTime(taipeiDayStart(taipeiDate(now)))).changes;
    return forgot + deleted;
  })();
}
