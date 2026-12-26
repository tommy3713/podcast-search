import fs from 'node:fs';
import path from 'node:path';
import { taipeiDayStart } from '@/lib/ask/quota.ts';
import { type DB, defaultDbPath, openDb } from '@/lib/db.ts';
import type { Segment } from '@/lib/segments.ts';
import { isProduction } from '@/lib/env.ts';
import { drain, type EpisodeAction, enqueue, onQueueChange, poll, queueState, runEpisodeAction, seed } from './actions.ts';
import { backfillStep, describePlan, getBackfill, MAX_BACKFILL, planBackfill, runBackfill, startBackfill } from './backfill.ts';
import { backupToR2, episodeCountDrop, removeBackupFiles, verifyBackup } from './backup.ts';
import { runBot } from './bot.ts';
import { applyPendingEdits, watchEdits } from './edits.ts';
import { purgeFeedbackContacts } from './feedback.ts';
import { purgeShares } from './shares.ts';
import { purgeReporters, watchReports } from './reports.ts';
import { notify } from './notify.ts';
import { diskWarning, ping, queueHealthy, startupMessage } from './monitor.ts';
import { episodesToRepair, episodesWithPendingEdits, getEpisode, getState, promptText, repairRows, setState } from './repo.ts';
import { editedSegments, getRepair, onRepairEnd, planRepair, repairEpisode, runRepair } from './repair.ts';
import { planWindows } from './transcribe.ts';
import { fetchFeed, parseFeed } from './rss.ts';
import { isLastPollSlot, isNightlySlot, isPollSlot, nextHalfHour, taipeiTime } from './schedule.ts';
import { indexPinyin } from './pinyin-index.ts';
import { indexSummaries } from './summary-index.ts';
import { indexSeekTables, startSeekIndex } from './seek-index.ts';
import { askStats } from '@/lib/ask/log.ts';
import { compactDb, digestDue, disliked, formatStats, purgeAskLog, rollupAskDaily, unanswered } from './stats.ts';

const USAGE = `usage: worker <command>
  run                 scheduler (poll RSS Wed/Sat 10:00–23:30 Taipei every 30 min, nightly
                      cleanup) plus the Telegram bot for /status, /retry and buttons
  poll                check RSS once and process anything new or retryable
  seed [n]            add the latest n episodes (default 10) and process them
  backfill <n>        add the n newest missing episodes older than the newest one (at most 200)
                      and process them, newest first (local only: in production use Telegram
                      /backfill n, which shares the running worker's queue)
  ingest <ep> [--resummarize | --retranscribe] [--segments-file f]
                      (re)process one episode and reset its retry count. A new or failed
                      episode resumes from the step that failed; a live one is
                      re-summarized. --retranscribe redoes everything.
                      --segments-file uses a JSON transcript ([{start,end,text}] or {segments})
                      instead of downloading and transcribing (dev only)
  nightly             delete ask_log rows older than ASK_LOG_DAYS (30), back up app.db to R2, check
                      the live episode count and free disk space
  status              list episodes and their state
  check-db <file>     integrity check and live episode count of a database (restore drills)
  index-summaries     bring live episodes' summary points up to date (run does this by itself
                      at startup; this is for local snapshots such as the eval's)
  index-pinyin        work out the pinyin of live episodes' chunks lacking it, for finding
                      misheard names by sound (run does this by itself at startup; this is
                      for local snapshots such as the eval's)
  index-seek [ep]     work out where Chromium's and Safari's seeks land in live episodes lacking
                      it or with an older table (one download of each episode's audio; run does
                      this by itself)
  repair-transcripts [ep] [--dry-run]
                      transcribe again the spans of live transcripts made before suspect segments
                      were handled, one episode or every one not repaired yet (local only: in
                      production use Telegram /repair, which shares the running worker's queue);
                      --dry-run lists the spans without calling Groq
  repairs [ep] [--dropped]
                      what the repair changed, before and after: in one episode, or (--dropped)
                      every segment it dropped
  apply-edits         apply the transcript and summary edits sent from /admin and re-index those episodes
                      (run does this by itself every 15 s; this is for local snapshots)
  migrate             apply pending database migrations and exit (run by the deploy script)`;

