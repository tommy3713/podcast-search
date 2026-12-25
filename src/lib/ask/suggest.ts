import type { Summary } from '../summary.ts';

export const SUGGESTIONS = 3;

// Chapters whose title doesn't say what they are about
const VAGUE_TITLE = /Q\s*&\s*A|QA|問答|開場|開頭|閒聊|結尾|收尾|聽眾來信/i;

// The questions under an episode's 問這一集, from its summary: what its longest chapter says,
// then what he said in other episodes about a thing and a company this one brings up (`across`,
// already worded, best first), which is what a listener can't get from this page. Fewer across
// than that, and the next longest chapters fill in.
export function episodeQuestions(no: number, summary: Pick<Summary, 'chapters'>, across: string[]): string[] {
  const chapters = summary.chapters
    .filter((c) => !c.ad && c.title && !VAGUE_TITLE.test(c.title))
    .sort((a, b) => b.bullets.length - a.bullets.length)
    .map((c) => `EP${no} 的「${c.title}」在講什麼？`);
  const picked = [...chapters.slice(0, 1), ...new Set(across)].slice(0, SUGGESTIONS);
  return [...picked, ...chapters.slice(1)].slice(0, SUGGESTIONS);
}
