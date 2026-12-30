import { recapImageResponse } from '@/lib/og/recap-image';
import { recapData } from '@/lib/recap-data';

// A card of the year in review as a portrait image, to post
export async function GET(_req: Request, { params }: { params: Promise<{ card: string }> }) {
  const { card } = await params;
  // `wide` is opengraph-image.tsx's
  return recapImageResponse(card === 'wide' ? null : await recapData(), card);
}