async function ingest(db: DB, episodeNo: number, args: string[]): Promise<void> {
  const row = getEpisode(db, episodeNo);
  const live = row?.status === 'done' && !row.failed_step;
  const action: EpisodeAction =
    args.includes('--retranscribe') || !row ? 'retranscribe' : args.includes('--resummarize') || live ? 'resummarize' : 'retry';
  const i = args.indexOf('--segments-file');
  let segments: Segment[] | undefined;
  if (i >= 0) {
    const file = args[i + 1]!;
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    segments = Array.isArray(json) ? json : json.segments;
    if (!segments?.length) throw new Error(`${file} has no segments`);
  }
  await runEpisodeAction(db, action, episodeNo, { segments });
}

async function nightly(db: DB): Promise<void> {
  const dbPath = defaultDbPath();
  const problems: string[] = [];
  const check = (what: string, fn: () => string | null) => {
    try {
      const p = fn();
      if (p) problems.push(p);
    } catch (err) {
      problems.push(`${what}失敗：${err instanceof Error ? err.message : String(err)}`);
    }
  };
  // Before the backup, and each guarded, so a full disk can't stop the report below
  check('磁碟檢查', () => diskWarning(path.dirname(dbPath)));
  check('集數檢查', () => episodeCountDrop(db, `${dbPath}.backup-state.json`));
  // Before the purge below, so the oldest day is still complete
  check('問答彙總', () => {
    rollupAskDaily(db, taipeiTime(new Date()).date);
    return null;
  });
  let purged = 0;
  check('清理問答紀錄', () => {
    purged = purgeAskLog(db);
    console.log(`nightly: deleted ${purged} ask_log rows`);
    return null;
  });
  check('清理回報者', () => {
    const n = purgeReporters(db);
    purged += n;
    console.log(`nightly: forgot the reporters of ${n} typo reports`);
    return null;
  });
  check('清理回饋聯絡方式', () => {
    const n = purgeFeedbackContacts(db);
    purged += n;
    console.log(`nightly: forgot the email and account of ${n} feedback`);
    return null;
  });
  check('清理分享', () => {
    const n = purgeShares(db);
    purged += n;
    console.log(`nightly: cleaned up ${n} shared answers`);
    return null;
  });
  // Separate from the purge, so a failed VACUUM isn't reported as a failed purge
  check('VACUUM', () => compactDb(db, purged));
  let key: string | null = null;
  try {
    key = await backupToR2(db);
    if (key === null && isProduction()) problems.push('每晚備份被跳過：R2 沒有設定');
  } catch (err) {
    console.error('backup failed', err);
    problems.push(`每晚備份失敗：${err instanceof Error ? err.message : String(err)}`);
  }
  // Healthchecks alerts on a fail ping, or when no ping arrives at all (nightly never ran)
  if (problems.length) {
    const msg = problems.join('\n').slice(0, 600);
    await notify(`❌ ${msg}`);
    await ping(process.env.HC_BACKUP_URL, 'fail', msg);
  } else if (key) {
    await ping(process.env.HC_BACKUP_URL);
  }
}

async function weeklyDigest(db: DB, now: Date): Promise<void> {
  const since = new Date(now.getTime() - 7 * 86_400_000);
  await notify(formatStats('最近 7 天問答', askStats(db, since), unanswered(db, since), disliked(db, since)));
}

// At the last poll of a release day, say so if nothing published today went live
async function reportReleaseDay(db: DB, now: Date): Promise<void> {
  const { date } = taipeiTime(now);
  const dayStartUtc = taipeiDayStart(date).toISOString();
  const rows = db
    .prepare('SELECT episode_no, status FROM episodes WHERE published_at >= ? ORDER BY episode_no')
    .all(dayStartUtc) as { episode_no: number; status: string }[];
  if (!rows.length) await notify(`ℹ️ ${date} 到 23:30 還沒有新集數`);
  else if (rows.some((r) => r.status !== 'done'))
    await notify(`⚠️ ${date} 有集數還沒上線：${rows.map((r) => `EP${r.episode_no} ${r.status}`).join('、')}`);
}

