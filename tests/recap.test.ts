import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type DB, openDb } from '@/lib/db.ts';
import { buildRecap, recapPromoted, topRows } from '@/lib/recap.ts';
import { adChapters, topicRows } from '@/lib/stock-pages.ts';
import { buildSponsorIndex } from '@/lib/sponsors.ts';
import { buildTopicIndex } from '@/lib/topics.ts';

let db: DB;
vi.mock('@/lib/server-db', () => ({ readDb: async () => db, writeDb: async () => db }));
const { recapImage } = await import('@/lib/og/recap-image.tsx');
const { GET } = await import('@/app/2026/image/[card]/route.ts');

type Mention = [category: string, name: string];
function episode(no: number, publishedAt: string, { mentions = [], says = [], ad, status = 'done' }: { mentions?: Mention[]; says?: string[]; ad?: string; status?: string } = {}) {
  const summary = { line: '', keys: [], stocks: [], mentions: [], chapters: ad ? [{ t: 0, title: `${ad}業配`, ad: true, bullets: [] }] : [] };
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO episodes (episode_no, guid, title, published_at, audio_url, duration, status, segments_json, summary_json) VALUES (?, ?, '⭐', ?, 'https://a.example/x.mp3', 3600, ?, ?, ?)`)
    .run(no, `g${no}`, publishedAt, status, JSON.stringify(says.map((text, i) => ({ start: i, end: i + 1, text }))), JSON.stringify(summary));
  for (const [category, name] of mentions) {
    db.prepare(`INSERT INTO mentions (episode_id, category, name, quote, start_sec) VALUES (?, ?, ?, '', 60)`).run(lastInsertRowid, category, name);
  }
}
const build = () => buildRecap(db, buildTopicIndex(topicRows(db)), buildSponsorIndex(adChapters(db)), 'v');
const card = (id: string) => build()!.cards.find((c) => c.id === id);

beforeEach(() => {
  db = openDb(':memory:', { migrate: true });
});

describe('buildRecap', () => {
  it("counts Taipei's year, live episodes only", () => {
    episode(1, '2025-12-31T15:59:00.000Z'); // 23:59 on 12/31
    episode(2, '2025-12-31T16:00:00.000Z'); // 00:00 on 1/1
    episode(3, '2026-12-31T15:59:00.000Z');
    episode(4, '2026-12-31T16:00:00.000Z');
    episode(5, '2026-06-01T04:00:00.000Z', { status: 'failed' });
    expect(build()).toMatchObject({ first: 2, last: 3, episodes: [{ no: 2 }, { no: 3 }] });
    expect(card('overview')!.big).toEqual({ value: '2', unit: '小時' });
  });

  it('is null without an episode that year', () => {
    episode(1, '2025-06-01T04:00:00.000Z');
    expect(build()).toBeNull();
  });

  it('ranks by the episodes of the year, not of all years', () => {
    for (let i = 1; i <= 5; i++) episode(i, `2025-0${i}-01T04:00:00.000Z`, { mentions: [['遊戲', '英雄聯盟']] });
    episode(10, '2026-01-10T04:00:00.000Z', { mentions: [['遊戲', '寶可夢'], ['遊戲', '英雄聯盟']] });
    episode(11, '2026-01-14T04:00:00.000Z', { mentions: [['遊戲', '寶可夢']] });
    expect(card('games')!.rows.map((r) => [r.name, r.value])).toEqual([['寶可夢', 2], ['英雄聯盟', 1]]);
  });

  it('never names a stock, nor his family', () => {
    episode(1, '2026-01-10T04:00:00.000Z', { mentions: [['股票', '台積電'], ['家庭', '諾亞'], ['運動', '網球']] });
    const text = JSON.stringify(build()!.cards);
    expect(text).toContain('網球');
    expect(text).not.toMatch(/台積電|諾亞/);
  });

  it('counts the episodes a category came up in, and leaves the shop out of the games', () => {
    episode(1, '2026-01-10T04:00:00.000Z', { mentions: [['遊戲', '寶可夢'], ['遊戲', '英雄聯盟'], ['遊戲', 'Steam']] });
    episode(2, '2026-01-14T04:00:00.000Z', { mentions: [['遊戲', '寶可夢']] });
    expect(card('games')!.big).toEqual({ value: '2', unit: '集' });
    expect(JSON.stringify(build()!.cards)).not.toContain('Steam');
  });

  it('counts sponsors of the year', () => {
    episode(1, '2025-01-10T04:00:00.000Z', { ad: 'Saily' });
    episode(2, '2026-01-10T04:00:00.000Z', { ad: 'NordVPN' });
    expect(card('sponsors')).toMatchObject({ big: { value: '1' }, rows: [{ name: 'NordVPN', shown: '1 集' }] });
  });

  it('tells the story only with every episode of it', () => {
    episode(647, '2026-03-25T04:00:00.000Z');
    expect(card('journey')).toBeUndefined();
    for (const [no, day] of [[659, '05-06'], [693, '09-02'], [700, '09-26'], [719, '12-02']] as const) episode(no, `2026-${day}T04:00:00.000Z`);
    expect(card('journey')!.rows.map((r) => r.shown)).toEqual(['3/25', '5/6', '9/2', '9/26', '12/2']);
  });

  it('leaves out a transcript that does not parse', () => {
    episode(1, '2026-01-10T04:00:00.000Z', { says: ['字'.repeat(20_000)] });
    episode(2, '2026-01-14T04:00:00.000Z', { says: ['字'] });
    db.prepare(`UPDATE episodes SET segments_json = '{' WHERE episode_no = 2`).run();
    expect(card('overview')!.rows[1]!.shown).toBe('2 萬個中文字');
  });
});

describe('topRows', () => {
  const v = (x: number) => x;
  it('drops a tie the cut would split', () => {
    expect(topRows([6, 5, 4, 4, 4], v, 3)).toEqual([6, 5]);
    expect(topRows([6, 5, 4, 3], v, 3)).toEqual([6, 5, 4]);
    expect(topRows([6, 5], v, 3)).toEqual([6, 5]);
  });
  it('keeps the first ones when all tie', () => expect(topRows([1, 1, 1, 1], v, 3)).toEqual([1, 1, 1]));
});

it('is on the home page from 12/30 to the end of January', () => {
  expect(['2026-12-29', '2026-12-30', '2027-01-31', '2027-02-01'].map((d) => recapPromoted(d))).toEqual([false, true, true, false]);
});

describe('the images', () => {
  const size = (b: ArrayBuffer) => [new DataView(b).getUint32(16), new DataView(b).getUint32(20)];

  it('draws every card once, and the wide one', async () => {
    episode(1, '2026-01-10T04:00:00.000Z', { mentions: [['遊戲', '寶可夢'], ['書影音', '한국 노래 😂']], says: ['其實'], ad: 'NordVPN' });
    const recap = build()!;
    for (const c of recap.cards) expect(size(await recapImage(recap, c.id)!)).toEqual([1080, 1350]);
    expect(size(await recapImage(recap, 'wide')!)).toEqual([1200, 630]);
    expect(recapImage(recap, 'overview')).toBe(recapImage(recap, 'overview'));
  });

  it('404s for a card there is none of', async () => {
    episode(1, '2026-01-10T04:00:00.000Z');
    const get = (id: string) => GET(new Request('https://x.example'), { params: Promise.resolve({ card: id }) });
    expect((await get('nope')).status).toBe(404);
    expect((await get('wide')).status).toBe(404);
  });
});
