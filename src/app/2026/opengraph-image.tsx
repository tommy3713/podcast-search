import { OG_SIZE } from '@/lib/og/episode-image';
import { recapImageResponse } from '@/lib/og/recap-image';
import { recapData } from '@/lib/recap-data';

export const size = OG_SIZE;
export const contentType = 'image/png';
export const alt = '2026 股癌年度回顧（非官方粉絲網站）';

export default async function Image() {
  return recapImageResponse(await recapData(), 'wide');
}
