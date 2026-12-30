import type { Metadata } from 'next';
import { ASK_LOG_DAYS } from '@/lib/ask/quota';
import { FEEDBACK_KEEP_DAYS } from '@/lib/feedback-limits';
import { shareMetadata } from '@/lib/seo';

export const metadata: Metadata = {
  title: '關於與聲明',
  alternates: { canonical: '/about' },
  ...shareMetadata('關於與聲明・股癌搜尋', '/about'),
};

export default function About() {
  return (
    <article className="card about">
      <h1>關於與聲明</h1>
      <h2>非官方網站</h2>
      <p>
        股癌搜尋是粉絲自製的網站，與《股癌 Gooaye》節目及謝孟恭先生沒有任何關係，也沒有獲得授權或背書。節目內容的著作權屬於原作者。
      </p>
      <h2>內容由 AI 自動產生</h2>
      <p>
        逐字稿由語音辨識（Groq Whisper）自動轉出，重點整理、提到的標的和本集提到的清單由 AI（OpenAI GPT）產生，可能有錯字、誤聽或遺漏。引用前請點時間戳聽原音，一切以原節目為準。請到
        Apple Podcasts、Spotify 等平台收聽原節目。
      </p>
      <h2>不是投資建議</h2>
      <p>
        本站只整理節目內容，不構成任何投資建議，也不推薦買賣任何證券。主持人在節目中的看法是他個人的意見，投資決策請自行判斷並承擔風險。
      </p>
      <h2 id="privacy">隱私</h2>
      <p>
        用 Google 登入時，本站保存你的 Google 帳號識別碼和顯示名稱，用來計算每日問答和回報錯字的次數。沒登入也能每天問幾題：這時本站在你的瀏覽器放一個只含隨機代號的
        cookie，用它和當天日期算出一個每天更換的代碼來計算次數，問答和評分跟著這個代碼保存；同一個網路每天的題數另有上限，用你的 IP
        位址和日期算出的代碼計算，IP 本身不會保存，這個代碼也只留 7 天、不進備份。你在問答輸入的問題會傳給 OpenAI
        產生回答；問題和回答、從本站哪個頁面問的，以及你對回答的評分和寫下的原因，會連同帳號識別碼保存 {ASK_LOG_DAYS}{' '}
        天，用來調查濫用、改善回答品質，期滿自動刪除，之後只留下不含內容的每日統計數字。
        你按「分享」公開某個回答時，問題、回答和出處會複製成一個公開頁面，不顯示你的名字或帳號；這一頁不受上面的 {ASK_LOG_DAYS}{' '}
        天限制，會留到你取消或管理員下架為止。取消後頁面和圖片立刻打不開，內容隨即清空，備份裡的副本最多再留 30 天；別人已經存下或轉貼的，本站收不回來。
        回報錯字時，你選的文字、建議的寫法和備註會保存給管理員確認（建議和備註會先經 OpenAI 檢查有沒有不當內容），不會公開，也不會顯示你的名字；回報的帳號識別碼保存{' '}
        {ASK_LOG_DAYS} 天，期滿自動刪除。
        送出意見回饋時，內容、送出的頁面、帳號識別碼（用來計算每日次數），以及你選擇附上的瀏覽器資訊和 email 會保存給管理員閱讀（內容會先經 OpenAI
        檢查有沒有不當內容），不會公開；email 只用來回覆你，不填就不會收到回覆。email 和帳號識別碼保存 {FEEDBACK_KEEP_DAYS} 天，期滿自動刪除。
        「這是哪一年說的？」的作答和連續天數只存在你的瀏覽器，本站只記每天有幾次開始、玩完和分享，不記是誰。
        網站流量由 Cloudflare 統計，不使用 cookie，也不追蹤個人。這些資料不會販售或分享給第三方。
      </p>
      <h2>聯絡與下架</h2>
      <p>
        如果你是權利人，認為本站內容有侵權疑慮，請來信 <span className="mono">haotangli.hl@gmail.com</span>
        ，我們會儘快處理或下架。
      </p>
    </article>
  );
}
