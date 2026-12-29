// A local page over the eval's saved results (evals/results/): scores, trend, each
// question's runs and the prompts they ran with.
//
//   npm run eval:view                       http://127.0.0.1:3006
//   npm run eval:view -- --port 3010 --results ../other/evals/results
//
// Read-only and free: no model, no database, nothing leaves this machine. Reload the page
// after a new eval. In a git worktree without results it reads the main checkout's.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { EvalView, FAILURE_KINDS } from './eval/view-data.ts';

const ROOT = path.resolve(import.meta.dirname, '..');
const PAGE = path.join(import.meta.dirname, 'eval/view');
const { values: opt } = parseArgs({ options: { port: { type: 'string', default: '3006' }, results: { type: 'string' } } });
const port = Number(opt.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port takes a port number');
const results = opt.results ? path.resolve(opt.results) : defaultResults();
const view = new EvalView(results, ROOT);

const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
};

const server = http.createServer(async (req, res) => {
  const send = (status: number, type: string, body: string | Buffer) => res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' }).end(body);
  const json = (data: unknown) => (data === null ? send(404, 'application/json', '{"error":"找不到"}') : send(200, 'application/json', JSON.stringify(data)));
  try {
    // Another site's name pointed at this address must not read the results
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) return send(403, 'text/plain', 'forbidden');
    const url = new URL(req.url ?? '/', 'http://localhost');
    const q = (k: string) => url.searchParams.get(k) ?? '';
    const file = FILES[url.pathname];
    if (file) return send(200, file[1], fs.readFileSync(path.join(PAGE, file[0])));
    if (url.pathname === '/api/runs') return json({ runs: view.list(), kinds: FAILURE_KINDS });
    if (url.pathname === '/api/run') return json(view.run(q('name'), q('against') || undefined));
    if (url.pathname === '/api/question') return json(view.question(q('name'), q('id')));
    if (url.pathname === '/api/prompts') return json(await view.promptVersions());
    send(404, 'text/plain', 'not found');
  } catch (e) {
    console.error(e);
    send(500, 'application/json', JSON.stringify({ error: e instanceof Error ? e.message : String(e) }));
  }
});
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `${port} 已經有程式在用，換一個：npm run eval:view -- --port ${port + 1}` : e.message);
  process.exitCode = 1;
});
server.listen(port, '127.0.0.1', () => console.log(`eval 結果：http://127.0.0.1:${port}（讀 ${results}，${view.list().length} 次；Ctrl+C 結束）`));

function defaultResults(): string {
  const own = path.join(ROOT, 'evals/results');
  if (fs.existsSync(own)) return own;
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: ROOT, encoding: 'utf8' }).trim();
    const main = path.join(path.dirname(common), 'evals/results');
    if (fs.existsSync(main)) return main;
  } catch {
    // not a git checkout
  }
  return own;
}
