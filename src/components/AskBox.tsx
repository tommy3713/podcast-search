'use client';

import Form from 'next/form';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type KeyboardEvent, type ReactNode, useState } from 'react';
import type { Entry } from '@/lib/ask/entry';
import { aboutEpisode, askHref, leaveQuestion, QUESTION_MAX_CHARS } from '@/lib/ask/handoff';

// IME composition (注音、倉頡) uses Enter to pick characters; Safari sends that Enter after the
// composition ended, as keyCode 229
function ignoreImeEnter(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault();
}

// The question leaves for OpenAI as soon as /ask opens, so it says so here, not only there
function AskNote({ children }: { children: ReactNode }) {
  return (
    <p className="fine ask-note">
      {children}問題會傳給 OpenAI 產生回答。<Link href="/about#privacy" prefetch={false}>隱私說明</Link>
    </p>
  );
}

// limit: the visitor's questions a day, signed in or not
type Quota = { limit: number; signedIn: boolean };
const quotaText = ({ limit, signedIn }: Quota) => `${signedIn ? '' : '不用登入，'}每天可問 ${limit} 題。`;

// The home page's box: one field, searched or asked. Enter searches (the first button), which is
// free; both work as plain GET forms without JavaScript.
export function HomeSearch({ quota }: { quota: Quota }) {
  return (
    <Form
      action="/search"
      className="card search-form"
      role="search"
      onSubmit={(e) => {
        const by = (e.nativeEvent as SubmitEvent).submitter;
        const q = new FormData(e.currentTarget).get('q');
        if (by?.getAttribute('formaction') === '/ask' && typeof q === 'string' && q.trim()) leaveQuestion(q, { entry: 'home', send: true });
      }}
    >
      <div className="field two">
        <input
          name="q"
          type="search"
          maxLength={QUESTION_MAX_CHARS}
          placeholder="搜尋關鍵字，或問「哪一集講過…」"
          aria-label="搜尋所有集數，或問 AI"
          autoComplete="off"
          enterKeyHint="search"
          onKeyDown={ignoreImeEnter}
        />
        <button className="btn" type="submit">
          搜尋
        </button>
        <button className="btn primary" type="submit" formAction="/ask">
          問 AI
        </button>
      </div>
      <AskNote>只記得大概內容就問 AI。{quotaText(quota)}</AskNote>
    </Form>
  );
}

// 問這一集, above an episode's player: a question about it, or one of the suggested ones, asked
// on /ask. Buttons rather than links, so crawlers aren't led to a /ask?q= per suggestion.
export function EpisodeAsk({ episode, questions, quota }: { episode: number; questions: string[]; quota: Quota }) {
  const router = useRouter();
  const [text, setText] = useState('');
  const send = (question: string, entry: Entry) => {
    leaveQuestion(question, { entry, send: true });
    router.push(askHref(question));
  };
  return (
    <section className="card ep-ask" aria-label="問 AI">
      <form
        className="field"
        action="/ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) send(aboutEpisode(episode, text), 'episode');
        }}
      >
        <input
          name="q"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={ignoreImeEnter}
          // Room for the "EP725：" in front
          maxLength={QUESTION_MAX_CHARS - 10}
          placeholder={`問 EP${episode} 的內容`}
          aria-label={`問 EP${episode} 的內容`}
          autoComplete="off"
          enterKeyHint="send"
        />
        <button className="btn primary" type="submit" disabled={!text.trim()}>
          問 AI
        </button>
      </form>
      {questions.length > 0 && (
        <div className="chips" role="group" aria-label="可以這樣問">
          {questions.map((q) => (
            <button key={q} type="button" className="chip" onClick={() => send(q, 'episode_suggested')}>
              {q}
            </button>
          ))}
        </div>
      )}
      <AskNote>{quotaText(quota)}</AskNote>
    </section>
  );
}

// 我也要問, on a shared answer's page: any question, sent on arrival like the boxes above
export function SharedAsk({ quota }: { quota: Quota }) {
  const router = useRouter();
  const [text, setText] = useState('');
  return (
    <section className="card ep-ask" aria-label="我也要問">
      <form
        className="field"
        action="/ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          leaveQuestion(text, { entry: 'shared', send: true });
          router.push(askHref(text));
        }}
      >
        <input
          name="q"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={ignoreImeEnter}
          maxLength={QUESTION_MAX_CHARS}
          placeholder="我也要問，例如「哪一集講過…」"
          aria-label="我也要問"
          autoComplete="off"
          enterKeyHint="send"
        />
        <button className="btn primary" type="submit" disabled={!text.trim()}>
          問 AI
        </button>
      </form>
      <AskNote>{quotaText(quota)}</AskNote>
    </section>
  );
}

// 問 AI with what a search didn't find, sent on arrival like the boxes above
export function AskInstead({ question, quota }: { question: string; quota: Quota }) {
  return (
    <>
      <div>
        <Link className="btn primary" href={askHref(question)} prefetch={false} rel="nofollow" onClick={() => leaveQuestion(question, { entry: 'search', send: true })}>
          用 AI 問這一題
        </Link>
      </div>
      <AskNote>{quotaText(quota)}</AskNote>
    </>
  );
}

// 問 AI on a stock's or a topic's page: fills the question in on /ask, to be sent there.
// nofollow: /ask is noindex, and a crawler would ask for one per page.
export function AskLink({ question, entry }: { question: string; entry: Entry }) {
  return (
    <Link className="btn" href={askHref(question)} prefetch={false} rel="nofollow" onClick={() => leaveQuestion(question, { entry, send: false })}>
      問 AI：{question}
    </Link>
  );
}
