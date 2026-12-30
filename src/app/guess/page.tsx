import type { Metadata } from 'next';
import Link from 'next/link';
import { GuessGame } from '@/components/GuessGame';
import { StockPlayer } from '@/components/StockPlayer';
import { dailyGuess } from '@/lib/guess/daily';
import { GUESS_PATH } from '@/lib/guess/guess';
import { SITE_NAME } from '@/lib/seo';
import { readDb } from '@/lib/server-db';

const TITLE = '股癌這句是哪一年說的？';
const DESCRIPTION = '每天三句《股癌》節目原話，猜猜是哪一年說的。猜完可以直接聽那一段。非官方粉絲整理。';

// The image is opengraph-image.png beside this file (scripts/og-image/guess.tsx draws it)
export const metadata: Metadata = {
  title: { absolute: `${TITLE}・${SITE_NAME}` },
  description: DESCRIPTION,
  alternates: { canonical: GUESS_PATH },
  openGraph: { type: 'website', url: GUESS_PATH, title: TITLE, description: DESCRIPTION, siteName: SITE_NAME, locale: 'zh_TW' },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

export default async function GuessPage() {
  const daily = dailyGuess(await readDb());
  return (
    <div className="guess">
      <header className="guess-head">
        <h1>這是哪一年說的？</h1>
        <p className="muted">每天三句節目原話，每句猜一次。大家的題目都一樣，每晚 12 點換新題。</p>
      </header>
      {daily ? (
        <StockPlayer audio={Object.fromEntries(daily.questions.map((q) => [q.no, q.audioUrl]))}>
          <GuessGame key={daily.day} daily={daily} />
        </StockPlayer>
      ) : (
        <p>今天沒有題目，先去<Link href="/">看最新一集</Link>。</p>
      )}
      <p className="fine">
        句子來自語音辨識的逐字稿，「…」是省略的部分，有改過聽錯的字，以原節目為準。作答只存在你的瀏覽器。股癌搜尋是非官方粉絲網站。
      </p>
    </div>
  );
}
