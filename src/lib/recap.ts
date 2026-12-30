import type { DB } from './db.ts';
import { formatDate, taipeiDate } from './format.ts';
import type { Segment } from './segments.ts';
import { listedSponsors, type SponsorIndex, sponsorHref } from './sponsors.ts';
import { listedTopics, TOPIC_CATEGORIES, TOPIC_INDEX_MIN_EPISODES, type TopicIndex, type TopicItem, topicHref } from './topics.ts';

// /2026, the year in review: cards that say one thing each, every one of them an image to post
// (src/lib/og/recap-image.tsx draws the same RecapCard the page shows). Counted from the live
// episodes, no model. Mentions include listeners' messages read on air, so the cards say 節目裡
// 聊到, never that the host did it; what he did himself is only in JOURNEY, read by hand.
// No card about stocks, by the site's rule: a ranking of them would read as picks. None about his
// family either (this is made to be passed around, and his children are in it) or his health.
export const RECAP_YEAR = 2026;
export const RECAP_PATH = `/${RECAP_YEAR}`;

// While the home page points to it: the end of the year and the month after
const PROMO = { from: '2026-12-30', to: '2027-01-31' };
export const recapPromoted = (today = taipeiDate()) => today >= PROMO.from && today <= PROMO.to;

// Topic categories the cards leave out
const LEFT_OUT = new Set(['family', 'holidays']);

// The year's story, in his own words from the transcript, each heard in its context (a mention
// can be a listener's message: 明年也要來挑戰全馬 in EP725 is). `text` says what happened;
// `quote` is what he says at `t`.
const JOURNEY: { no: number; t: number; text: string; quote: string }[] = [
  { no: 647, t: 2072, text: '開始學網球', quote: '最近還養成一個新的習慣，就是打網球' },
  { no: 659, t: 259, text: '練起功能性訓練', quote: '最近在運動上面也獲得蠻多新的啟發' },
  { no: 693, t: 151, text: '第一次跑完 10 公里', quote: '然後就意外的一次把10公里跑完了' },
  { no: 700, t: 162, text: '在東京巨蛋打棒球', quote: '第二次正式的比賽，就在東京巨蛋' },
  { no: 719, t: 295, text: '跑完半馬，2 小時 8 分', quote: '跑了2小時又8分鐘，完成了21K' },
];

// Everyday words worth counting. None that is part of another here, so nothing counts twice.
const WORDS = ['其實', '真的', '我覺得', '老婆', '超級'];

export type RecapRow = {
  name: string;
  // Its bar, against the card's longest; null: no bar (a moment, a plain fact)
  value: number | null;
  // What stands at the end of the row
  shown: string;
  href?: string;
  quote?: string;
  play?: { no: number; t: number };
};
export type RecapCard = {
  id: string;
  title: string;
  big: { value: string; unit: string };
  lead: string;
  rows: RecapRow[];
  note?: string;
};
export type RecapEpisode = { no: number; title: string };
export type Recap = { version: string; first: number; last: number; from: string; to: string; cards: RecapCard[]; episodes: RecapEpisode[] };

type Row = { no: number; title: string; publishedAt: string; duration: number | null; segments: string | null };

const n = (x: number) => x.toLocaleString('en-US');
// 12/2, the Taipei day an episode came out
const airDay = (iso: string) => taipeiDate(new Date(iso)).slice(5).split('-').map(Number).join('/');
// A space between Chinese and a name in Latin letters
const after = (text: string, name: string) => (/^[\x21-\x7e]/.test(name) ? `${text} ${name}` : `${text}${name}`);
const inYear = (iso: string, year: number) => taipeiDate(new Date(iso)).startsWith(`${year}-`);

// The first `max`, less a tie the cut would fall in the middle of: naming some of the things in
// 4 episodes and not the others would be arbitrary. All tied: the first `max` after all.
export function topRows<T>(items: T[], value: (x: T) => number, max: number): T[] {
  const top = items.slice(0, max);
  const next = items[max];
  if (next === undefined || value(next) < value(top.at(-1)!)) return top;
  const clear = top.filter((x) => value(x) > value(next));
  return clear.length ? clear : top;
}

