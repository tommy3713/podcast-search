// What `npm run eval:view` shows, read from the saved results and from git. The numbers come
// from score.ts, so they are the ones the eval printed.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { labelBlocks, parseAnswer } from '../../src/lib/ask/render.ts';
import { type GoldenQuestion, needed, parseGolden, questionHash } from './golden.ts';
import { pool } from './run.ts';
import type { PromptRecord } from './prompt.ts';
import { compare, type EvalMeta, type EvalResult, failureReasons, type QuestionResult, type RunResult, type SourceRef, type Status, summarize, type Summary } from './score.ts';

const run = promisify(execFile);

// Why a run failed, coarser than failureReasons: where in the pipeline it went wrong
export const FAILURE_KINDS = {
  error: '執行出錯',
  search: '沒搜到預期集數',
  cite: '搜到但沒引用',
  points: '內容沒答好',
  refuse: '不該標出處卻標了',
  misCited: '出處對不上',
  mustNot: '出現不該有的字',
} as const;
export type FailureKind = keyof typeof FAILURE_KINDS;

export function failureKinds(r: RunResult): FailureKind[] {
  if (r.pass) return [];
  if (r.error) return ['error'];
  const c = r.checks;
  const kinds: FailureKind[] = [];
  if (c.cited === false) kinds.push(c.retrieved === false ? 'search' : 'cite');
  if (c.refuse === false) kinds.push('refuse');
  if ((c.misCited ?? []).length) kinds.push('misCited');
  if (c.mustNot.length) kinds.push('mustNot');
  // Missing the episode makes the points fail too, so they only count on their own
  if (c.cited !== false && c.points.some((p) => !p.ok)) kinds.push('points');
  return kinds;
}

// One search's result as the model got it (agent.ts, runTool), taken apart for the page: the
// passages, whose text can't hold a tag (escapeSourceText), and what is around them, the notes
export function readReceived(output: string) {
  const passages: { n: number; ep: number; label: string | null; text: string }[] = [];
  const notes = output
    .replace(/<(transcript|mention) n="(\d+)" ep="(\d+)"([^>]*)>([^<]*)<\/\1>/g, (_, _tag, n: string, ep: string, attrs: string, text: string) => {
      const [, category, name] = /category="([^"]*)" name="([^"]*)"/.exec(attrs) ?? [];
      passages.push({ n: Number(n), ep: Number(ep), label: name === undefined ? null : `${category}・${name}`, text: text.replace(/^\[\d+\] EP\d+ [\d-]+｜/, '') });
      return '';
    })
    .trim();
  return { passages, notes };
}

export type RunListItem = {
  name: string;
  // full: every question, in the trend. The others are listed apart.
  kind: 'full' | 'partial' | 'broad';
  baseline: boolean;
  dirty: boolean; // run with uncommitted changes
  meta: Omit<EvalMeta, 'prompt'>;
  total: Record<Status, number>;
  summary: Summary;
};

// In a process of its own, so neither old versions nor an edited one load into the server
async function readPrompt(agent?: string): Promise<PromptRecord> {
  const { stdout } = await run(process.execPath, ['--import', 'tsx', path.join(import.meta.dirname, 'prompt-at.ts'), ...(agent ? [agent] : [])], { cwd: path.resolve(import.meta.dirname, '../..'), maxBuffer: 16 * 1024 * 1024 });
  return JSON.parse(stdout) as PromptRecord;
}

const fileNameOf = (m: EvalMeta) => `${m.startedAt.replace(':', '')}-${m.sha}${m.broad ? '-broad' : ''}${m.partial ? '-partial' : ''}.json`;
const isResult = (d: unknown): d is EvalResult => {
  const r = d as EvalResult | null;
  return typeof r?.meta?.runs === 'number' && Array.isArray(r.questions) && r.questions.length > 0;
};
const totals = (questions: QuestionResult[]) => {
  const total = { pass: 0, unstable: 0, fail: 0 };
  for (const q of questions) total[q.status]++;
  return total;
};

// compare(), plus both sides counted over the questions they share unchanged: a question
// added since is not a change in the score
function compareShared(before: EvalResult, after: EvalResult) {
  const diff = compare(before, after);
  const skip = new Set([...diff.added, ...diff.rewritten]);
  const ids = new Set(after.questions.filter((q) => !skip.has(q.id)).map((q) => q.id));
  const side = (r: EvalResult) => {
    const questions = r.questions.filter((q) => ids.has(q.id));
    return { total: totals(questions), summary: summarize({ ...r, questions }) };
  };
  return { diff, shared: { count: ids.size, before: side(before), after: side(after) } };
}

const isClean = (sha: string) => /^[0-9a-f]{7,40}$/.test(sha);

export class EvalView {
  private cache = new Map<string, { stamp: string; item: RunListItem | null; prompt?: PromptRecord }>();
  private goldens = new Map<string, Map<string, GoldenQuestion>>();
  private now?: { stamp: number; record: PromptRecord };
  private prompts = new Map<string, Promise<PromptRecord | null>>();

