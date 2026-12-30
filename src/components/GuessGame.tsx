'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { PlayTs } from '@/components/StockPlayer';
import type { Daily, DailyQuestion } from '@/lib/guess/daily';
import { taipeiDate } from '@/lib/format';
import { addGuess, GUESS_PATH, guessDay, type GuessEvent, isStale, type Mark, markOf, openDay, type Saved, setOf, shareText, squares, STORE_KEY } from '@/lib/guess/guess';

const VERDICT: Record<Mark, string> = { hit: '猜中了！', near: '差一年！', miss: '猜錯了。' };

// Only a count (src/lib/guess/stats.ts); the game goes on whether it arrives or not
function count(event: GuessEvent) {
  fetch('/api/guess', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event }), keepalive: true }).catch(() => {});
}

function Listen({ q }: { q: DailyQuestion }) {
  return (
    <div className="guess-listen">
      <PlayTs className="btn primary" episodeNo={q.no} t={q.t} point={q.point}>
        ▶ 聽這一段
      </PlayTs>
      <Link className="btn" href={`/ep/${q.no}?t=${q.t}`} prefetch={false}>
        看 EP{q.no}
      </Link>
    </div>
  );
}

export function GuessGame({ daily: { day, years, questions } }: { daily: Daily }) {
  const total = questions.length;
  const set = setOf(questions);
  const router = useRouter();
  // null until the browser's own state is read: the buttons wait for it, so a guess can't be
  // made on a question already answered
  const [saved, setSaved] = useState<Saved | null>(null);
  // The question on screen; `total`: the result
  const [at, setAt] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const next = useRef<HTMLButtonElement>(null);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(STORE_KEY);
    } catch {
      // No storage (blocked): a game that isn't remembered
    }
    const s = openDay(raw, day, set);
    setSaved(s);
    setAt(s.guesses.length);
  }, [day, set]);

  // A tab left open over midnight (phones bring them back as they were) gets the new day's
  // lines when it is looked at again; the page's key starts the game over
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && guessDay(taipeiDate()) !== day) router.refresh();
    };
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pageshow', check);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pageshow', check);
    };
  }, [day, router]);

  function keep(s: Saved) {
    setSaved(s);
    try {
      if (!isStale(localStorage.getItem(STORE_KEY), day)) localStorage.setItem(STORE_KEY, JSON.stringify(s));
    } catch {}
  }

  const guessed = saved?.guesses[at];
  // The answered question's 下一句 takes the focus the pressed year (now disabled) had
  useEffect(() => {
    if (guessed !== undefined) next.current?.focus({ preventScroll: true });
  }, [guessed]);

  function guess(year: number) {
    if (!saved || guessed !== undefined) return;
    const s = addGuess(saved, year, total);
    keep(s);
    if (s.guesses.length === 1) count('start');
    if (s.guesses.length === total) {
      count('finish');
      if (s.streak > 1) count('again');
    }
  }

  function go() {
    setAt(at + 1);
    requestAnimationFrame(() => top.current?.focus({ preventScroll: true }));
    window.scrollTo({ top: 0 });
  }

  const marks = questions.map((q, i) => (saved?.guesses[i] === undefined ? null : markOf(saved.guesses[i], q.year)));
  const done = marks.filter((m) => m !== null);

  async function share() {
    if (!saved) return;
    const text = shareText(day, done, `${window.location.origin}${GUESS_PATH}`);
    setNote(null);
    try {
      if (typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ text });
      } else {
        await navigator.clipboard.writeText(text);
        setNote('成績複製好了，貼給朋友吧。');
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) setNote(`分享不了，請自己複製：\n${text}`);
      return;
    }
    if (!saved.shared) {
      count('share');
      keep({ ...saved, shared: true });
    }
  }

  const q = questions[at];
  if (q) {
    const mark = guessed === undefined ? null : markOf(guessed, q.year);
    return (
      <section className="card guess-card" ref={top} tabIndex={-1} aria-label={`第 ${at + 1} 題，共 ${total} 題`} aria-busy={!saved}>
        <div className="guess-progress">
          <span>
            第 {at + 1} 題／共 {total} 題
          </span>
          <span aria-hidden="true">{squares(done)}</span>
        </div>
        <blockquote>「{q.text}」</blockquote>
        {q.about && <p className="muted guess-about">（{q.about}）</p>}
        <div className="guess-years" role="group" aria-label="猜哪一年">
          {years.map((y) => (
            <button
              key={y}
              type="button"
              disabled={!saved || guessed !== undefined}
              className={mark && y === q.year ? 'right' : y === guessed ? 'wrong' : undefined}
              onClick={() => guess(y)}
            >
              {y}
              {mark && y === q.year && <span className="sr-only">（答案）</span>}
              {mark && y === guessed && y !== q.year && <span className="sr-only">（你猜的）</span>}
            </button>
          ))}
        </div>
        <div role="status">
          {mark && (
            <div className="guess-answer">
              <p>
                <b>{VERDICT[mark]}</b> 這是 {q.date} 的 EP{q.no}。
              </p>
              {q.line && <p className="muted">那集的重點：{q.line}</p>}
            </div>
          )}
        </div>
        {mark && (
          <>
            <Listen q={q} />
            <button type="button" className="guess-next" ref={next} onClick={go}>
              {at + 1 < total ? '下一句' : '看成績'}
            </button>
          </>
        )}
      </section>
    );
  }

  return (
    <section className="card guess-card" ref={top} tabIndex={-1} aria-label="今天的成績">
      <div className="guess-score">
        <span className="muted">股癌猜年份 #{day}</span>
        <b>
          {done.filter((m) => m === 'hit').length}／{total}
        </b>
        <span className="guess-squares" role="img" aria-label={done.map((m) => VERDICT[m]).join('')}>
          {squares(done)}
        </span>
        {saved && saved.streak > 1 && <span>連續玩了 {saved.streak} 天</span>}
      </div>
      <button type="button" className="guess-next" onClick={share}>
        分享成績
      </button>
      {note && (
        <p className="fine guess-note" role="status">
          {note}
        </p>
      )}
      <ol className="guess-review">
        {questions.map((x, i) => (
          <li key={`${x.no}:${x.t}`}>
            <p>
              <b>{x.year}</b>「{x.text}」
            </p>
            <p className="muted">
              你猜 {saved?.guesses[i]}，{x.date}播出
            </p>
            <Listen q={x} />
          </li>
        ))}
      </ol>
      <p className="guess-more">今晚 12 點換新題。還想到哪一句，可以<Link href="/ask">問 AI 在哪一集</Link>。</p>
    </section>
  );
}
