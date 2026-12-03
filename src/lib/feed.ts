import type { EpisodeListItem } from './episodes.ts';
import { episodeTitle, SITE_NAME, SITE_URL } from './seo.ts';

// A small Atom feed of the newest episodes, so search engines find a new episode's page
// sooner than through the full sitemap. Not a podcast feed: no audio, only links to the pages.
export const FEED_PATH = '/feed.xml';
export const FEED_EPISODES = 20;

// Characters XML 1.0 forbids (control characters, lone surrogates): one in a transcript-made
// summary would make the whole feed unparseable
const NOT_XML = /[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu;

export function xmlText(s: string): string {
  return s
    .replace(NOT_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isoDate(s: string): string | null {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Newest first, as listEpisodes returns them. Dated by release, not updated_at, which also
// moves on failed re-runs and would make every entry look changed. An episode whose date
// can't be read is left out rather than dated now, which would change the feed on every fetch.
export function atomFeed(episodes: EpisodeListItem[], now: Date): string {
  const dated = episodes.flatMap((e) => {
    const date = isoDate(e.publishedAt);
    return date ? [{ ...e, date }] : [];
  });
  // `now` only for an empty feed, which has nothing to date it by
  const updated = dated[0]?.date ?? now.toISOString();
  const entries = dated.map((e) => {
    const url = `${SITE_URL}/ep/${e.no}`;
    const date = e.date;
    const summary = e.line.trim();
    return [
      '  <entry>',
      `    <title>${xmlText(episodeTitle(e.no, e.line))}</title>`,
      `    <link rel="alternate" type="text/html" href="${url}"/>`,
      `    <id>${url}</id>`,
      `    <published>${date}</published>`,
      `    <updated>${date}</updated>`,
      ...(summary ? [`    <summary>${xmlText(summary)}</summary>`] : []),
      '  </entry>',
    ].join('\n');
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="zh-TW">',
    `  <title>${xmlText(SITE_NAME)}</title>`,
    `  <subtitle>${xmlText('股癌 Gooaye 每集重點與逐字稿，非官方粉絲整理')}</subtitle>`,
    `  <id>${SITE_URL}${FEED_PATH}</id>`,
    `  <link rel="self" type="application/atom+xml" href="${SITE_URL}${FEED_PATH}"/>`,
    `  <link rel="alternate" type="text/html" href="${SITE_URL}/"/>`,
    `  <updated>${updated}</updated>`,
    `  <author><name>${xmlText(SITE_NAME)}</name></author>`,
    ...entries,
    '</feed>',
    '',
  ].join('\n');
}
