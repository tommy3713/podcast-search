// What the model is told: the system prompt and the tools, saved with each result so a
// score can be put next to the prompt it was made with (npm run eval:view).
import { createHash } from 'node:crypto';
import { BROAD_TOOLS, type Coverage, systemPrompt, TOOLS } from '../../src/lib/ask/agent.ts';

export type PromptTool = { name: string; description: string; parameters: unknown };
export type PromptText = { system: string; tools: PromptTool[] };
// `broad`: 擴大搜尋's, or null in versions from before it existed
export type PromptRecord = { hash: string; normal: PromptText; broad: PromptText | null };

// The prompt names the archive and today's date. Each becomes 〈its name〉, so a new day or a
// new episode doesn't look like a new prompt, whatever fields that version's prompt reads.
const placeholders = new Proxy({}, { get: (_, key) => `〈${String(key)}〉` }) as Coverage;

type Tool = { type: string; name?: string; description?: string | null; parameters?: unknown };
type AgentParts = {
  systemPrompt: (c: Coverage, broaden?: { citedEps: number[] }) => string;
  tools: Tool[];
  broadTools?: Tool[];
};

export function promptRecord({ systemPrompt: prompt, tools, broadTools }: AgentParts): PromptRecord {
  const text = (system: string, list: Tool[]): PromptText => ({
    system,
    tools: list.map((t) => ({ name: t.name ?? t.type, description: t.description ?? '', parameters: t.parameters ?? null })),
  });
  const normal = text(prompt(placeholders), tools);
  // The cited episodes differ per question; [] gives the wording for an answer citing none
  const broad = broadTools ? text(prompt(placeholders, { citedEps: [] }), broadTools) : null;
  // Results score normal answers (but for --broad), so a change to 擴大搜尋 alone isn't a new version
  const hash = createHash('sha256').update(JSON.stringify(normal)).digest('hex').slice(0, 8);
  return { hash, normal, broad };
}

export const currentPrompt = (): PromptRecord => promptRecord({ systemPrompt, tools: TOOLS, broadTools: BROAD_TOOLS });
