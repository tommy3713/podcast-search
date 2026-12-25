import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { EpisodeAsk } from '@/components/AskBox';
import { Badge, EpName } from '@/components/Badge';
import { EpisodeMore, EpisodeStepper } from '@/components/EpisodeNav';
import { EpisodeView } from '@/components/EpisodeView';
import { ANON_DAILY_LIMIT, USER_DAILY_LIMIT } from '@/lib/ask/quota';
import { episodeQuestions } from '@/lib/ask/suggest';
import { currentUser } from '@/lib/auth';
import { adjacentEpisodes, episodeIndex, episodesByNo, getEpisode, parseEpisodeNo } from '@/lib/episodes';
import { formatDate, groupParagraphs, minutes } from '@/lib/format';
import { pageHref, pageOfIndex } from '@/lib/paging';
import { relatedEpisodes } from '@/lib/related';
import { episodeDescription, episodeJsonLd, episodeTitle, SITE_NAME } from '@/lib/seo';
import { stockData } from '@/lib/stock-pages';
import { sponsorHref, sponsorOf } from '@/lib/sponsors';
import { findTopic, TOPIC_CATEGORIES, topicHref, topicOf, topicQuestion } from '@/lib/topics';
import { stockFor, stockHref, stockQuestion } from '@/lib/stocks';
import { findFocus, parseHighlight } from '@/lib/transcript-focus';

type Props = {
  params: Promise<{ no: string }>;
  searchParams: Promise<{ t?: string; tab?: string; hl?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const no = parseEpisodeNo((await params).no);
  const ep = no === null ? null : await getEpisode(no);
  if (!ep) return { title: '找不到這一集' };
  const title = episodeTitle(ep.no, ep.summary.line);
  const description = episodeDescription(ep.summary);
  // ?t=, ?tab= and ?hl= show the same episode, so all of them point at the plain URL
  const url = `/ep/${ep.no}`;
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url },
    openGraph: {
      type: 'article',
      url,
      title,
      description,
      siteName: SITE_NAME,
      locale: 'zh_TW',
      publishedTime: ep.publishedAt,
      // No images: the episode's own share image (opengraph-image.tsx beside this) fills them in
    },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function EpisodePage({ params, searchParams }: Props) {
  const no = parseEpisodeNo((await params).no);
  const ep = no === null ? null : await getEpisode(no);
  // layout.tsx already answered 404; this only covers an episode unpublished in between
  if (!ep) notFound();

  const sp = await searchParams;
  const t = sp.t !== undefined && /^\d{1,5}$/.test(sp.t) ? Math.min(Number(sp.t), ep.duration ?? Infinity) : null;
  // A source's link names the words it is about: open at them rather than where its passage starts
  const hl = parseHighlight(sp.hl);
  const focus = t !== null && hl !== null ? findFocus(ep.segments, t, hl) : null;
  // Back to the list page this episode appears on
  const back = pageHref(pageOfIndex(await episodeIndex(ep.no)));
  const adjacent = await adjacentEpisodes(ep.no);
  // The neighbours are already linked as 上一集 / 下一集
  const related = await episodesByNo(
    await relatedEpisodes(ep.no, [adjacent.prev?.no, adjacent.next?.no].filter((n) => n !== undefined)),
  );
  // Each stock's page with every episode that talks about it; null for the few without one
  const { index: stocks, topics } = await stockData();
  const stockHrefs = ep.summary.stocks.map((s) => {
    const stock = stockFor(stocks, s.name, s.code);
    return stock ? stockHref(stock) : null;
  });
  // Each mention's topic page, for the categories that have them
  const mentionHrefs = ep.summary.mentions.map((m) => {
    const cat = TOPIC_CATEGORIES.find((c) => c.category === m.category); // 4 entries
    const t = cat && topicOf(m.category, m.name);
    return cat && t ? topicHref({ slug: t.slug, category: cat }) : null;
  });
  // Each ad chapter's sponsor page, from the chapter itself (the same rule the pages use)
  const sponsorHrefs = ep.summary.chapters.map((c) => {
    const s = c.ad ? sponsorOf(c) : null;
    return s ? sponsorHref(s) : null;
  });

  // 問這一集 also suggests what to ask across episodes: the thing of this episode the most others
  // bring up, and the company the fewest do (of those in 5 or more, so there is something to
  // find): by the most, it would be 台積電 under nearly every episode
  const topic = ep.summary.mentions
    .map((m) => {
      const cat = TOPIC_CATEGORIES.find((c) => c.category === m.category);
      return cat ? findTopic(topics, cat.slug, m.name) : null;
    })
    .filter((x) => x !== null && x.episodes.length > 1)
    .sort((a, b) => b!.episodes.length - a!.episodes.length)[0];
  const stock = ep.summary.stocks
    .map((s) => stockFor(stocks, s.name, s.code))
    .filter((x) => x !== null && x.episodes.length >= 5)
    .sort((a, b) => a!.episodes.length - b!.episodes.length)[0];
  const questions = episodeQuestions(ep.no, ep.summary, [...(topic ? [topicQuestion(topic)] : []), ...(stock ? [stockQuestion(stock)] : [])]);

  // The root layout reads the session for the header already
  const signedIn = (await currentUser()) !== null;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: episodeJsonLd(ep) }} />
      <div className="ep-topnav">
        <Link className="back" href={back}>
          ← 所有集數
        </Link>
        <EpisodeStepper {...adjacent} />
      </div>
      <div className="ep-head">
        <Badge title={ep.title} large />
        <div>
          <h1>
            EP{ep.no}
            <EpName title={ep.title} />
          </h1>
          <div className="meta">
            <span>{formatDate(ep.publishedAt)}</span>
            {ep.duration && <span>{minutes(ep.duration)} 分鐘</span>}
          </div>
          <p className="sum">{ep.summary.line}</p>
        </div>
      </div>
      <EpisodeAsk key={ep.no} episode={ep.no} questions={questions} quota={{ limit: signedIn ? USER_DAILY_LIMIT : ANON_DAILY_LIMIT, signedIn }} />
      <EpisodeView
        audioUrl={ep.audioUrl}
        duration={ep.duration ?? ep.segments.at(-1)?.end ?? 0}
        summary={ep.summary}
        stockHrefs={stockHrefs}
        sponsorHrefs={sponsorHrefs}
        mentionHrefs={mentionHrefs}
        paragraphs={groupParagraphs(ep.segments)}
        initialTab={sp.tab === 'tx' || t !== null ? 'tx' : 'summary'}
        initialT={focus?.t ?? t}
        focus={focus && { text: focus.text, hit: focus.hit }}
        seek={ep.seek}
        episode={ep.no}
        signedIn={signedIn}
      />
      <EpisodeMore {...adjacent} related={related} />
    </>
  );
}
