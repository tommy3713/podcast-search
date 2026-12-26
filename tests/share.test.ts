import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DB, openDb } from '@/lib/db.ts';

const mocks = vi.hoisted(() => ({ session: vi.fn(), db: undefined as unknown }));
vi.mock('next-auth', () => ({ getServerSession: mocks.session }));
vi.mock('@/lib/server-db.ts', () => ({ readDb: async () => mocks.db, writeDb: async () => mocks.db }));

const { anonVisitor } = await import('@/lib/ask/anon.ts');
const { logAsk, taipeiDate } = await import('@/lib/ask/quota.ts');
const { cancelShare, getShare, isShareCode, listShares, plainAnswer, removeShare, SHARE_DAILY_LIMIT, shareAnswer, withoutLabels } = await import('@/lib/ask/share.ts');
const { fitLines, fitRows, rowsOf, shareImage, shareLines } = await import('@/lib/og/share-image.tsx');
const { DELETE, POST } = await import('@/app/api/share/route.ts');
const { POST: takeDown } = await import('@/app/api/admin/shares/route.ts');
const { GET: tallImage } = await import('@/app/a/[code]/image/route.ts');
const { stripAskLog } = await import('../worker/backup.ts');
const { purgeShares } = await import('../worker/shares.ts');
const { compactDb } = await import('../worker/stats.ts');

let db: DB;
beforeEach(() => {
  db = openDb(':memory:');
  mocks.db = db;
  mocks.session.mockResolvedValue(null);
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');
});
afterEach(() => vi.unstubAllEnvs());

const sources = [
  { n: 2, ep: 709, t: 754, text: '主委說這家「真的很下飯」', label: null },
  { n: 5, ep: 700, t: 60, text: '第二段', label: null },
];
const ask = (userId: string, extra: object = {}, on = db) =>
  logAsk(on, { userId, question: '哪一集講過椒鹽肥腸？', outcome: 'answered', answer: 'EP709｜他說「真的很下飯」[2]。\n- EP700・EP709｜**也提到** [5][2]', cited: 2, sources, ...extra })!;
