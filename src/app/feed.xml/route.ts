import { listEpisodes } from '@/lib/episodes';
import { atomFeed, FEED_EPISODES } from '@/lib/feed';

// Built per request from the database, like the sitemap, so a new episode is in it as soon as it goes live
export const dynamic = 'force-dynamic';

export async function GET() {
  const episodes = await listEpisodes(FEED_EPISODES, 0);
  return new Response(atomFeed(episodes, new Date()), {
    headers: {
      'Content-Type': 'application/atom+xml; charset=utf-8',
      // Short: crawlers fetch it a few times a day; this only absorbs repeated requests
      'Cache-Control': 'public, max-age=300',
    },
  });
}
