// A question typed outside /ask (the home page's box, an episode's 問這一集) is asked as soon as
// /ask opens: its writer already pressed 問 AI. The URL can't say so, since a link from anywhere
// could then use up someone's questions for the day; so the page that took the question leaves it
// in this tab's sessionStorage, which only this site can write, and /ask sends ?q= only when it
// matches. No server modules: client components import this.

import { type Entry, isEntry } from './entry.ts';

// The API's limit (agent.ts MAX_QUESTION_CHARS, which can't be imported here; a test compares them)
export const QUESTION_MAX_CHARS = 300;

const KEY = 'gooaye.ask.send';
// Long enough to sign in on the way; an older one is only filled in, like any ?q=
const MAX_AGE_MS = 10 * 60_000;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function askHref(question: string): string {
  return `/ask?q=${encodeURIComponent(question)}`;
}

// What the page that took the question leaves: where it was asked (entry.ts), and whether its
// writer pressed 問 AI on it (send) or only followed a link that fills it in
export type Handoff = { entry: Entry; send: boolean };

export function leaveQuestion(question: string, how: Handoff, store?: Store, now = Date.now()): void {
  try {
    (store ?? sessionStorage).setItem(KEY, JSON.stringify({ q: question.trim(), at: now, ...how }));
  } catch {
    // Storage blocked: /ask fills the question in and waits for 送出
  }
}

// What was left with `question` just now, or null. Taken once, whatever the answer.
// A tab from before `send` was left only asked to send.
export function takeQuestion(question: string, store?: Store, now = Date.now()): Handoff | null {
  try {
    const s = store ?? sessionStorage;
    const raw = s.getItem(KEY);
    if (!raw) return null;
    s.removeItem(KEY);
    const left = JSON.parse(raw) as { q?: unknown; at?: unknown; entry?: unknown; send?: unknown };
    if (question === '' || left.q !== question || typeof left.at !== 'number' || now - left.at >= MAX_AGE_MS) return null;
    return { entry: isEntry(left.entry) ? left.entry : 'ask', send: left.send !== false };
  } catch {
    return null;
  }
}

// What 問這一集 sends: the question names its episode, which is how the model knows to search
// that one, unless the listener named one themselves (EP700, 第700集, 700集; not the "ep 2" of Step 2)
const NAMES_EPISODE = /(?<![A-Za-z])EP\s*\d|第\s*\d{1,4}\s*集|\d{3,4}\s*集/i;

export function aboutEpisode(no: number, text: string): string {
  const q = text.trim();
  return NAMES_EPISODE.test(q) ? q : `EP${no}：${q}`;
}