const share = (userId: string, id: number, on = db) => {
  const r = shareAnswer(on, userId, id);
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe('shareAnswer', () => {
  it('copies the question, answer and sources, and nothing about who asked', () => {
    const { code } = share('u1', ask('u1'));
    expect(isShareCode(code)).toBe(true);
    const s = getShare(db, code)!;
    expect(s.question).toBe('哪一集講過椒鹽肥腸？');
    expect(s.answer).toBe('他說「真的很下飯」[2]。\n- **也提到** [5][2]');
    expect(Object.keys(s.sources)).toEqual(['2', '5']);
    expect(JSON.stringify(s)).not.toContain('u1');
    expect(plainAnswer(s)).toBe('EP709 他說「真的很下飯」。 EP700・EP709 也提到');
  });

  it("refuses someone else's, one without sources, and one that is not there", () => {
    expect(shareAnswer(db, 'u2', ask('u1'))).toEqual({ ok: false, reason: 'missing' });
    expect(shareAnswer(db, 'u1', 999)).toEqual({ ok: false, reason: 'missing' });
    expect(shareAnswer(db, 'u1', ask('u1', { outcome: 'no_source', sources: [] }))).toEqual({ ok: false, reason: 'no_source' });
    expect(shareAnswer(db, 'u1', ask('u1', { outcome: 'error', answer: undefined }))).toEqual({ ok: false, reason: 'no_source' });
  });

  it('gives the same page and key when shared again, a new one once cancelled', () => {
    const id = ask('u1');
    const a = share('u1', id);
    expect(share('u1', id)).toEqual(a);
    expect(cancelShare(db, a.code, 'f'.repeat(32))).toBe('wrong');
    expect(cancelShare(db, a.code, a.key)).toBe('ok');
    expect(cancelShare(db, a.code, a.key)).toBe('gone');
    expect(getShare(db, a.code)).toBeNull();
    expect(share('u1', id).code).not.toBe(a.code);
  });

  it('caps a day, cancelled ones included', () => {
    for (let i = 0; i < SHARE_DAILY_LIMIT; i++) share('u1', ask('u1'));
    const first = listShares(db, 1, 0)!.items[0]!.code;
    removeShare(db, first, 'sharer');
    expect(shareAnswer(db, 'u1', ask('u1'))).toEqual({ ok: false, reason: 'limit' });
    expect(shareAnswer(db, 'u2', ask('u2')).ok).toBe(true);
    expect(shareAnswer(db, 'u1', ask('u1'), new Date(Date.now() + 86_400_000)).ok).toBe(true);
  });

  it('stays down once an admin took it down', () => {
    const id = ask('u1');
    const { code, key } = share('u1', id);
    expect(removeShare(db, code, 'admin')).toBe(true);
    expect(getShare(db, code)).toBeNull();
    expect(shareAnswer(db, 'u1', id)).toEqual({ ok: false, reason: 'removed' });
    expect(cancelShare(db, code, key)).toBe('gone');
  });

  it('is unavailable on a database the migration has not reached', () => {
    const id = ask('u1');
    db.exec('DROP TABLE shares');
    expect(shareAnswer(db, 'u1', id)).toEqual({ ok: false, reason: 'unavailable' });
    expect(getShare(db, 'a'.repeat(14))).toBeNull();
    expect(listShares(db, 1, 0)).toBeNull();
    expect(purgeShares(db)).toBe(0);
  });

  it('takes off every form of label the log writes', () => {
    expect(withoutLabels('EP1・EP2・EP3 等 5 集｜a\n- EP9｜b\nEP7 說 c')).toBe('a\n- b\nEP7 說 c');
  });
});

describe('what is kept', () => {
  it('outlives its question without saying whose it was; removed ones go', () => {
    const [kept, cancelled, down] = [ask('u1'), ask('u1'), ask('u1')].map((id) => share('u1', id).code) as [string, string, string];
    const yesterday = new Date(Date.now() - 86_400_000);
    removeShare(db, cancelled, 'sharer', yesterday);
    removeShare(db, down, 'admin', yesterday);
    const codes = () => listShares(db, 9, 0)!.items.map((s) => s.code).sort();
    expect(purgeShares(db)).toBe(1);
    expect(codes()).toEqual([kept, down].sort()); // the answer could still be shared again
    db.exec('DELETE FROM ask_log');
    expect(purgeShares(db)).toBe(3);
    expect(codes()).toEqual([kept]);
    expect(getShare(db, kept)).not.toBeNull();
    expect(listShares(db, 9, 0)!.items[0]).toMatchObject({ user: null, askId: null });
    expect(purgeShares(db)).toBe(0);
  });

  it('leaves no words of a cancelled one on disk, and no account in a backup', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gooaye-'));
    const file = path.join(dir, 'app.db');
    const live = openDb(file);
    const gone = share('secret-user', ask('secret-user', { question: 'secret-words' }, live), live);
    const kept = share('secret-user', ask('secret-user', { question: 'public-words' }, live), live);
    cancelShare(live, gone.code, gone.key);
    live.exec('DELETE FROM ask_log');
    const onDisk = (f: string, text: string) => [f, `${f}-wal`].some((x) => fs.existsSync(x) && fs.readFileSync(x).includes(text));
    compactDb(live, purgeShares(live));
    expect(onDisk(file, 'secret-words')).toBe(false);
    expect(onDisk(file, 'secret-user')).toBe(false);
    ask('secret-user', {}, live);
    live.prepare('UPDATE shares SET user_id = ?, ask_id = 1').run('secret-user');
    const copy = path.join(dir, 'copy.db');
    await live.backup(copy);
    live.close();
    stripAskLog(copy);
    expect(onDisk(copy, 'secret-user')).toBe(false);
    const restored = openDb(copy, { readonly: true });
    expect(getShare(restored, kept.code)!.question).toBe('public-words');
    restored.close();
  });
});