async function run(db: DB): Promise<void> {
  console.log('worker scheduler started');
  // The deploy script waits for an idle queue before replacing this container. Registered
  // before the bot starts, so a command waiting from before a restart is recorded too.
  // Written to a temp file and renamed, so the script never reads half a file.
  const queueFile = `${defaultDbPath()}.queue.json`;
  // Deploys restart the worker too, but an unexpected restart (crash, out of memory) shows up
  // here, naming the job it cut short; read before writeQueue below replaces the file
  const started = startupMessage(queueFile);
  // A backup copy a killed nightly left behind holds every question until stripAskLog ran
  let leftover = '';
  try {
    removeBackupFiles();
  } catch (err) {
    // Never a reason not to start; said with the startup message so it gets looked at
    leftover = `\n❌ 刪不掉上次留下的備份暫存檔：${err instanceof Error ? err.message : String(err)}`;
  }
  await notify(`${started}${leftover}`.slice(0, 600));
  const writeQueue = () => {
    const { running, runningSince, waiting } = queueState();
    try {
      fs.writeFileSync(`${queueFile}.tmp`, JSON.stringify({ running, since: runningSince && new Date(runningSince).toISOString(), waiting }));
      fs.renameSync(`${queueFile}.tmp`, queueFile);
    } catch (err) {
      console.error('[queue file]', err instanceof Error ? err.message : err);
    }
  };
  // Seek tables of episodes from before them (new ones get theirs when transcribed) are
  // worked out outside the queue (seek-index.ts), only while it's idle and no backfill is
  // under way, so those downloads never compete with a job's: it stops when a job comes in,
  // and the next idle queue (the end of that job, or the backfill's last) starts it again. A
  // transcript repair holds it too, and starts it when it ends, finished or stopped.
  const seekPaused = () => {
    const q = queueState();
    return !!q.running || q.waiting > 0 || getBackfill(db) !== null || getRepair(db) !== null;
  };
  const resumeSeek = () => {
    if (!seekPaused()) void startSeekIndex(db, { paused: seekPaused });
  };
  onQueueChange(() => {
    writeQueue();
    resumeSeek();
  });
  onRepairEnd(resumeSeek);
  writeQueue();
  void runBot(db);
  const heartbeat = () => {
    if (queueHealthy(queueState().runningSince)) void ping(process.env.HC_HEARTBEAT_URL);
  };
  heartbeat();
  setInterval(heartbeat, 30 * 60_000);
  // Pick up anything a crash or restart left half-done, then a backfill a deploy interrupted
  await enqueue('處理未完成的集數', () => drain(db));
  // Summary points of episodes published before summary search, or by the previous release
  // during a deploy. Not awaited: it waits its turn on the queue like any job, and the
  // scheduler below must not wait for it.
  void enqueue('建立摘要索引', () => indexSummaries(db))
    .then(async (r) => {
      if (r.episodes) await notify(`🔎 已為 ${r.episodes} 集建立摘要索引（${r.points} 則）US$${r.costUsd.toFixed(4)}`);
      if (r.failed.length) await notify(`❌ 摘要索引失敗：EP${r.failed.join('、EP')}，下次啟動會再試`.slice(0, 600));
    })
    .catch((err) => console.error('summary index failed', err));
  // Pinyin of chunks published before it existed, or by the previous release during a
  // deploy. On the queue, so a publish never writes chunks while it reads them
  void enqueue('建立拼音索引', () => indexPinyin(db)).catch(async (err) => {
    console.error('pinyin index failed', err);
    await notify(`❌ 拼音索引失敗，靠發音的搜尋會漏掉還沒建好的集數，下次啟動會再試：${err instanceof Error ? err.message : String(err)}`.slice(0, 600));
  });
  void startSeekIndex(db, { paused: seekPaused });
  void runBackfill(db);
  void runRepair(db);
  // Transcript and summary corrections an admin sent from the site (src/app/admin), and
  // listeners' typo reports waiting for the admin
  watchEdits(db, enqueue);
  watchReports(db);
  for (;;) {
    const at = nextHalfHour(new Date());
    await new Promise((r) => setTimeout(r, at.getTime() - Date.now()));
    const t = taipeiTime(at);
    try {
      if (isPollSlot(t)) {
        await enqueue('檢查 RSS', () => poll(db));
        if (isLastPollSlot(t)) await reportReleaseDay(db, at);
      }
      if (isNightlySlot(t)) await enqueue('每晚清理與備份', () => nightly(db));
      const week = digestDue(t, getState(db, 'weekly_digest'));
      if (week) {
        await weeklyDigest(db, at);
        setState(db, 'weekly_digest', week);
      }
    } catch (err) {
      console.error('scheduled task failed', err);
      await notify(`❌ worker 排程錯誤：${err instanceof Error ? err.message : String(err)}`.slice(0, 600));
    }
  }
}

