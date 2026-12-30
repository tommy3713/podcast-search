import type { DB } from './db.ts';
import { buildRecap, type Recap } from './recap.ts';
import { readDb } from './server-db.ts';
import { stockData } from './stock-pages.ts';

// Reading a year of transcripts takes a moment, so the recap is kept until the live episodes
// change (like the index it is built from)
let cached: { db: DB; version: string; recap: Recap | null } | undefined;

export async function recapData(): Promise<Recap | null> {
  const { topics, sponsors } = await stockData();
  const db = await readDb();
  const v = db.prepare(`SELECT COUNT(*) AS n, MAX(updated_at) AS at FROM episodes WHERE status = 'done'`).get() as { n: number; at: string | null };
  const version = `${v.n} ${v.at}`;
  if (cached?.version !== version || cached.db !== db) cached = { db, version, recap: buildRecap(db, topics, sponsors, version) };
  return cached.recap;
}