type Counted = { item: TopicItem; year: number; before: number };

function counted(topics: TopicIndex, slug: string, year: number): Counted[] {
  return listedTopics(topics, slug)
    .map((item) => ({
      item,
      year: item.episodes.filter((e) => inYear(e.publishedAt, year)).length,
      before: item.episodes.filter((e) => Number(taipeiDate(new Date(e.publishedAt)).slice(0, 4)) < year).length,
    }))
    .filter((c) => c.year > 0)
    .sort((a, b) => b.year - a.year);
}

// An item with one episode has no page worth opening
const topicRow = ({ item, year }: Counted): RecapRow => ({
  name: item.name,
  value: year,
  shown: `${year} 集`,
  ...(item.episodes.length >= TOPIC_INDEX_MIN_EPISODES ? { href: topicHref(item) } : {}),
});

const TOPIC_CARDS: { slug: string; title: string; unit: string }[] = [
  { slug: 'games', title: '聊過的電玩', unit: '款' },
  { slug: 'media', title: '聊過的書影音', unit: '個' },
  { slug: 'travel', title: '聊過的地方', unit: '個' },
  { slug: 'food', title: '聊過的吃的喝的', unit: '樣' },
];

// 妮姬, or 皮諾可可、紅酒 when they tie; three or more tied say how many instead
function leaders(list: Counted[]): string {
  const tied = list.filter((c) => c.year === list[0]!.year);
  const names = tied.slice(0, 2).map((c) => c.item.name).join('和');
  return tied.length > 2 ? `${names}等 ${tied.length} 個，各 ${list[0]!.year} 集` : `${names}，${tied.length > 1 ? '各 ' : ''}${list[0]!.year} 集`;
}

const HAN = /\p{Script=Han}/gu;

// How often each word is said and in how many episodes, and how many Chinese characters in all
function readTranscripts(rows: Row[]) {
  const words = new Map(WORDS.map((w) => [w, { times: 0, episodes: 0 }]));
  let chars = 0;
  let read = 0;
  for (const r of rows) {
    let segments: unknown;
    try {
      segments = r.segments && JSON.parse(r.segments);
    } catch {
      continue;
    }
    if (!Array.isArray(segments)) continue;
    read++;
    // A line per segment, so no word is made of the end of one and the start of the next
    const text = (segments as Segment[]).map((s) => s.text).join('\n');
    chars += text.match(HAN)?.length ?? 0;
    for (const [w, c] of words) {
      const times = text.split(w).length - 1;
      c.times += times;
      if (times) c.episodes++;
    }
  }
  return { words, chars, read };
}

