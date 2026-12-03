import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { describe, expect, it } from 'vitest';
import type { EpisodeListItem } from '@/lib/episodes';
import { atomFeed, xmlText } from '@/lib/feed';

const NOW = new Date('2026-12-03T00:00:00.000Z');

function ep(no: number, line: string, publishedAt = `2026-11-${String(no - 700).padStart(2, '0')}T07:00:00.000Z`): EpisodeListItem {
  return { no, title: '🍜', publishedAt, duration: 3600, line, stocks: [] };
}

type Entry = { title: string; id: string; published: string; updated: string; summary?: string; link: { '@_href': string } };

function parse(xml: string) {
  expect(XMLValidator.validate(xml)).toBe(true);
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', parseTagValue: false, isArray: (name) => name === 'entry' || name === 'link' });
  return parser.parse(xml).feed as { title: string; updated: string; id: string; link: { '@_rel': string; '@_href': string }[]; entry?: (Entry & { link: { '@_href': string }[] })[] };
}

describe('atomFeed', () => {
  it('lists the episodes newest first, each linking to its canonical page', () => {
    const feed = parse(atomFeed([ep(719, '聊台股與 AI'), ep(718, '美股財報季')], NOW));
    expect(feed.title).toBe('股癌搜尋');
    expect(feed.id).toBe('https://gooaye-notes.com/feed.xml');
    expect(feed.link.map((l) => l['@_rel'])).toEqual(['self', 'alternate']);
    expect(feed.updated).toBe('2026-11-19T07:00:00.000Z');
    expect(feed.entry!.map((e) => e.id)).toEqual(['https://gooaye-notes.com/ep/719', 'https://gooaye-notes.com/ep/718']);
    const first = feed.entry![0]!;
    expect(first.link[0]!['@_href']).toBe('https://gooaye-notes.com/ep/719');
    expect(first.title).toBe('股癌 EP719｜台股與 AI');
    expect(first.summary).toBe('聊台股與 AI');
    expect(first.published).toBe('2026-11-19T07:00:00.000Z');
    expect(first.updated).toBe(first.published);
  });

  it('escapes markup and drops characters XML forbids, so a summary cannot break the feed', () => {
    const xml = atomFeed([ep(719, '<b>A&B</b> "Q" \u0001\u0008x\uD800y')], NOW);
    expect(xml).not.toContain('<b>');
    const entry = parse(xml).entry![0]!;
    // Read back as the text it was, less the forbidden characters
    expect(entry.summary).toBe('<b>A&B</b> "Q" xy');
  });

  it('is a valid feed with no episodes', () => {
    const feed = parse(atomFeed([], NOW));
    expect(feed.entry).toBeUndefined();
    expect(feed.updated).toBe(NOW.toISOString());
  });

  it('leaves out an empty summary', () => {
    const entry = parse(atomFeed([ep(719, '  ')], NOW)).entry![0]!;
    expect(entry.summary).toBeUndefined();
    expect(entry.title).toBe('股癌 EP719');
  });

  it('leaves out an episode whose date it cannot read instead of dating it now', () => {
    const feed = parse(atomFeed([ep(719, '新的一集', 'not a date'), ep(718, '上一集')], NOW));
    expect(feed.entry!.map((e) => e.id)).toEqual(['https://gooaye-notes.com/ep/718']);
    expect(feed.updated).toBe('2026-11-18T07:00:00.000Z');
  });
});

describe('xmlText', () => {
  it('keeps CJK, emoji and newlines', () => {
    expect(xmlText('股癌 🍜\n第二行')).toBe('股癌 🍜\n第二行');
  });
});
