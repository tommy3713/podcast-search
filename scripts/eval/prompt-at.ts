// Prints the PromptRecord of the code as it is now, or of an agent.ts copied from an older
// commit (view-data.ts prepares the copy and runs this as its own process):
//   tsx scripts/eval/prompt-at.ts [<copy>/src/lib/ask/agent.ts]
import { pathToFileURL } from 'node:url';
import { currentPrompt, promptRecord } from './prompt.ts';

const copy = process.argv[2];
const old = copy && (await import(pathToFileURL(copy).href));
process.stdout.write(JSON.stringify(old ? promptRecord({ systemPrompt: old.systemPrompt, tools: old.VIEW_TOOLS, broadTools: old.VIEW_BROAD_TOOLS }) : currentPrompt()));
