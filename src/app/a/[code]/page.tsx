import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AnswerBlocks, Preview } from '@/components/AnswerParts';
import { SharedAsk } from '@/components/AskBox';
import { SharedPageTools } from '@/components/ShareAnswer';
import { PlayTs, StockPlayer } from '@/components/StockPlayer';
import { sourceFocus, sourceHref } from '@/lib/ask/focus';
import { ANON_DAILY_LIMIT, USER_DAILY_LIMIT } from '@/lib/ask/quota';
import { citedOrder, labelBlocks, parseAnswer } from '@/lib/ask/render';
import { getShare, plainAnswer } from '@/lib/ask/share';
import { currentUser } from '@/lib/auth';
import { FEEDBACK_PARAM } from '@/lib/feedback-limits';
import { formatDate } from '@/lib/format';
import { SITE_NAME } from '@/lib/seo';
import { readDb } from '@/lib/server-db';
import { stockPlayPoints } from '@/lib/stock-pages';

// An answer a listener made public (lib/ask/share.ts): what /ask showed them, to read, play
// and pass on. Never in search results: it is one model answer to one person's question.
// No loading.tsx, so a cancelled or unknown one is a real 404.
type Props = { params: Promise<{ code: string }> };

const DESCRIPTION_CHARS = 110;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const share = getShare(await readDb(), (await params).code);
  if (!share) return { title: '找不到這一頁', robots: { index: false, follow: false } };
  const text = [...plainAnswer(share)];
  const description = `AI 回答：${text.slice(0, DESCRIPTION_CHARS).join('')}${text.length > DESCRIPTION_CHARS ? '…' : ''}`;
  const title = share.question;
  // The image is opengraph-image.tsx beside this file
  return {
    title,
    description,
    robots: { index: false, follow: false },
    alternates: { canonical: `/a/${share.code}` },
    openGraph: { type: 'website', url: `/a/${share.code}`, title, description, siteName: SITE_NAME, locale: 'zh_TW' },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export default async function SharedAnswer({ params }: Props) {
  const db = await readDb();
  const share = getShare(db, (await params).code);
  if (!share) notFound();
  const signedIn = (await currentUser()) !== null;
  const epOf = new Map(Object.values(share.sources).map((s) => [s.n, s.ep]));
  const blocks = labelBlocks(parseAnswer(share.answer, new Set(epOf.keys())), epOf);
  const cited = citedOrder(blocks).map((n) => share.sources[n]!);
  const focus = sourceFocus(blocks, share.sources);
  const eps = [...new Set(cited.map((s) => s.ep))];
  const audioOf = db.prepare(`SELECT audio_url AS url FROM episodes WHERE episode_no = ? AND status = 'done'`);
  const audio = Object.fromEntries(eps.flatMap((ep) => ((r) => (r ? [[ep, r.url]] : []))(audioOf.get(ep) as { url: string } | undefined)));
  const points = stockPlayPoints(db, { episodes: eps.map((no) => ({ no, notes: cited.filter((s) => s.ep === no).map((s) => ({ t: s.t, text: '' })) })) });

  return (
    <StockPlayer audio={audio}>
      <div className="ask shared">
        <p className="fine shared-head">
          <span className="pill info">AI 回答</span>
          聽眾在 {formatDate(share.askedAt)} 問的，分享出來
        </p>
        <article className="msg">
          <h1 className="q">{share.question}</h1>
          <div className="card ans">
            <AnswerBlocks blocks={blocks} sources={share.sources} focus={focus} />
          </div>
          <h2 className="eyebrow">出處：點時間直接聽</h2>
          <div className="more-srcs">
            {cited.map((s) => (
              <div key={s.n} className="src">
                <span className="h">
                  <span className="n">{s.n}</span>
                  <Link href={sourceHref(s, focus.get(s.n))} prefetch={false}>
                    EP{s.ep}
                  </Link>
                  <PlayTs episodeNo={s.ep} t={s.t} point={points.get(`${s.ep}:${s.t}`) ?? null} />
                </span>
                <Preview s={s} f={focus.get(s.n)} />
              </div>
            ))}
          </div>
          <p className="fine">
            AI 根據逐字稿產生，可能有誤，請點出處核對原節目；不是主持人或本站的看法，也不是投資建議。股癌搜尋是非官方粉絲網站。
          </p>
        </article>
        <SharedPageTools code={share.code} />
        <SharedAsk quota={{ limit: signedIn ? USER_DAILY_LIMIT : ANON_DAILY_LIMIT, signedIn }} />
        <p className="fine">
          這一頁有問題？
          {/* A plain link: the header's dialog opens on the parameter when a page loads */}
          <a href={`/a/${share.code}?${FEEDBACK_PARAM}=other`} rel="nofollow">
            檢舉或回報
          </a>
        </p>
      </div>
    </StockPlayer>
  );
}
