import { getShare } from '@/lib/ask/share';
import { shareImageResponse } from '@/lib/og/share-image';
import { readDb } from '@/lib/server-db';

// A shared answer as a portrait image, to post
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const share = getShare(await readDb(), (await params).code);
  if (!share) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return shareImageResponse(share, 'tall');
}
