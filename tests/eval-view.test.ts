import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { currentPrompt, promptRecord } from '../scripts/eval/prompt.ts';
import { type GoldenQuestion, questionHash } from '../scripts/eval/golden.ts';
import type { Checks, EvalResult, RunResult } from '../scripts/eval/score.ts';
import { EvalView, failureKinds, readReceived } from '../scripts/eval/view-data.ts';

const golden: GoldenQuestion = { id: 'detail-01', type: 'detail', question: '問題？', expect_eps: [709], queries: [], points: ['說是 EP709'], must_not: [], refuse: false };
const checks: Checks = { retrieved: true, cited: true, mustNot: [], refuse: null, misCited: [], points: [{ ok: true, reason: '有' }] };
const run = (over: Partial<RunResult> = {}): RunResult => ({
  answer: '他說打網球 [1]',
  shown: 'EP709｜他說打網球 [1]',
  sources: [{ n: 1, ep: 709, t: 60 }, { n: 2, ep: 700, t: 5 }],
  retrievedEps: [700, 709],
  citedEps: [709],
  cited: 1,
  citedSources: [{ n: 1, ep: 709, t: 60, text: '打網球' }],
  pass: true,
  checks,
  toolCalls: [],
  ms: 1000,
  costUsd: 0.01,
  judgeCostUsd: 0,
  ...over,
});
const result = (sha: string, startedAt: string, over: Partial<EvalResult['meta']> = {}, runs = [run()]): EvalResult => ({
  meta: { startedAt, sha, db: { file: 'x.db', count: 1, oldest: 709, newest: 709, stamp: '1' }, askModel: 'm', judgeModel: 'j', runs: 1, partial: false, ...over },
  questions: [{ id: golden.id, type: golden.type, hash: questionHash(golden), status: runs.every((r) => r.pass) ? 'pass' : 'fail', runs, golden }],
});

describe('failureKinds', () => {
  const failed = (over: Partial<Checks>, error?: string) => failureKinds(run({ pass: false, checks: { ...checks, ...over }, error }));
  const wrong = [{ ok: false, reason: '沒有' }];
  it('says where a run went wrong', () => {
    expect(failureKinds(run())).toEqual([]);
    expect(failed({ points: wrong })).toEqual(['points']);
    expect(failed({ refuse: false, cited: null })).toEqual(['refuse']);
    expect(failed({}, 'timeout')).toEqual(['error']);
  });
  it('tells a search that missed from an answer that ignored it, without counting the points again', () => {
    expect(failed({ retrieved: false, cited: false, points: wrong })).toEqual(['search']);
    expect(failed({ cited: false, points: wrong })).toEqual(['cite']);
  });
});

describe('readReceived', () => {
  it('takes the passages and the notes apart', () => {
    const transcript = '<transcript n="3" ep="709" t="1:00" date="2026-11-01">[3] EP709 2026-11-01｜第一行\n［4］ 第二行</transcript>';
    const mention = '<mention n="4" ep="700" t="0:05" date="2026-10-01" category="運動" name="網球" code="X">[4] EP700 2026-10-01｜每天打</mention>';
    expect(readReceived(`${transcript}\n${mention}\n（提醒）`)).toEqual({
      passages: [{ n: 3, ep: 709, label: null, text: '第一行\n［4］ 第二行' }, { n: 4, ep: 700, label: '運動・網球', text: '每天打' }],
      notes: '（提醒）',
    });
    expect(readReceived('沒有找到相關片段')).toEqual({ passages: [], notes: '沒有找到相關片段' });
  });
});

describe('promptRecord', () => {
  it('leaves the date and the archive out, so they never make a new version', () => {
    const p = currentPrompt();
    expect(p.normal.system).toContain('今天是 〈today〉');
    expect(p.normal.system).not.toContain('undefined');
    expect(p.normal.tools.map((t) => t.name)).toEqual(['search_transcript', 'search_mentions']);
    expect(p.broad!.system).toContain('擴大搜尋');
    expect(JSON.stringify(p.broad!.tools)).not.toContain('since');
  });
  it('changes its hash with the prompt or the tools', () => {
    const at = (text: string, description: string) => promptRecord({ systemPrompt: () => text, tools: [{ type: 'function', name: 't', description }] });
    expect(at('a', 'x')).toMatchObject({ broad: null, hash: at('a', 'x').hash });
    expect(at('b', 'x').hash).not.toBe(at('a', 'x').hash);
    expect(at('a', 'y').hash).not.toBe(at('a', 'x').hash);
  });
});

