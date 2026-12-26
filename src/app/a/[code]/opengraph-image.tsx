import { notFound } from 'next/navigation';
import { getShare } from '@/lib/ask/share';
import { OG_SIZE } from '@/lib/og/episode-image';
import { shareImageResponse } from '@/lib/og/share-image';
import { readDb } from '@/lib/server-db';

// A shared answer's link preview
export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = '股癌搜尋：聽眾分享的 AI 回答（非官方粉絲網站）';

export default async function Image({ params }: { params: Promise<{ code: string }> }) {
  const share = getShare(await readDb(), (await params).code);
  if (!share) notFound();
  return shareImageResponse(share, 'wide');
}