  constructor(
    private results: string, // evals/results
    private root: string, // the repository, for git and the current golden set
  ) {}

  private read(name: string): EvalResult | null {
    try {
      const data: unknown = JSON.parse(fs.readFileSync(path.join(this.results, name), 'utf8'));
      return isResult(data) ? data : null;
    } catch {
      return null; // being written, or not a result
    }
  }

  // Newest first. Files are parsed again only when they change: there are tens of MB of them.
  list(): RunListItem[] {
    const names = fs.existsSync(this.results) ? fs.readdirSync(this.results).filter((f) => f.endsWith('.json') && !f.includes('-retrieval')) : [];
    for (const old of this.cache.keys()) if (!names.includes(old)) this.cache.delete(old);
    for (const name of names) {
      const st = fs.statSync(path.join(this.results, name));
      const stamp = `${st.mtimeMs}.${st.size}`;
      if (this.cache.get(name)?.stamp === stamp) continue;
      const r = this.read(name);
      if (!r) {
        this.cache.set(name, { stamp, item: null });
        continue;
      }
      const { prompt, ...meta } = r.meta;
      const item: RunListItem = { name, kind: meta.broad ? 'broad' : meta.partial ? 'partial' : 'full', baseline: false, dirty: !isClean(meta.sha), meta, total: totals(r.questions), summary: summarize(r) };
      this.cache.set(name, { stamp, item, prompt });
    }
    const all = [...this.cache.values()].flatMap((c) => (c.item ? [c.item] : []));
    // Old baselines and rescored results are kept as renamed copies; only a result under the
    // name the eval gave it is a run of its own. A baseline whose original is gone stands in.
    const own = all.filter((i) => i.name === fileNameOf(i.meta));
    const base = all.find((i) => i.name === 'baseline.json');
    const original = base && own.find((i) => i.name === fileNameOf(base.meta));
    const shown = base && !original ? [...own, base] : own;
    return shown
      .map((i) => ({ ...i, baseline: i === (original ?? base) }))
      .sort((a, b) => b.meta.startedAt.localeCompare(a.meta.startedAt) || b.name.localeCompare(a.name));
  }

  // The questions as they were at a commit. Read without parseGolden: its rules are today's.
  private goldenAt(sha: string): Map<string, GoldenQuestion> {
    let g = this.goldens.get(sha);
    if (!g) {
      g = new Map();
      if (isClean(sha)) {
        try {
          const text = execFileSync('git', ['show', `${sha}:evals/golden.jsonl`], { cwd: this.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024 });
          for (const line of text.split('\n')) if (line.trim()) g.set((JSON.parse(line) as GoldenQuestion).id, JSON.parse(line));
        } catch {
          // the commit is gone; the questions of today are the fallback
        }
      }
      this.goldens.set(sha, g);
    }
    return g;
  }

  // `exact`: whether it is surely the wording the result was scored on
  private goldenFor(meta: EvalMeta, q: QuestionResult, today: Map<string, GoldenQuestion>): { golden: GoldenQuestion | null; exact: boolean } {
    if (q.golden) return { golden: q.golden, exact: true };
    const then = this.goldenAt(meta.sha).get(q.id);
    if (then) return { golden: then, exact: true };
    const now = today.get(q.id);
    return now ? { golden: now, exact: questionHash(now) === q.hash } : { golden: null, exact: false };
  }

  private today() {
    return new Map(parseGolden(fs.readFileSync(path.join(this.root, 'evals/golden.jsonl'), 'utf8')).map((q) => [q.id, q]));
  }

  private open(name: string): EvalResult | null {
    // Only names from the list, so the page can't ask for another file
    return this.list().some((i) => i.name === name) ? this.read(name) : null;
  }

  // One result: every question with its runs' outcomes, and what changed since `against`
  run(name: string, against?: string) {
    const r = this.open(name);
    if (!r) return null;
    const today = this.today();
    const before = against && against !== name ? this.open(against) : null;
    return {
      item: this.list().find((i) => i.name === name)!,
      questions: r.questions.map((q) => ({
        id: q.id,
        type: q.type,
        status: q.status,
        question: this.goldenFor(r.meta, q, today).golden?.question ?? '',
        runs: q.runs.map((x) => ({ pass: x.pass, kinds: failureKinds(x) })),
      })),
      before: before ? { item: this.list().find((i) => i.name === against)!, ...compareShared(before, r), status: Object.fromEntries(before.questions.map((q) => [q.id, q.status])) } : null,
    };
  }

