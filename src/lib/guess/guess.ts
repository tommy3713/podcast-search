// 這是哪一年說的？ (/guess): three lines from the show a day, the same for everyone, to place in
// the year they were said. No imports: the page's client code reads this. The lines are
// questions.json, each read in its context and picked by the owner; this file holds the rules.
export const GUESS_PATH = '/guess';
export const PER_DAY = 3;
const FIRST_DAY = '2026-12-30';

const DAY_MS = 86_400_000;

// The day's number, from 1. `today` is Taipei's (YYYY-MM-DD); before the first day, day 1.
export const guessDay = (today: string) => Math.max(1, Math.round((Date.parse(today) - Date.parse(FIRST_DAY)) / DAY_MS) + 1);

// The day's three, in the file's order, starting over when they run out. New ones go at the end
// of the file: the days before the end of a round keep theirs.
export function pickDay<T>(all: T[], day: number): T[] {
  const days = Math.floor(all.length / PER_DAY);
  if (!days) return [];
  const from = ((day - 1) % days) * PER_DAY;
  return all.slice(from, from + PER_DAY);
}

export type Mark = 'hit' | 'near' | 'miss';
export const markOf = (guess: number, year: number): Mark => (guess === year ? 'hit' : Math.abs(guess - year) === 1 ? 'near' : 'miss');
const SQUARE: Record<Mark, string> = { hit: '🟩', near: '🟨', miss: '⬜' };

export const squares = (marks: Mark[]) => marks.map((m) => SQUARE[m]).join('');

// What a player posts: the score without the answers
export const shareText = (day: number, marks: Mark[], url: string) =>
  `股癌猜年份 #${day}　${marks.filter((m) => m === 'hit').length}/${marks.length}\n${squares(marks)}\n${url}`;

// What the browser keeps, in localStorage; nothing of it is sent. `set`: the lines guessed at
// (setOf), since adding lines to the file moves the days of a later round
export type Saved = { day: number; set: string; guesses: number[]; streak: number; lastDone: number; shared: boolean };
export const STORE_KEY = 'gooaye-guess';
export const setOf = (questions: { no: number; t: number }[]) => questions.map((q) => `${q.no}:${q.t}`).join(' ');

// What was kept, as it stands on `day`: a new day starts with no guesses, and a day missed ends
// the streak. Other lines than the ones guessed at: they start over, the streak stands.
export function openDay(raw: string | null, day: number, set: string): Saved {
  const fresh: Saved = { day, set, guesses: [], streak: 0, lastDone: 0, shared: false };
  let s: Partial<Saved>;
  try {
    s = JSON.parse(raw ?? '') as Partial<Saved>;
  } catch {
    return fresh;
  }
  const int = (x: unknown): x is number => Number.isInteger(x);
  if (!s || !int(s.day) || !int(s.streak) || !int(s.lastDone) || !Array.isArray(s.guesses) || !s.guesses.every(int)) return fresh;
  const streak = s.lastDone >= day - 1 ? s.streak : 0;
  if (s.day !== day || s.set !== set) return { ...fresh, streak, lastDone: s.lastDone };
  return { day, set, guesses: s.guesses, streak, lastDone: s.lastDone, shared: s.shared === true };
}

// Whether the browser already holds a later day than `day`: a tab left open since yesterday must
// not write over what another tab played today
export function isStale(raw: string | null, day: number): boolean {
  try {
    return (JSON.parse(raw ?? '') as Partial<Saved> | null)?.day! > day;
  } catch {
    return false;
  }
}

export function addGuess(s: Saved, year: number, questions: number): Saved {
  if (s.guesses.length >= questions) return s;
  const guesses = [...s.guesses, year];
  if (guesses.length < questions || s.lastDone === s.day) return { ...s, guesses };
  return { ...s, guesses, streak: s.lastDone === s.day - 1 ? s.streak + 1 : 1, lastDone: s.day };
}

// Counted per day, without who (stats.ts). `again`: finished it the day before too.
export const GUESS_EVENTS = ['start', 'finish', 'again', 'share'] as const;
export type GuessEvent = (typeof GUESS_EVENTS)[number];