describe('/api/share', () => {
  const TOKEN = 'a'.repeat(32);
  const req = (method: string, body: unknown, headers: Record<string, string> = {}) =>
    new Request('http://localhost/api/share', { method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it("shares a visitor's own answer of the day, and cancels by key alone", async () => {
    const id = ask(anonVisitor(TOKEN, '127.0.0.1', taipeiDate())!.id);
    expect((await POST(req('POST', { id }))).status).toBe(401);
    expect((await POST(req('POST', { id }, { cookie: `gooaye_anon=${'b'.repeat(32)}` }))).status).toBe(404);
    const res = await POST(req('POST', { id }, { cookie: `gooaye_anon=${TOKEN}` }));
    expect(res.status).toBe(200);
    const made = (await res.json()) as { code: string; key: string };
    expect((await DELETE(req('DELETE', { code: made.code, key: 'nope' }))).status).toBe(403);
    expect(getShare(db, made.code)).not.toBeNull();
    expect((await DELETE(req('DELETE', made))).status).toBe(200);
    expect(getShare(db, made.code)).toBeNull();
  });

  it('refuses another site', async () => {
    mocks.session.mockResolvedValue({ user: { id: 'u1' } });
    const id = ask('u1');
    expect((await POST(req('POST', { id }, { origin: 'https://evil.example', host: 'localhost' }))).status).toBe(403);
    expect((await POST(req('POST', { id, question: 'my own words' }))).status).toBe(400);
  });

  it('is taken down by an admin only', async () => {
    vi.stubEnv('ADMIN_USER_ID', 'boss');
    const { code } = share('u1', ask('u1'));
    mocks.session.mockResolvedValue({ user: { id: 'u1' } });
    expect((await takeDown(req('POST', { code }))).status).toBe(404);
    expect(getShare(db, code)).not.toBeNull();
    mocks.session.mockResolvedValue({ user: { id: 'boss' } });
    expect((await takeDown(req('POST', { code }))).status).toBe(200);
    expect(getShare(db, code)).toBeNull();
  });
});

describe('the images', () => {
  const size = (b: ArrayBuffer) => [new DataView(b).getUint32(16), new DataView(b).getUint32(20)];

  it('cuts the answer to the room there is', () => {
    const l = (text: string, label = '') => ({ label, text, li: false });
    const b = { font: 20, units: 10, gap: 10 }; // a row is 29 px, a label's 23.2
    expect(fitLines([l('一二三'), l('四五六')], b, 68)).toEqual({ lines: [l('一二三'), l('四五六')], cut: false });
    const long = fitLines([l('字'.repeat(100), 'EP1'), l('後面')], b, 100);
    expect(long.cut).toBe(true);
    expect(long.lines).toHaveLength(1);
    expect(long.lines[0]!.text).toMatch(/^字{1,19}…$/);
    // No room for the second one's label and text: the first says there is more
    expect(fitLines([l('一。', 'EP1'), l('二', 'EP2')], b, 100)).toEqual({ lines: [l('一…', 'EP1')], cut: true });
  });

  it('counts a Latin word as moving to the next row whole', () => {
    expect(rowsOf('一二三四五六七八九十', 10)).toBe(1);
    expect(rowsOf('一二三四五六七 semiconductor', 10)).toBe(2); // 7 + 0.55 + 7.15
    expect(rowsOf('x'.repeat(40), 10)).toBe(3);
    expect(fitRows('一二三四五六七 semiconductor 的比較', 10, 1)).toMatch(/…$/);
    const q = '主持人在哪一集提到 International Semiconductor Manufacturing Corporation 跟 Taiwan Semiconductor 的比較？';
    expect(fitRows(q, 22, 2)).toMatch(/…$/);
  });

  it('draws a question the fonts have no character of', async () => {
    const { code } = share('u1', ask('u1', { question: '한국어 😂' }));
    expect(size(await shareImage(getShare(db, code)!, 'wide'))).toEqual([1200, 630]);
  }, 30_000);

  it('names the episodes and times it cites once each', () => {
    const { lines, sources: at } = shareLines(getShare(db, share('u1', ask('u1')).code)!);
    expect(lines.map((x) => x.label)).toEqual(['EP709', 'EP700・EP709']);
    expect(at).toEqual(['EP709 12:34', 'EP700 1:00']);
  });

  it('draws both shapes, with emoji and long words too, and none once cancelled', async () => {
    const id = ask('u1', { question: `😂${'很長的問題'.repeat(50)}`, answer: `EP709｜${'😂 supercalifragilistic 很長的回答'.repeat(60)} [2]` });
    const { code, key } = share('u1', id);
    const s = getShare(db, code)!;
    expect(size(await shareImage(s, 'wide'))).toEqual([1200, 630]);
    const at = { params: Promise.resolve({ code }) };
    const res = await tallImage(new Request('http://localhost/'), at);
    expect(res.headers.get('cache-control')).toMatch(/^private/);
    expect(size(await res.arrayBuffer())).toEqual([1080, 1350]);
    cancelShare(db, code, key);
    expect((await tallImage(new Request('http://localhost/'), at)).status).toBe(404);
  }, 30_000);
});
