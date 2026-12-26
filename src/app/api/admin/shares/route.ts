import { z } from 'zod';
import { removeShare } from '@/lib/ask/share';
import { currentAdmin } from '@/lib/auth';
import { refuseCrossSite } from '@/lib/same-origin';
import { writeDb } from '@/lib/server-db';

// Takes a shared answer down for good
export async function POST(req: Request) {
  const refused = refuseCrossSite(req);
  if (refused) return refused;
  if (!(await currentAdmin())) return new Response('Not Found', { status: 404 });
  const parsed = z.object({ code: z.string().max(64) }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: '格式錯誤' }, { status: 400 });
  if (!removeShare(await writeDb(), parsed.data.code, 'admin')) return Response.json({ error: '已經取消或下架了' }, { status: 404 });
  return Response.json({ ok: true });
}
