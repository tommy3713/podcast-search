// Prints the PromptRecord of the agent.ts in a checked-out copy of an older commit:
//   tsx scripts/eval/prompt-at.ts <dir>/agent-copy.ts
// Run as its own process by view-data.ts, so old versions of the code don't pile up in the server.
import { pathToFileURL } from 'node:url';
import { promptRecord } from './prompt.ts';

const old = await import(pathToFileURL(process.argv[2]!).href);
process.stdout.write(JSON.stringify(promptRecord({ systemPrompt: old.systemPrompt, tools: old.VIEW_TOOLS, broadTools: old.VIEW_BROAD_TOOLS })));