describe('EvalView', () => {
  let dir: string;
  const save = (name: string, data: unknown) => fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data));
  const view = () => new EvalView(dir, path.resolve(import.meta.dirname, '..'));
  beforeEach(() => void (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-view-'))));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('lists each run once, newest first, and marks the baseline', () => {
    const old = result('aaaaaaa', '2026-11-10T10:00');
    save('2026-11-10T1000-aaaaaaa.json', old);
    save('baseline.json', old);
    save('baseline-aaaaaaa-21eps.json', old);
    save('2026-11-11T1000-bbbbbbb-dirty-123456-partial.json', result('bbbbbbb-dirty-123456', '2026-11-11T10:00', { partial: true }));
    save('2026-11-11T1000-bbbbbbb-retrieval.json', { meta: {}, questions: [] });
    save('2026-11-12T1000-ccccccc.json', '{"meta": {');
    expect(view().list().map((i) => [i.name, i.kind, i.baseline, i.dirty])).toEqual([
      ['2026-11-11T1000-bbbbbbb-dirty-123456-partial.json', 'partial', false, true],
      ['2026-11-10T1000-aaaaaaa.json', 'full', true, false],
    ]);
  });

  it('shows the baseline itself when its original is gone, and an empty folder as nothing', () => {
    expect(view().list()).toEqual([]);
    save('baseline.json', result('aaaaaaa', '2026-11-10T10:00'));
    expect(view().list()).toMatchObject([{ name: 'baseline.json', baseline: true }]);
  });

  it('sees a result that changed since it was read', () => {
    const v = view();
    save('2026-11-10T1000-aaaaaaa.json', result('aaaaaaa', '2026-11-10T10:00'));
    expect(v.list()[0]!.total).toEqual({ pass: 1, unstable: 0, fail: 0 });
    save('2026-11-10T1000-aaaaaaa.json', result('aaaaaaa', '2026-11-10T10:00', {}, [run({ pass: false })]));
    expect(v.list()[0]!.total).toEqual({ pass: 0, unstable: 0, fail: 1 });
  });

  it('compares two runs and opens only listed files', () => {
    save('2026-11-10T1000-aaaaaaa.json', result('aaaaaaa', '2026-11-10T10:00'));
    save('2026-11-11T1000-bbbbbbb.json', result('bbbbbbb', '2026-11-11T10:00', {}, [run({ pass: false, checks: { ...checks, points: [{ ok: false, reason: '沒有' }] } })]));
    const v = view();
    const r = v.run('2026-11-11T1000-bbbbbbb.json', '2026-11-10T1000-aaaaaaa.json')!;
    expect(r.questions).toMatchObject([{ question: '問題？', status: 'fail', runs: [{ pass: false, kinds: ['points'] }] }]);
    expect(r.before).toMatchObject({ diff: { regressed: ['detail-01'] }, status: { 'detail-01': 'pass' } });
    expect(v.run('../../package.json')).toBeNull();
    expect(v.question('2026-11-11T1000-bbbbbbb.json', 'nope-01')).toBeNull();
  });

  it('shows a question as the page showed it, with the passages left uncited', () => {
    save('2026-11-10T1000-aaaaaaa.json', result('aaaaaaa', '2026-11-10T10:00'));
    const q = view().question('2026-11-10T1000-aaaaaaa.json', 'detail-01')!;
    expect(q).toMatchObject({ exact: true, needed: 1, previous: null, next: null });
    expect(q.runs[0]!.blocks[0]!.eps).toEqual([709]);
    expect(q.runs[0]!.otherSources).toEqual([{ n: 2, ep: 700, t: 5 }]);
  });

  it('counts changes only over the questions both runs share', () => {
    const before = result('aaaaaaa', '2026-11-10T10:00');
    const after = result('bbbbbbb', '2026-11-11T10:00');
    after.questions.push({ ...after.questions[0]!, id: 'detail-02', status: 'fail', runs: [run({ pass: false, checks: { ...checks, retrieved: false, cited: false } })] });
    save('2026-11-10T1000-aaaaaaa.json', before);
    save('2026-11-11T1000-bbbbbbb.json', after);
    const { shared } = view().run('2026-11-11T1000-bbbbbbb.json', '2026-11-10T1000-aaaaaaa.json')!.before!;
    expect(shared).toMatchObject({ count: 1, before: { total: { pass: 1 } }, after: { total: { pass: 1, fail: 0 }, summary: { hit: { ok: 1, of: 1 } } } });
  });

  it('opens the first results, which saved no sources', () => {
    const { sources: _s, citedSources: _c, shown: _w, ...old } = run();
    save('2026-11-10T1000-aaaaaaa.json', result('aaaaaaa', '2026-11-10T10:00', {}, [old as RunResult]));
    const r = view().question('2026-11-10T1000-aaaaaaa.json', 'detail-01')!.runs[0]!;
    expect(r).toMatchObject({ otherSources: [], citedSources: null });
    expect(r.blocks[0]!.parts).toContainEqual({ kind: 'cite', n: 1 });
  });

  it('groups runs by the prompt saved with them; uncommitted code without one is unknown', async () => {
    const now = currentPrompt();
    save('2026-11-10T1000-aaaaaaa-dirty-1.json', result('aaaaaaa-dirty-1', '2026-11-10T10:00', { prompt: now }));
    save('2026-11-11T1000-aaaaaaa-dirty-2.json', result('aaaaaaa-dirty-2', '2026-11-11T10:00', { prompt: { ...now, hash: 'other' } }));
    save('2026-11-12T1000-aaaaaaa-dirty-3.json', result('aaaaaaa-dirty-3', '2026-11-12T10:00'));
    const p = await view().promptVersions();
    expect(p.versions.map((v) => [v.record.hash, v.current, v.runs.length])).toEqual([[now.hash, true, 1], ['other', false, 1]]);
    expect(p.unknown).toEqual(['2026-11-12T1000-aaaaaaa-dirty-3.json']);
  });
});