export function buildRecap(db: DB, topics: TopicIndex, sponsors: SponsorIndex, version: string, year = RECAP_YEAR): Recap | null {
  const rows = db
    .prepare(
      `SELECT episode_no AS no, title, published_at AS publishedAt, duration, segments_json AS segments
       FROM episodes WHERE status = 'done' AND published_at >= ? AND published_at < ? ORDER BY published_at, episode_no`,
    )
    // Taipei's year; published_at is UTC
    .all(new Date(`${year}-01-01T00:00:00+08:00`).toISOString(), new Date(`${year + 1}-01-01T00:00:00+08:00`).toISOString()) as Row[];
  if (!rows.length) return null;
  const count = rows.length;
  const live = new Map(rows.map((r) => [r.no, r]));
  const cards: RecapCard[] = [];

  const seconds = rows.reduce((s, r) => s + (r.duration ?? 0), 0);
  const { words, chars, read } = readTranscripts(rows);
  const hours = Math.round(seconds / 3600);
  const [days, rest] = [Math.floor(hours / 24), hours % 24];
  const longest = rows.reduce((a, b) => ((b.duration ?? 0) > (a.duration ?? 0) ? b : a));
  cards.push({
    id: 'overview',
    title: '這一年的股癌',
    big: { value: n(hours), unit: '小時' },
    lead: days ? `不睡覺連續聽，要 ${days} 天${rest ? ` ${rest} 小時` : ''}` : `一口氣聽完，要 ${hours} 小時`,
    rows: [
      { name: '更新', value: null, shown: `${count} 集` },
      ...(chars >= 10_000 ? [{ name: '講了', value: null, shown: `${n(Math.round(chars / 10_000))} 萬個中文字` }] : []),
      { name: '最長的一集', value: null, shown: `EP${longest.no}，${Math.round((longest.duration ?? 0) / 60)} 分鐘`, href: `/ep/${longest.no}` },
    ],
  });

  const moments = JOURNEY.filter((j) => live.has(j.no));
  const tennis = counted(topics, 'sports', year).find((c) => c.item.slug === '網球');
  if (year === RECAP_YEAR && moments.length === JOURNEY.length) {
    cards.push({
      id: 'journey',
      title: '從一支網球拍到半馬',
      big: { value: '21', unit: '公里' },
      lead: tennis && tennis.year > tennis.before ? `網球今年聊了 ${tennis.year} 集，往年加起來才 ${tennis.before} 集` : '今年最熱血的一條故事線',
      rows: moments.map((j) => ({
        name: j.text,
        value: null,
        shown: airDay(live.get(j.no)!.publishedAt),
        quote: j.quote,
        play: { no: j.no, t: j.t },
      })),
      // The half marathon was on 11/29 and told on 12/2
      note: '日期是節目播出的那天。',
    });
  }

  const everything = TOPIC_CATEGORIES.filter((c) => !LEFT_OUT.has(c.slug))
    .flatMap((c) => counted(topics, c.slug, year))
    .sort((a, b) => b.year - a.year);
  if (everything.length) {
    cards.push({
      id: 'topics',
      title: '盤外話題排行',
      big: { value: n(everything[0]!.year), unit: '集' },
      lead: `${after('聊到', everything[0]!.item.name)}，盤外話題第一名`,
      rows: topRows(everything, (c) => c.year, 8).map(topicRow),
    });
  }
  for (const c of TOPIC_CARDS) {
    const list = counted(topics, c.slug, year);
    if (!list.length) continue;
    cards.push({ id: c.slug, title: c.title, big: { value: n(list.length), unit: c.unit }, lead: after('最常聊到的是', leaders(list)), rows: topRows(list, (x) => x.year, 5).map(topicRow) });
  }

  const said = [...words].filter(([, c]) => c.times > 0).sort((a, b) => b[1].times - a[1].times);
  if (said.length && read) {
    const [top, c] = said[0]!;
    const wife = words.get('老婆')!;
    cards.push({
      id: 'words',
      title: '口頭禪排行',
      big: { value: n(c.times), unit: '次' },
      lead: `「${top}」平均一集 ${n(Math.round(c.times / read))} 次${wife.episodes ? `；「老婆」在 ${wife.episodes} 集出現` : ''}`,
      rows: said.map(([w, x]) => ({ name: `「${w}」`, value: x.times, shown: `${n(x.times)} 次` })),
      note: '照逐字稿數的，含他唸的聽眾來信和業配。',
    });
  }

  const paid = listedSponsors(sponsors)
    .map((s) => ({ s, year: s.episodes.filter((e) => inYear(e.publishedAt, year)).length }))
    .filter((x) => x.year > 0)
    .sort((a, b) => b.year - a.year);
  if (paid.length) {
    cards.push({
      id: 'sponsors',
      title: '陪你最多集的業配',
      big: { value: n(paid.length), unit: '個品牌' },
      lead: `${paid[0]!.s.name} 出現最多，${paid[0]!.year} 集`,
      rows: topRows(paid, (x) => x.year, 5).map((x) => ({ name: x.s.name, value: x.year, shown: `${x.year} 集`, href: sponsorHref(x.s) })),
    });
  }

  return {
    version,
    first: rows[0]!.no,
    last: rows.at(-1)!.no,
    from: formatDate(rows[0]!.publishedAt),
    to: formatDate(rows.at(-1)!.publishedAt),
    cards,
    episodes: rows.map((r) => ({ no: r.no, title: r.title })),
  };
}
