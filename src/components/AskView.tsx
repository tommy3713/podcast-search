'use client';

import Link from 'next/link';
import { Fragment, memo, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import type { AskEvent, Source } from '@/lib/ask/agent';
import { citedOrder, episodeLabel, groupBlocks, labelBlocks, type LabeledBlock, OTHER_SOURCES_SHOWN, otherSources, parseAnswer, splitEvents } from '@/lib/ask/render';
import { type Entry, ENTRY_HEADER } from '@/lib/ask/entry';
import { takeQuestion } from '@/lib/ask/handoff';
import { previewParts, type SourceFocus, sourceFocus, sourceHref, termFocus } from '@/lib/ask/focus';
import { formatDate } from '@/lib/format';
import { formatTimestamp } from '@/lib/summary';
import type { ShowcaseItem } from '@/lib/ask/showcase';
import { LoginButton } from '@/components/UserMenu';
import { MAX_RATING_NOTE_CHARS, type Rating, RATING_ICON, RATING_LABEL, RATING_REASONS, RATINGS, type RatingReason, REASON_LABEL } from '@/lib/ask/rating';

type Msg = {
  id: string;
  q: string;
  status: string | null;
  sources: Record<number, Source>;
  text: string;
  done: boolean;
  error: string | null;
  logId?: number; // its ask_log id, which 擴大搜尋 sends back (absent on answers kept from before)
  broadOf?: string; // 擴大搜尋: the message it broadened
  broadened?: boolean; // 擴大搜尋 was asked for this one
  rating?: Rating; // the listener's 😀 / 🙁, as the server took it
  ratingDone?: boolean; // 😀, or 🙁 with its reasons sent (the form for them is closed)
  ratingReasons?: RatingReason[]; // with 🙁, what was last sent
  ratingNote?: string;
  // Asked without a login: rated under the browser's id for that Taipei day (`day`), so not on
  // a later day, not once signed in (nor an account's answer once signed out), and never broadened
  anon?: boolean;
  day?: string;
};

// The Taipei day in the browser, as the server counts it (quota.ts taipeiDate)
const taipeiToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

type Props = {
  episodeCount: number;
  initialQuota: number;
  dailyLimit: number;
  logDays: number;
  // The example questions (SHOWCASE_QUESTIONS that have an answer), shown before the first
  // question; picking one shows its answer asked ahead of time, never asks. With `showcase`
  // (signed out) the answers come with the page and the first is open; without, they load on
  // the first pick
  examples: string[];
  showcase?: ShowcaseItem[];
  initialQuestion: string;
  // Signed out: a few questions a day without a login (ANON_DAILY_LIMIT), with a login button,
  // and what signing in gets (USER_DAILY_LIMIT; quota.ts can't be imported here)
  signedIn?: boolean;
  loginLimit?: number;
};

// Keeps answers when you open a cited episode and come back; per tab, never sent anywhere
const STORAGE_KEY = 'gooaye.ask.v1';
const MAX_KEPT = 20;

function load(): Msg[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Msg[]).filter((m) => m.done || m.error) : [];
  } catch {
    return [];
  }
}

function save(msgs: Msg[]): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(msgs.slice(-MAX_KEPT)));
  } catch {
    // storage full or blocked: answers just won't survive navigation
  }
}