// The CLI's backfill: the same steps as Telegram's, without the pause or a confirmation.
// One left unfinished (an interrupted run) is finished instead, and n is ignored.
async function backfillNow(db: DB, n: number): Promise<void> {
  const left = getBackfill(db);
  if (left) {
    console.log(
      `an unfinished backfill has ${left.episodes.length - left.next} episodes left; finishing those instead of ${n} new ones (run again afterwards)`,
    );
  } else {
    const plan = planBackfill(db, n, parseFeed(await fetchFeed()));
    if (typeof plan === 'string') throw new Error(plan);
    console.log(describePlan(plan));
    startBackfill(db, plan);
  }
  while (await backfillStep(db));
}

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const texts = (segs: Segment[]) => segs.map((s) => s.text).join('') || '（空白）';

// The CLI's repair: one episode, or every one planned, without the pause or a confirmation
async function repairNow(db: DB, episodeNo: number | undefined, dryRun: boolean): Promise<void> {
  if (dryRun) {
    for (const e of episodesToRepair(db)) {
      if (episodeNo !== undefined && e.episode_no !== episodeNo) continue;
      const segs = JSON.parse(e.segments_json) as Segment[];
      const windows = planWindows(segs, e.duration ?? segs.at(-1)?.end ?? 0, promptText(db, e.whisper_prompt_id), editedSegments(db, e.id));
      if (!windows.length) continue;
      console.log(`EP${e.episode_no}: ${windows.length} span(s)`);
      if (episodeNo !== undefined) for (const w of windows) console.log(`  ${clock(w.start)}–${clock(w.end)} ${texts(w.before).slice(0, 80)}`);
    }
    const plan = planRepair(db);
    console.log(typeof plan === 'string' ? plan : `${plan.episodes.length} episodes, ${plan.windows} spans, at most US$${plan.cost.toFixed(2)}`);
    return;
  }
  let nos: number[];
  if (episodeNo !== undefined) nos = [episodeNo];
  else {
    const plan = planRepair(db);
    if (typeof plan === 'string') throw new Error(plan);
    nos = plan.episodes.map((e) => e.no);
  }
  for (const no of nos) {
    try {
      await repairEpisode(db, no);
    } catch (err) {
      console.error(`EP${no}: repair failed`, err);
      process.exitCode = 1;
    }
  }
}

const OUTCOME_LABEL = { recovered: '救回', dropped: '刪掉', kept: '保留原文' } as const;

