import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SaveImage, ShareTools } from '@/components/ShareTools';
import { PlayTs, StockPlayer } from '@/components/StockPlayer';
import { RECAP_PATH, RECAP_YEAR, type RecapCard } from '@/lib/recap';
import { recapData } from '@/lib/recap-data';
import type { PlayPoint } from '@/lib/seek';
import { SITE_NAME } from '@/lib/seo';
import { readDb } from '@/lib/server-db';
import { stockPlayPoints } from '@/lib/stock-pages';

const TITLE = `${RECAP_YEAR} 股癌年度回顧`;

// The image is opengraph-image.tsx beside this file
export async function generateMetadata(): Promise<Metadata> {
  const recap = await recapData();
  if (!recap) return { title: '找不到這一頁' };
  const description = `《股癌》${RECAP_YEAR} 年 ${recap.episodes.length} 集聊了什麼：盤外話題、電玩、音樂、旅遊、美食和業配排行，每張都能存成圖。非官方粉絲整理。`;
  return {
    title: { absolute: `${TITLE}・${SITE_NAME}` },
    description,
    alternates: { canonical: RECAP_PATH },
    openGraph: { type: 'website', url: RECAP_PATH, title: TITLE, description, siteName: SITE_NAME, locale: 'zh_TW' },
    twitter: { card: 'summary_large_image', title: TITLE, description },
  };
}

// `v`: a new URL when the numbers change, past any cached copy
const imageOf = (id: string, version: string) => ({ url: `${RECAP_PATH}/image/${id}?v=${encodeURIComponent(version)}`, name: `gooaye-${RECAP_YEAR}-${id}.png` });

// What the poster says, for those who can't see it
const altOf = (c: RecapCard) => `${c.title}：${c.big.value} ${c.big.unit}。${c.lead}。${c.rows.map((r) => `${r.name} ${r.shown}`).join('，')}`;

// A card's poster, with what it names under it: the pages to open, the moments to play
function Card({ card, points, version, eager }: { card: RecapCard; points: Map<string, PlayPoint | null>; version: string; eager: boolean }) {
  const image = imageOf(card.id, version);
  return (
    <section className="recap-card" id={card.id} aria-label={card.title}>
      {/* A drawn PNG from this site at the size it is saved in: nothing for next/image to do */}
      <img src={image.url} alt={altOf(card)} width={1080} height={1350} loading={eager ? undefined : 'lazy'} />
      <div className="recap-links">
        {card.rows.map((r) =>
          r.play ? (
            <PlayTs key={r.name} className="chip" episodeNo={r.play.no} t={r.play.t} point={points.get(`${r.play.no}:${r.play.t}`) ?? null}>
              ▶ {r.name}
            </PlayTs>
          ) : (
            r.href && (
              <Link key={r.name} className="chip" href={r.href} prefetch={false}>
                {r.name}
              </Link>
            )
          ),
        )}
      </div>
      <SaveImage image={image} of={card.title} />
    </section>
  );
}

export default async function RecapPage() {
  const recap = await recapData();
  if (!recap) notFound();
  const db = await readDb();
  const plays = recap.cards.flatMap((c) => c.rows.flatMap((r) => (r.play ? [r.play] : [])));
  const points = stockPlayPoints(db, { episodes: plays.map((p) => ({ no: p.no, notes: [{ t: p.t, text: '' }] })) });
  const audioOf = db.prepare(`SELECT audio_url AS url FROM episodes WHERE episode_no = ? AND status = 'done'`);
  const audio = Object.fromEntries(plays.flatMap((p) => ((r) => (r ? [[p.no, r.url]] : []))(audioOf.get(p.no) as { url: string } | undefined)));
  const tools = <ShareTools path={RECAP_PATH} image={imageOf(recap.cards[0]!.id, recap.version)} />;

  return (
    <StockPlayer audio={audio}>
      <div className="home recap">
        <header className="recap-head">
          <h1>{TITLE}</h1>
          <p className="muted">
            {recap.from}到 {recap.to}，EP{recap.first}–EP{recap.last}，共 {recap.episodes.length} 集。
          </p>
          {tools}
        </header>
        <div className="recap-grid">
          {recap.cards.map((c, i) => (
            <Card key={c.id} card={c} points={points} version={recap.version} eager={i < 2} />
          ))}
        </div>
        <section className="card recap-wall" aria-labelledby="recap-wall">
          <h2 id="recap-wall">2026 的每一集</h2>
          <p className="muted">從第一集排到最後一集，點一個就打開那集。</p>
          <ol>
            {recap.episodes.map((e) => (
              <li key={e.no}>
                <Link href={`/ep/${e.no}`} prefetch={false} title={`EP${e.no}`}>
                  <span className="sr-only">EP{e.no} </span>
                  {e.title}
                </Link>
              </li>
            ))}
          </ol>
        </section>
        <div className="recap-end">
          <h2>傳給一起聽股癌的朋友</h2>
          {tools}
          <p className="fine">
            集數是 AI 整理的提及，包含節目裡唸的聽眾來信，可能有遺漏或誤聽，以原節目為準。個股不做排行，免得看起來像在推薦。股癌搜尋是非官方粉絲網站。
          </p>
        </div>
      </div>
    </StockPlayer>
  );
}
