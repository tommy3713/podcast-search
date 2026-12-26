import { z } from 'zod';
import { anonToken, anonVisitor, clientAddress, cookieValue } from '@/lib/ask/anon';
import { ASK_LOG_DAYS, taipeiDate } from '@/lib/ask/quota';
import { cancelShare, SHARE_DAILY_LIMIT, shareAnswer, type ShareResult } from '@/lib/ask/share';
import { currentUser } from '@/lib/auth';
import { refuseCrossSite } from '@/lib/same-origin';
import { writeDb } from '@/lib/server-db';

const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status });

const REFUSED: Record<Exclude<ShareResult, { ok: true }>['reason'], [number, string]> = {
  missing: [404, `找不到這個回答（問答保留 ${ASK_LOG_DAYS} 天；沒登入時只能分享同一個瀏覽器當天的回答）。`],
  no_source: [409, '這個回答沒有出處，不能分享。'],
  limit: [429, `今天已經分享 ${SHARE_DAILY_LIMIT} 個回答了，明天再來。`],
  removed: [403, '這個回答的分享頁已被管理員下架，不能再分享。'],
  unavailable: [503, '分享暫時不能用，請稍後再試。'],
};

// Makes one of the listener's own answers public; the words come from the log (share.ts)
export async function POST(req: Request) {
  const refused = refuseCrossSite(req);
  if (refused) return refused;
  // Signed out, an answer is the visitor's own while their id is the same: that Taipei day
  const userId = (await currentUser())?.id ?? anonVisitor(anonToken(cookieValue(req.headers)), clientAddress(req.headers), taipeiDate())?.id;
  if (!userId) return json(401, { error: '請先登入' });
  const parsed = z.object({ id: z.number().int().positive() }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: '格式錯誤' });
  const r = shareAnswer(await writeDb(), userId, parsed.data.id);
  if (!r.ok) {
    const [status, error] = REFUSED[r.reason];
    return json(status, { error });
  }
  return json(200, { code: r.code, key: r.key });
}

// Whoever has the share's key may cancel it: a visitor's id is another one tomorrow
export async function DELETE(req: Request) {
  const refused = refuseCrossSite(req);
  if (refused) return refused;
  const parsed = z.object({ code: z.string().max(64), key: z.string().max(64) }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json(400, { error: '格式錯誤' });
  const r = cancelShare(await writeDb(), parsed.data.code, parsed.data.key);
  if (r === 'gone') return json(404, { error: '找不到這個分享頁，可能已經取消了。' });
  if (r === 'wrong') return json(403, { error: '沒有取消成功，這一頁還是公開的。請用上方的意見回饋告訴我們，我們會幫你下架。' });
  return json(200, { ok: true });
}