  question(name: string, id: string) {
    const r = this.open(name);
    const q = r?.questions.find((x) => x.id === id);
    if (!r || !q) return null;
    const { golden, exact } = this.goldenFor(r.meta, q, this.today());
    const ids = r.questions.map((x) => x.id);
    const at = ids.indexOf(id);
    return {
      id,
      type: q.type,
      status: q.status,
      golden,
      exact,
      needed: golden ? needed(golden) : null,
      previous: ids[at - 1] ?? null,
      next: ids[at + 1] ?? null,
      runs: q.runs.map((x) => {
        // The first results saved no sources; their answers still show every [n]
        const sources = (x.sources as SourceRef[] | undefined) ?? [];
        const epOf = new Map(sources.map((s) => [s.n, s.ep]));
        const cited = new Set((x.citedSources ?? []).map((s) => s.n));
        const blocks = parseAnswer(x.answer, x.sources ? new Set(epOf.keys()) : 'all');
        return {
          pass: x.pass,
          kinds: failureKinds(x),
          reasons: golden ? failureReasons(golden, x) : [],
          error: x.error ?? null,
          supportError: x.supportError ?? null,
          // As the page shows it: labels from the citations, except before they existed
          blocks: x.shown === undefined ? blocks.map((b) => ({ ...b, eps: [] as number[] })) : labelBlocks(blocks, epOf),
          retrievedEps: x.retrievedEps,
          citedEps: x.citedEps,
          points: x.checks.points,
          support: x.checks.support ?? null,
          citedSources: x.citedSources ?? null,
          otherSources: sources.filter((s) => !cited.has(s.n)),
          searches: x.toolCalls.map((c, k) => {
            const output = x.received?.[k];
            if (output === undefined) return { ...c, received: null };
            const { passages, notes } = readReceived(output);
            return { ...c, received: { notes, passages: passages.map((p) => ({ ...p, t: sources.find((s) => s.n === p.n)?.t })) } };
          }),
          ms: x.ms,
          costUsd: x.costUsd + x.judgeCostUsd + (x.supportCostUsd ?? 0),
        };
      }),
    };
  }

  // Every prompt a listed result ran with, newest first, today's on top; `unknown` holds the
  // results whose prompt can't be told (uncommitted changes, or a commit that is gone)
  async promptVersions() {
    const list = this.list();
    const versions = new Map<string, { record: PromptRecord; current: boolean; runs: string[] }>();
    const now = await this.promptNow();
    versions.set(now.hash, { record: now, current: true, runs: [] });
    const records = await pool(list, 4, (i) => this.promptOf(i));
    const unknown: string[] = [];
    list.forEach((i, k) => {
      const record = records[k];
      if (!record) return void unknown.push(i.name);
      const v = versions.get(record.hash);
      if (v) v.runs.push(i.name);
      else versions.set(record.hash, { record, current: false, runs: [i.name] });
    });
    return { versions: [...versions.values()], unknown };
  }

  private promptOf(i: RunListItem): Promise<PromptRecord | null> {
    const saved = this.cache.get(i.name)?.prompt;
    if (saved) return Promise.resolve(saved);
    const sha = i.meta.sha;
    if (!isClean(sha)) return Promise.resolve(null);
    let p = this.prompts.get(sha);
    if (!p) {
      p = this.promptAt(sha);
      this.prompts.set(sha, p);
      // Tried again on the next load: the commit may have been fetched by then
      void p.then((record) => record ?? this.prompts.delete(sha));
    }
    return p;
  }

  // The prompt in the code as it is now, not as it was when the server started: worked out
  // in a new process whenever a file under src/lib changed
  private async promptNow(): Promise<PromptRecord> {
    const lib = path.join(this.root, 'src/lib');
    const stamp = Math.max(...(fs.readdirSync(lib, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => fs.statSync(path.join(lib, f)).mtimeMs));
    if (this.now?.stamp !== stamp) this.now = { stamp, record: await readPrompt() };
    return this.now.record;
  }

  // Runs that commit's own systemPrompt, from a copy of its src/ next to this code (where its
  // imports find node_modules), and keeps the text so it is done once
  private async promptAt(sha: string): Promise<PromptRecord | null> {
    const dir = path.join(this.results, 'prompts');
    const file = path.join(dir, `${sha}.json`);
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as PromptRecord;
    } catch {
      // not worked out yet
    }
    let tmp: string | undefined;
    try {
      tmp = fs.mkdtempSync(path.join(import.meta.dirname, '.prompt-'));
      const tar = path.join(tmp, 'src.tar');
      await run('git', ['archive', '-o', tar, sha, 'src/lib', 'package.json'], { cwd: this.root });
      await run('tar', ['-xf', tar, '-C', tmp]);
      const agent = path.join(tmp, 'src/lib/ask/agent.ts');
      const code = fs.readFileSync(agent, 'utf8');
      // The tools weren't exported before eval:view
      fs.appendFileSync(agent, `\nexport { TOOLS as VIEW_TOOLS };\n${/^(export )?const BROAD_TOOLS\b/m.test(code) ? 'export { BROAD_TOOLS as VIEW_BROAD_TOOLS };\n' : ''}`);
      const record = await readPrompt(agent);
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file, JSON.stringify(record));
      } catch {
        // a folder that can't be written to: worked out again next time
      }
      return record;
    } catch (e) {
      console.warn(`⚠️ 讀不出 ${sha} 的提示詞：${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`);
      return null;
    } finally {
      if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
}
