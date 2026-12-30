import { z } from 'zod';
import { countGuess } from '@/lib/guess/stats';
import { GUESS_EVENTS } from '@/lib/guess/guess';
import { refuseCrossSite } from '@/lib/same-origin';
import { writeDb } from '@/lib/server-db';

const Body = z.object({ event: z.enum(GUESS_EVENTS) }).strict();

// The daily quiz's counts: that someone started, finished or shared it, not who or what they guessed
export async function POST(req: Request) {
  const refused = refuseCrossSite(req);
  if (refused) return refused;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: '格式錯誤' }, { status: 400 });
  countGuess(await writeDb(), parsed.data.event);
  return new Response(null, { status: 204 });
}