export function AskView({ episodeCount, initialQuota, dailyLimit, logDays, examples, showcase, initialQuestion, signedIn = true, loginLimit = dailyLimit }: Props) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [quota, setQuota] = useState(initialQuota);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState(initialQuestion);
  const loaded = useRef(false);
  // Where the question in the box came from, for the log; the next one is this page's own
  const entry = useRef<Entry>('ask');

  useEffect(() => {
    setMsgs(load());
    loaded.current = true;
  }, []);
  useEffect(() => {
    if (loaded.current && !busy) save(msgs);
  }, [msgs, busy]);
  // A question asked from another page of this site (handoff.ts) is sent on arrival; any other
  // ?q= only fills the box. In a timer so that React's development double run of effects takes
  // it once, after the kept answers are in.
  useEffect(() => {
    const timer = setTimeout(() => {
      const left = takeQuestion(initialQuestion);
      if (!left) return;
      entry.current = left.entry;
      if (left.send) askRef.current(initialQuestion);
    }, 0);
    return () => clearTimeout(timer);
  }, [initialQuestion]);

  const update = (id: string, f: (m: Msg) => Msg) => setMsgs((all) => all.map((m) => (m.id === id ? f(m) : m)));

  async function ask(question: string) {
    const text = question.trim();
    if (!text || busy || quota <= 0) return;
    setQ('');
    // A question that came in ?q= is asked now: left in the URL, a reload would fill it in again
    if (window.location.search) window.history.replaceState(null, '', window.location.pathname);
    const from = entry.current;
    entry.current = 'ask';
    await run({ q: text }, { question: text }, from);
  }

  const askRef = useRef(ask);
  askRef.current = ask;

  // 擴大搜尋: the same question once more, broader, as a new answer below; free, so not
  // stopped by a used-up quota. Marked at once, and saved at once (the list is only saved
  // while nothing streams), so leaving mid-answer doesn't bring the button back. Offered
  // again only where the server gave the try back: a cut-off answer (it says so), a dropped
  // connection, a full site or a migration not yet run; not a question it can't find (404)
  // or one already broadened (409).
  async function broaden(of: Msg) {
    if (busy || !of.logId || of.broadOf || of.broadened) return;
    setMsgs((all) => {
      const next = all.map((m) => (m.id === of.id ? { ...m, broadened: true } : m));
      save(next);
      return next;
    });
    const status = await run({ q: of.q, broadOf: of.id }, { retryOf: of.logId });
    if (status !== null && status !== 404 && status !== 409) update(of.id, (m) => ({ ...m, broadened: false }));
  }

  // Sends one request and streams its answer into a new message. Returns null when it
  // answered, else the status it was refused with (0 for a dropped connection, -1 for an
  // error the stream reported: the server gives a broadening back when nothing was answered).
  async function run(msg: Pick<Msg, 'q' | 'broadOf'>, body: { question: string } | { retryOf: number }, from?: Entry): Promise<number | null> {
    const id = `${Date.now()}`;
    setMsgs((all) => [...all, { id, ...msg, status: null, sources: {}, text: '', done: false, error: null, ...(signedIn ? {} : { anon: true, day: taipeiToday() }) }]);
    setBusy(true);
    requestAnimationFrame(() => document.getElementById(`msg-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(from ? { [ENTRY_HEADER]: from } : {}) },
        body: JSON.stringify(body),
      });
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => ({}))) as { error?: string; reason?: string };
        // Only their own questions running out counts them down: a full site (or, signed out, the
        // day's share for visitors or their network's) says so in the answer's place
        if (res.status === 429 && err.reason === 'user') setQuota(0);
        update(id, (m) => ({ ...m, error: err.error ?? '發生錯誤，請稍後再試。', done: true }));
        return res.status;
      }
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      let failed = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const { events, rest } = splitEvents(buf + value);
        buf = rest;
        for (const raw of events) {
          const e = JSON.parse(raw) as AskEvent;
          if (e.type === 'error') failed = true;
          apply(id, e);
        }
      }
      update(id, (m) => ({ ...m, done: true }));
      return failed ? -1 : null;
    } catch {
      update(id, (m) => ({ ...m, error: m.error ?? '連線中斷，請再試一次。', done: true }));
      return 0;
    } finally {
      setBusy(false);
    }
  }

  // Stable for the memoized messages, while calling the latest broaden (it reads busy)
  const broadenRef = useRef(broaden);
  broadenRef.current = broaden;
  const onBroaden = useCallback((m: Msg) => broadenRef.current(m), []);
  // Stable too: only sets state
  const onPatch = useCallback((id: string, patch: Partial<Msg>) => setMsgs((all) => all.map((m) => (m.id === id ? { ...m, ...patch } : m))), []);

  function apply(id: string, e: AskEvent) {
    switch (e.type) {
      case 'quota':
        return setQuota(e.remaining);
      case 'status':
        return update(id, (m) => ({ ...m, status: e.text }));
      case 'sources':
        return update(id, (m) => ({ ...m, sources: { ...m.sources, ...Object.fromEntries(e.sources.map((s) => [s.n, s])) } }));
      case 'delta':
        return update(id, (m) => ({ ...m, text: m.text + e.text }));
      case 'reset':
        return update(id, (m) => ({ ...m, text: '' }));
      case 'done':
        return update(id, (m) => ({ ...m, done: true }));
      case 'error':
        return update(id, (m) => ({ ...m, error: e.message, done: true }));
      case 'logged':
        return update(id, (m) => ({ ...m, logId: e.id }));
    }
  }

  const out = quota <= 0;
  return (
    <div className="ask">
      <div className="ask-head">
        <div>
          <h1>問所有集數</h1>
          <div className="fine">目前收錄 {episodeCount} 集，回答會附上集數和時間點</div>
        </div>
        {signedIn ? (
          <span className={`pill ${out ? 'warn' : 'info'}`}>今天剩 {quota} 次</span>
        ) : (
          <div className="ask-anon">
            <span className={`pill ${out ? 'warn' : 'info'}`}>免登入今天剩 {quota} 題</span>
            <LoginButton />
          </div>
        )}
      </div>

      {msgs.length === 0 && (
        <AskShowcase questions={examples} items={showcase}>
          {/* Here rather than in the sticky composer: seen before the first question, without
              taking screen space for good (and it comes and goes with the examples) */}
          <p className="fine" style={{ margin: 0 }}>
            找某一集時，寫你記得的原話、人名或英文最好找；不確定是什麼時候，就不要寫時間。
          </p>
          {signedIn ? (
            <p className="fine" style={{ margin: 0 }}>
              問題會傳給 OpenAI 產生回答，問答和你給的評分會連同帳號保存 {logDays} 天後自動刪除。<Link href="/about#privacy">隱私說明</Link>
            </p>
          ) : (
            <p className="fine" style={{ margin: 0 }}>
              不用登入每天可以問 {dailyLimit} 題，登入後每天 {loginLimit} 題，還能擴大搜尋。沒登入時，本站用瀏覽器的 cookie 和每天更換的代碼計算次數，不保存 IP；問題會傳給 OpenAI
              產生回答，問答和評分保存 {logDays} 天後自動刪除。<Link href="/about#privacy">隱私說明</Link>
            </p>
          )}
        </AskShowcase>
      )}

      <div style={{ display: 'grid', gap: 28 }}>
        {/* busy only where the button is, so the other answers keep their memo */}
        {msgs.map((m) => (
          <Message key={m.id} m={m} busy={m.logId && !m.broadOf && !m.broadened ? busy : false} onBroaden={onBroaden} onPatch={onPatch} signedIn={signedIn} />
        ))}
      </div>

      <form
        className="card composer"
        onSubmit={(e) => {
          e.preventDefault();
          ask(q);
        }}
      >
        {out &&
          (signedIn ? (
            <div className="notice warn">
              今天的 {dailyLimit} 次用完了，明天 00:00 重置。也可以用<Link href="/search">關鍵字搜尋</Link>，不限次數。
            </div>
          ) : (
            <div className="notice warn ask-anon-out">
              <span>
                今天免登入的 {dailyLimit} 題用完了，登入就能每天問 {loginLimit} 題；也可以用<Link href="/search">關鍵字搜尋</Link>，不限次數。
              </span>
              <LoginButton />
            </div>
          ))}
        <div className="field">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              // IME composition (注音、倉頡) uses Enter to pick characters
              if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
            }}
            maxLength={300}
            placeholder={out ? '明天再來問' : '問任何跟節目內容有關的問題'}
            aria-label="問題"
            autoComplete="off"
            disabled={out}
          />
          <button className="btn primary" type="submit" disabled={out || busy || !q.trim()}>
            {busy ? '回答中…' : '送出'}
          </button>
        </div>
      </form>
    </div>
  );
}

// Memoized: a streamed answer re-renders the list, and the finished ones above it haven't changed
const Message = memo(function Message({
  m,
  busy,
  onBroaden,
  onPatch,
  example,
  signedIn = true,
}: {
  m: Msg;
  busy: boolean;
  signedIn?: boolean;
  onBroaden: (m: Msg) => void;
  onPatch: (id: string, patch: Partial<Msg>) => void;
  // An answer asked ahead of time (AskShowcase): read only, so no rating and no 擴大搜尋,
  // and only some of the passages it didn't use are kept, out of othersFound
  example?: { othersFound: number };
}) {
  const epOf = new Map(Object.values(m.sources).map((s) => [s.n, s.ep]));
  const known = new Set(epOf.keys());
  const blocks = labelBlocks(parseAnswer(m.text, known, !m.done), epOf, !m.done);
  const citedNs = citedOrder(blocks);
  const cited = citedNs
    .map((n) => m.sources[n])
    .filter((s): s is Source => !!s);
  const found = Object.keys(m.sources).length;
  // Where in each cited passage the answer's words are: the card shows them, the link opens there
  const focus = sourceFocus(blocks, m.sources);

  return (
    <article className="msg" id={`msg-${m.id}`}>
      {m.broadOf && <span className="pill info broad-tag">擴大搜尋</span>}
      <h2 className="q">{m.q}</h2>
      {!m.done && !m.text && (
        <div className="status" role="status">
          {m.status ?? '思考中…'}
          {found > 0 && `・找到 ${found} 個相關片段`}
        </div>
      )}
      {cited.length > 0 && (
        <div className="srcs">
          {cited.map((s) => (
            <Link key={s.n} className="src" href={sourceHref(s, focus.get(s.n))}>
              <span className="h">
                <span className="n">{s.n}</span>EP{s.ep}
                <span className="mono muted" style={{ fontWeight: 400 }}>
                  {formatTimestamp(s.t)}
                </span>
              </span>
              <Preview s={s} f={focus.get(s.n)} />
            </Link>
          ))}
        </div>
      )}
      {(m.text || m.done) && !(m.error && !m.text) && (
        <div className="card ans">
          <AnswerBlocks blocks={blocks} sources={m.sources} focus={focus} />
          {!m.done && <span className="caret" />}
        </div>
      )}
      {m.error && <div className="notice warn">{m.error}</div>}
      {m.done && !m.error && (
        <p className="fine" style={{ margin: 0 }}>
          AI 根據逐字稿產生，可能有誤，請點出處核對原節目；不是投資建議。
        </p>
      )}
      {/* Answers kept from before ratings have no id to rate */}
      {m.done && !m.error && m.logId && !example && !!m.anon === !signedIn && (!m.anon || m.day === taipeiToday()) && <RateAnswer m={m} onPatch={onPatch} />}
      {m.done && !m.error && (
        <NotWhatYouWanted
          others={otherSources(m.sources, citedNs)}
          found={example?.othersFound}
          // Once per question, and not on a broad answer itself; answers kept from before have no id
          broaden={m.logId && !m.broadOf && !example && !m.anon && signedIn ? { done: !!m.broadened, busy, go: () => onBroaden(m) } : null}
          loginToBroaden={!example && !signedIn}
        />
      )}
    </article>
  );
});

// 😀 / 🙁 under a finished answer. Either is saved on the click, so a 🙁 counts even when the
// listener leaves without saying why; 🙁 then opens a form for the reasons and a note, which
// can be sent empty. Saved as the click happens (shown at once, put back if it fails).
// The reasons and note sent are kept on the message (and in sessionStorage), so reopening the
// form, after a reload too, starts from what the server has rather than sending it blank.
function RateAnswer({ m, onPatch }: { m: Msg; onPatch: (id: string, patch: Partial<Msg>) => void }) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reasons, setReasons] = useState<RatingReason[]>(m.ratingReasons ?? []);
  const [note, setNote] = useState(m.ratingNote ?? '');

  async function send(body: { rating: Rating; reasons?: RatingReason[]; note?: string | null }): Promise<boolean> {
    setSending(true);
    setError(null);
    try {
      const res = await fetch('/api/ask/rating', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: m.logId, ...body }),
      });
      if (res.ok) return true;
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      setError(err.error ?? '沒有送出，請再試一次。');
    } catch {
      setError('連線中斷，沒有送出，請再試一次。');
    } finally {
      setSending(false);
    }
    return false;
  }

  async function pick(rating: Rating) {
    if (sending) return;
    // 🙁 again opens its form again, to add or change the reasons
    if (rating === m.rating) return setOpen(rating === 'bad');
    // A new rating replaces the last whole on the server, reasons and note included
    const before = { rating: m.rating, ratingDone: m.ratingDone, ratingReasons: m.ratingReasons, ratingNote: m.ratingNote };
    onPatch(m.id, { rating, ratingDone: rating === 'good', ratingReasons: undefined, ratingNote: undefined });
    setReasons([]);
    setNote('');
    setOpen(rating === 'bad');
    if (!(await send({ rating }))) {
      onPatch(m.id, before);
      setReasons(before.ratingReasons ?? []);
      setNote(before.ratingNote ?? '');
      setOpen(false);
    }
  }

  async function submit() {
    if (sending) return;
    const sent = { reasons, note: note.trim() || null };
    if (await send({ rating: 'bad', ...sent })) {
      onPatch(m.id, { ratingDone: true, ratingReasons: sent.reasons, ratingNote: sent.note ?? undefined });
      setOpen(false);
    }
  }

  const toggle = (r: RatingReason) => setReasons((rs) => (rs.includes(r) ? rs.filter((x) => x !== r) : [...rs, r]));
  return (
    <>
      <div className="rate">
        <span>這個回答如何？</span>
        {RATINGS.map((r) => (
          <button
            key={r}
            type="button"
            className="rate-btn"
            aria-pressed={m.rating === r}
            aria-label={RATING_LABEL[r]}
            title={RATING_LABEL[r]}
            disabled={sending}
            onClick={() => pick(r)}
          >
            {RATING_ICON[r]}
          </button>
        ))}
        {!open && m.ratingDone && <span role="status">謝謝回饋！</span>}
        {error && <span className="rate-error">{error}</span>}
      </div>
      {open && m.rating === 'bad' && (
        <form
          className="card rate-why"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="eyebrow">哪裡不滿意？都可以不選、不寫</div>
          <div className="chips">
            {RATING_REASONS.map((r) => (
              <button key={r} type="button" className="chip" aria-pressed={reasons.includes(r)} onClick={() => toggle(r)}>
                {REASON_LABEL[r]}
              </button>
            ))}
          </div>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            // UTF-16 units: never more code points than the server takes
            maxLength={MAX_RATING_NOTE_CHARS}
            rows={2}
            placeholder="想補充的話（選填），例如你要找的是哪一集"
            aria-label="補充說明"
          />
          <div>
            <button className="btn primary" type="submit" disabled={sending}>
              送出
            </button>
          </div>
        </form>
      )}
    </>
  );
}

// Below every finished answer: what the searches found that the answer left out, and how
// to ask so the next search finds more. Closed until opened, even when the answer cites
// nothing: then the passages are often ones found only by meaning, about something else
// (asked about Rivian, EP706's Tesla Roadster), which the answer rightly didn't switch to.
// found: how many there were, when `others` is only the first of them (an example answer)
function NotWhatYouWanted({
  others,
  found = others.length,
  broaden,
  loginToBroaden = false,
}: {
  others: Source[];
  found?: number;
  broaden: { done: boolean; busy: boolean; go: () => void } | null;
  loginToBroaden?: boolean;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? others : others.slice(0, OTHER_SOURCES_SHOWN);
  return (
    <details className="ask-more">
      <summary>不是你要找的？</summary>
      <div className="ask-more-body">
        {broaden && (
          <div className="broaden">
            <button type="button" className="btn primary" onClick={broaden.go} disabled={broaden.done || broaden.busy}>
              {broaden.done ? '已擴大搜尋' : '擴大搜尋'}
            </button>
            <span className="fine">不限日期、換別的說法再找一次，不扣今天的次數。每題一次。</span>
          </div>
        )}
        {loginToBroaden && (
          <div className="broaden">
            <LoginButton />
            <span className="fine">登入就能擴大搜尋：不限日期、換別的說法再找一次。</span>
          </div>
        )}
        {others.length > 0 && (
          <>
            <div className="eyebrow">
              搜尋也找到這 {found} 段，回答沒有用到{found > others.length && `（這裡列出 ${others.length} 段）`}
            </div>
            <div className="more-srcs">
              {shown.map((s) => {
                const f = termFocus(s);
                return (
                  <Link key={s.n} className="src" href={sourceHref(s, f)}>
                    <span className="h">
                      EP{s.ep}
                      <span className="mono muted" style={{ fontWeight: 400 }}>
                        {formatTimestamp(s.t)}
                      </span>
                    </span>
                    <Preview s={s} f={f} />
                  </Link>
                );
              })}
            </div>
            {shown.length < others.length && (
              <button type="button" className="btn more-all" onClick={() => setAll(true)}>
                顯示全部 {others.length} 段
              </button>
            )}
          </>
        )}
        <div className="eyebrow">換個問法再試</div>
        <ul className="tips">
          <li>寫你記得的原話、人名或英文：節目裡說過的詞最容易找到。</li>
          <li>不確定是什麼時候，就不要寫時間：記錯的時間會讓搜尋漏掉那一集。</li>
          <li>一次問一件事。</li>
        </ul>
      </div>
    </details>
  );
}

function Preview({ s, f }: { s: Source; f: SourceFocus | undefined }) {
  const p = previewParts(s.text, f);
  return (
    <span className="x">
      {s.label && `${s.label}：`}
      {p.before}
      {p.words && <mark>{p.words}</mark>}
      {p.after}
    </span>
  );
}

function AnswerBlocks({ blocks, sources, focus }: { blocks: LabeledBlock[]; sources: Record<number, Source>; focus: Map<number, SourceFocus> }) {
  const groups = groupBlocks(blocks);
  // Each line that cites something opens with its sources' episodes (labelBlocks)
  const parts = (b: LabeledBlock) => [
    b.eps.length > 0 && (
      <span key="ep" className="eplabel">
        {episodeLabel(b.eps)}
      </span>
    ),
    ...b.parts.map((p, i) => {
      if (p.kind === 'text') return <Fragment key={i}>{p.text}</Fragment>;
      if (p.kind === 'bold') return <b key={i}>{p.text}</b>;
      const s = sources[p.n]!;
      return (
        <Link key={i} className="cite" href={sourceHref(s, focus.get(p.n))} aria-label={`出處 ${p.n}：EP${s.ep} ${formatTimestamp(s.t)}`}>
          {p.n}
        </Link>
      );
    }),
  ];
  return groups.map((g, i) =>
    g.kind === 'ul' ? (
      <ul key={i}>
        {g.items.map((b, j) => (
          <li key={j}>{parts(b)}</li>
        ))}
      </ul>
    ) : (
      <p key={i}>{parts(g.items[0]!)}</p>
    ),
  );
}

const noop = () => {};

// The example questions, each answered ahead of time (src/lib/ask/showcase.ts) and shown in the
// same Message an asked question gets: cited passages, labelled lines, links to the moment and
// 不是你要找的？, read only. A pick costs nothing: it never asks. Given `items` (signed out, where
// they show what a question gets) the first is open; without (signed in, where most never pick
// one) the file is fetched as its own chunk on the first pick (once, shared by quick picks;
// a failed fetch is tried again on the next pick). Answers are found by their question, so
// one the file lacks shows a note rather than loading forever (tests/showcase.test.ts checks
// the file answers every question). A pick scrolls its answer into view: below the card, on a
// phone it is under the fold. `children` go in the card under the questions (how to ask, privacy).
export function AskShowcase({
  questions,
  items: given,
  title = '可以這樣問',
  hint = '點題目看預先產生的範例回答，不會用掉今天的題數。',
  children,
}: {
  questions: string[];
  items?: ShowcaseItem[];
  title?: string;
  hint?: string;
  children?: ReactNode;
}) {
  const [items, setItems] = useState<ShowcaseItem[] | null>(given ?? null);
  const [at, setAt] = useState<number | null>(given?.length ? 0 : null);
  const [failed, setFailed] = useState(false);
  const loading = useRef<Promise<void> | null>(null);
  const answerRef = useRef<HTMLElement>(null);
  const picked = useRef(false);
  function pick(i: number) {
    setAt(i);
    picked.current = true;
    if (items || loading.current) return;
    setFailed(false);
    loading.current = import('@/lib/ask/showcase.json').then(
      (m) => setItems(m.default as ShowcaseItem[]),
      () => {
        loading.current = null;
        setFailed(true);
      },
    );
  }
  // After the pick renders (the section may only now exist)
  useEffect(() => {
    if (!picked.current) return;
    picked.current = false;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    answerRef.current?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
  }, [at]);
  const q = at === null ? undefined : questions[at];
  const item = q === undefined ? undefined : items?.find((x) => x.q === q);
  return (
    <>
      <div className="card" style={{ padding: 18, display: 'grid', gap: 10 }}>
        {questions.length > 0 && (
          <>
            <div className="eyebrow">{title}</div>
            <div className="examples showcase-picks" role="group" aria-label="範例問題">
              {questions.map((x, i) => (
                <button key={x} type="button" aria-pressed={i === at} onClick={() => pick(i)}>
                  {x}
                </button>
              ))}
            </div>
            <p className="fine" style={{ margin: 0 }}>
              {hint}
            </p>
          </>
        )}
        {children}
      </div>
      {q !== undefined && (
        <section className="showcase" aria-label="範例回答" ref={answerRef}>
          {item ? (
            <>
              <Message
                key={at}
                m={{ id: `showcase-${at}`, q: item.q, status: null, sources: Object.fromEntries(item.sources.map((s) => [s.n, s])), text: item.text, done: true, error: null }}
                busy={false}
                onBroaden={noop}
                onPatch={noop}
                example={{ othersFound: item.othersFound }}
              />
              <p className="fine" style={{ margin: 0 }}>
                範例回答在 {formatDate(`${item.askedAt}T12:00:00+08:00`)} 產生，當時收錄 {item.count} 集（EP{item.oldest}–EP{item.newest}）；現在問，回答可能不同。
              </p>
            </>
          ) : (
            <p className="fine">{failed ? '範例回答載入失敗，請再點一次題目。' : items ? '這題的範例回答暫時沒有。' : '載入中…'}</p>
          )}
        </section>
      )}
    </>
  );
}
