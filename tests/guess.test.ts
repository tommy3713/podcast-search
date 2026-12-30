import { beforeEach, describe, expect, it, vi } from 'vitest';
import { askStats } from '@/lib/ask/log.ts';
import { type DB, openDb } from '@/lib/db.ts';
import { dailyGuess, QUESTIONS } from '@/lib/guess/daily.ts';
import { addGuess, guessDay, isStale, markOf, openDay, pickDay, shareText } from '@/lib/guess/guess.ts';
import { countGuess, guessCounts } from '@/lib/guess/stats.ts';
import { formatStats } from '../worker/stats.ts';

let db: DB;
vi.mock('@/lib/server-db', () => ({ readDb: async () => db, writeDb: async () => db }));
const { POST } = await import('@/app/api/guess/route.ts');
beforeEach(() => {
  db = openDb(':memory:', { migrate: true });
});

describe('the day', () => {
  it('counts from the first day, and is day 1 before it', () => {
    expect(['2026-12-29', '2026-12-30', '2026-12-31', '2027-12-30'].map(guessDay)).toEqual([1, 1, 2, 366]);
  });
  it('takes three a day and starts over, leaving out the odd ones at the end', () => {
    const all = [1, 2, 3, 4, 5, 6, 7];
    expect([1, 2, 3].map((d) => pickDay(all, d))).toEqual([[1, 2, 3], [4, 5, 6], [1, 2, 3]]);
    expect(pickDay([1, 2], 1)).toEqual([]);
  });
});

describe('the lines', () => {
  it('give no year away and are not asked twice', () => {
    for (const q of QUESTIONS) expect(`${q.text}${q.about ?? ''}`).not.toMatch(/20[12]\d|EP\s?\d/);
    expect(new Set(QUESTIONS.map((q) => `${q.no}:${q.t}`)).size).toBe(QUESTIONS.length);
  });

  const add = (no: number, at: string, status = 'done') =>
    db.prepare(`INSERT INTO episodes (episode_no, guid, title, published_at, audio_url, status, summary_json) VALUES (?, ?, 'x', ?, 'https://a.example/x.mp3', ?, '{"line":"聊天"}')`).run(no, `g${no}`, at, status);
  it("take the year from the episode's Taipei date, live episodes only", () => {
    const [a, b, c, d] = QUESTIONS;
    add(a!.no, '2021-12-31T16:30:00.000Z'); // 2022 in Taipei
    add(b!.no, '2020-05-01T04:00:00.000Z', 'failed');
    add(c!.no, '2024-05-01T04:00:00.000Z');
    expect(dailyGuess(db, '2027-01-01')).toBeNull();
    add(d!.no, '2020-05-01T04:00:00.000Z');
    const daily = dailyGuess(db, '2027-01-01')!;
    expect(daily.questions.map((q) => [q.no, q.year])).toEqual([[a!.no, 2022], [c!.no, 2024], [d!.no, 2020]]);
    expect(daily.years).toEqual([2020, 2021, 2022, 2023, 2024]);
  });
});

describe('a game', () => {
  const play = (raw: string | null, day: number) => [2020, 2021, 2022].reduce((s, y) => addGuess(s, y, 3), openDay(raw, day, 'a'));
  it('marks and shares without the answers', () => {
    expect([markOf(2021, 2021), markOf(2020, 2021), markOf(2023, 2021)]).toEqual(['hit', 'near', 'miss']);
    expect(shareText(12, ['hit', 'near', 'miss'], 'https://x/guess')).toBe('股癌猜年份 #12　1/3\n🟩🟨⬜\nhttps://x/guess');
  });
  it('keeps a streak over days in a row only', () => {
    const one = play(null, 5);
    expect(one).toMatchObject({ guesses: [2020, 2021, 2022], streak: 1, lastDone: 5 });
    const two = play(JSON.stringify(one), 6);
    expect(two.streak).toBe(2);
    expect(openDay(JSON.stringify(two), 6, 'a')).toEqual(two);
    expect(openDay(JSON.stringify(two), 7, 'a')).toMatchObject({ guesses: [], streak: 2 });
    expect(openDay(JSON.stringify(two), 8, 'a').streak).toBe(0);
    expect(play(JSON.stringify(two), 8).streak).toBe(1);
  });
  it('starts over when the lines of the day changed, keeping the streak', () => {
    const s = play(null, 5);
    expect(openDay(JSON.stringify(s), 5, 'b')).toMatchObject({ set: 'b', guesses: [], streak: 1, lastDone: 5 });
  });
  it("knows a tab left open since yesterday", () => {
    const today = JSON.stringify(play(null, 6));
    expect([isStale(today, 5), isStale(today, 6), isStale(null, 5), isStale('null', 5)]).toEqual([true, false, false, false]);
  });
  it('takes no fourth guess', () => {
    const s = play(null, 5);
    expect(addGuess(s, 2023, 3)).toBe(s);
  });
  it('starts afresh from what it cannot read', () => {
    for (const raw of ['{', 'null', '{"day":5}', '{"day":5,"set":"a","streak":1,"lastDone":4,"guesses":["x"]}']) expect(openDay(raw, 5, 'a')).toMatchObject({ guesses: [], streak: 0 });
  });
});

describe('the counts', () => {
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    POST(new Request('https://x.example/api/guess', { method: 'POST', headers: { 'Content-Type': 'application/json', host: 'x.example', ...headers }, body: JSON.stringify(body) }));
  it('adds one per event and shows in the stats', async () => {
    expect((await post({ event: 'start' })).status).toBe(204);
    await post({ event: 'start' });
    await post({ event: 'finish' });
    expect(askStats(db, new Date(Date.now() - 86_400_000)).guess).toEqual({ start: 2, finish: 1, again: 0, share: 0 });
    expect(formatStats('x', askStats(db, new Date(0)))).toContain('🎯 猜年份 開始 2・玩完 1・連續玩 0・分享 0');
  });
  it('refuses other events, extra fields and other sites', async () => {
    expect((await post({ event: 'win' })).status).toBe(400);
    expect((await post({ event: 'start', user: 'a' })).status).toBe(400);
    expect((await post({ event: 'start' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect(guessCounts(db, '2020-01-01')).toMatchObject({ start: 0 });
  });
  it('does nothing before the migration', () => {
    db.exec('DROP TABLE guess_daily');
    countGuess(db, 'start');
    expect(guessCounts(db, '2020-01-01')).toBeNull();
    expect(askStats(db, new Date(0))).not.toHaveProperty('guess');
  });
});