function printRepairs(db: DB, episodeNo: number | undefined, droppedOnly: boolean): void {
  const rows = repairRows(db, episodeNo);
  if (!rows.length) console.log(episodeNo === undefined ? 'nothing repaired yet' : `EP${episodeNo} has not been repaired`);
  for (const r of rows) {
    const changes = r.changes.filter((c) => !droppedOnly || c.outcome === 'dropped');
    if (!changes.length) continue;
    if (!droppedOnly) {
      console.log(`EP${r.episode_no}（${r.created_at}）：重轉 ${r.windows} 處，救回 ${r.recovered}、刪掉 ${r.dropped}、保留 ${r.kept}，US$${r.cost_usd.toFixed(4)}`);
    }
    for (const c of changes) {
      console.log(`${droppedOnly ? `EP${r.episode_no} ` : '  '}${clock(c.start)}–${clock(c.end)} ${OUTCOME_LABEL[c.outcome]}`);
      console.log(`    前：${texts(c.before)}`);
      if (c.outcome !== 'dropped') console.log(`    後：${texts(c.after)}`);
    }
  }
}

function status(db: DB): void {
  const rows = db
    .prepare('SELECT episode_no, title, published_at, status, retries, cost_usd, error FROM episodes ORDER BY episode_no DESC')
    .all() as Record<string, unknown>[];
  console.table(rows.map((r) => ({ ...r, error: r.error ? String(r.error).slice(0, 60) : null })));
}

async function main(): Promise<void> {
  const [cmd, ...args] = process.argv.slice(2);
  // Before openDb(), which would migrate (and so change) the file being checked when DB_PATH points at it
  if (cmd === 'check-db') {
    if (!args[0]) throw new Error(USAGE);
    const { episodes } = verifyBackup(args[0]);
    console.log(`${args[0]}: integrity ok, ${episodes} live episodes`);
    return;
  }
  const db = openDb();
  switch (cmd) {
    case 'run':
      return run(db);
    case 'poll': {
      const { found, latestInFeed } = await poll(db);
      if (!found.length) console.log(`nothing new; RSS latest is EP${latestInFeed}`);
      return;
    }
    case 'seed':
      return seed(db, Number(args[0] ?? 10));
    case 'backfill': {
      const n = Number(args[0]);
      if (!Number.isInteger(n) || n < 1 || n > MAX_BACKFILL) throw new Error(`n must be 1–${MAX_BACKFILL}\n${USAGE}`);
      return backfillNow(db, n);
    }
    case 'ingest': {
      const ep = Number(args[0]);
      if (!Number.isInteger(ep)) throw new Error(USAGE);
      return ingest(db, ep, args.slice(1));
    }
    case 'nightly':
      return nightly(db);
    case 'status':
      return status(db);
    case 'index-summaries': {
      const r = await indexSummaries(db);
      if (r.failed.length) process.exitCode = 1;
      else if (!r.episodes) console.log('every live episode is up to date');
      return;
    }
    case 'index-pinyin': {
      const r = await indexPinyin(db);
      if (!r.chunks) console.log('every live chunk has its pinyin');
      return;
    }
    case 'index-seek': {
      const only = args[0] === undefined ? undefined : Number(args[0]);
      if (only !== undefined && !Number.isInteger(only)) throw new Error(USAGE);
      const r = await indexSeekTables(db, { only });
      if (r.failed.length) process.exitCode = 1;
      else if (!r.episodes) console.log('every live episode has a seek table');
      return;
    }
    case 'repair-transcripts': {
      const ep = args.find((a) => /^\d+$/.test(a));
      return repairNow(db, ep === undefined ? undefined : Number(ep), args.includes('--dry-run'));
    }
    case 'repairs': {
      const ep = args.find((a) => /^\d+$/.test(a));
      return printRepairs(db, ep === undefined ? undefined : Number(ep), args.includes('--dropped'));
    }
    case 'apply-edits': {
      const eps = episodesWithPendingEdits(db);
      if (!eps.length) console.log('no transcript edits waiting');
      for (const ep of eps) await applyPendingEdits(db, ep.episode_no);
      return;
    }
    case 'migrate':
      // openDb() above already ran any pending migrations; the deploy script calls this
      // with the new image before the web is updated
      console.log(`schema version ${db.pragma('user_version', { simple: true })}`);
      return;
    default:
      console.log(USAGE);
      process.exitCode = cmd ? 1 : 0;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
