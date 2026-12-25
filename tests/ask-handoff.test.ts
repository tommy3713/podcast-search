import { describe, expect, it } from 'vitest';
import { MAX_QUESTION_CHARS } from '@/lib/ask/agent.ts';
import { aboutEpisode, leaveQuestion, QUESTION_MAX_CHARS, takeQuestion } from '@/lib/ask/handoff.ts';
import { episodeQuestions } from '@/lib/ask/suggest.ts';

const S = { entry: 'home', send: true } as const;

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
}

describe('a question asked from another page', () => {
  it('has the same limit as the API', () => {
    expect(QUESTION_MAX_CHARS).toBe(MAX_QUESTION_CHARS);
  });

  it('is sent once', () => {
    const s = store();
    leaveQuestion(' 哪一集講過釣魚？ ', S, s);
    expect(takeQuestion('哪一集講過釣魚？', s)).toEqual(S);
    expect(takeQuestion('哪一集講過釣魚？', s)).toBeNull();
  });

  it('is not sent for a link nobody pressed 問 AI for', () => {
    const s = store();
    expect(takeQuestion('買什麼？', s)).toBeNull();
    leaveQuestion('哪一集講過釣魚？', S, s);
    expect(takeQuestion('買什麼？', s)).toBeNull();
    leaveQuestion('', S, s);
    expect(takeQuestion('', s)).toBeNull();
  });

  it('is only filled in when it was left long ago, or storage is blocked or holds junk', () => {
    const s = store();
    leaveQuestion('網球', S, s, 0);
    expect(takeQuestion('網球', s, 11 * 60_000)).toBeNull();
    s.setItem('gooaye.ask.send', '{');
    expect(takeQuestion('網球', s)).toBeNull();
    const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => {} };
    expect(() => leaveQuestion('網球', S, blocked)).not.toThrow();
    expect(takeQuestion('網球', blocked)).toBeNull();
  });
});

describe('where it was asked from', () => {
  it('comes with a question that is only filled in, too', () => {
    const s = store();
    leaveQuestion('主委怎麼談網球？', { entry: 'topic', send: false }, s);
    expect(takeQuestion('主委怎麼談網球？', s)).toEqual({ entry: 'topic', send: false });
  });

  it('is this page when what was left says something else', () => {
    const s = store();
    s.setItem('gooaye.ask.send', JSON.stringify({ q: '網球', at: Date.now(), entry: 'elsewhere', send: true }));
    expect(takeQuestion('網球', s)).toEqual({ entry: 'ask', send: true });
    // Left by a tab opened before the release that added both: always meant to be sent
    s.setItem('gooaye.ask.send', JSON.stringify({ q: '網球', at: Date.now() }));
    expect(takeQuestion('網球', s)).toEqual({ entry: 'ask', send: true });
  });
});

describe('問這一集', () => {
  it('names the episode unless the listener named one', () => {
    expect(aboutEpisode(725, ' 他怎麼看 AI？ ')).toBe('EP725：他怎麼看 AI？');
    expect(aboutEpisode(725, '跟 ep 700 說的一樣嗎？')).toBe('跟 ep 700 說的一樣嗎？');
    for (const q of ['第700集講了什麼？', '第 3 集講了什麼？', '700集講了什麼？', '跟EP700一樣嗎？']) expect(aboutEpisode(725, q)).toBe(q);
    for (const q of ['他說的 Step 2 是什麼？', '這部影集有 10 集嗎？']) expect(aboutEpisode(725, q)).toBe(`EP725：${q}`);
  });

  const chapter = (title: string, bullets: number, ad = false) => ({ t: 0, title, ad, quote: null, bullets: Array.from({ length: bullets }, () => ({ t: 0, text: 'x' })) });
  const chapters = [chapter('床墊業配', 9, true), chapter('聽眾 Q&A', 8), chapter('半馬完賽', 2), chapter('資安行情', 5), chapter('AI 護城河', 3)];

  it('suggests the longest chapter, then what other episodes say', () => {
    expect(episodeQuestions(725, { chapters }, ['主委怎麼談網球？', '主委談過台積電的什麼？'])).toEqual([
      'EP725 的「資安行情」在講什麼？',
      '主委怎麼談網球？',
      '主委談過台積電的什麼？',
    ]);
  });

  it('fills in with the next chapters', () => {
    expect(episodeQuestions(725, { chapters }, [])).toEqual(['EP725 的「資安行情」在講什麼？', 'EP725 的「AI 護城河」在講什麼？', 'EP725 的「半馬完賽」在講什麼？']);
    expect(episodeQuestions(1, { chapters: [] }, [])).toEqual([]);
  });
});
