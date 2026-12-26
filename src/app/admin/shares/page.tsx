import Link from 'next/link';
import { taipeiTime } from '@/components/admin/EditStatus';
import { TakeDown } from '@/components/admin/TakeDown';
import { listShares } from '@/lib/ask/share';
import { readDb } from '@/lib/server-db';
import { requireAdmin } from '../require-admin';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const PER_PAGE = 50;

export default async function AdminShares({ searchParams }: Props) {
  await requireAdmin();
  const page = Math.max(1, Math.floor(Number((await searchParams).page) || 1));
  const list = listShares(await readDb(), PER_PAGE, (page - 1) * PER_PAGE);
  if (!list) return <p className="muted">這個資料庫還沒有 shares 表：用同一個 DB_PATH 跑一次 npm run worker -- migrate。</p>;
  return (
    <>
      <h1>分享的回答</h1>
      <p className="muted">
        聽眾按「分享」公開的問答，目前 {list.live} 頁公開中。會一直留著，直到分享的人取消或你下架；下架後內容立刻清空，同一個回答不能再分享。
      </p>
      {list.items.length === 0 ? (
        <p className="muted">沒有分享頁。</p>
      ) : (
        <ul className="admin-asks">
          {list.items.map((s) => (
            <li key={s.code}>
              <div className="admin-ask-meta">
                <span className="muted">{taipeiTime(s.createdAt)}</span>
                {s.user && <span className="mono muted">{s.user}</span>}
                {s.askId !== null && <Link href={`/admin/asks/${s.askId}`}>問答 #{s.askId}</Link>}
                {s.removedAt ? <span className="pill flat">{s.removedBy === 'admin' ? '已下架' : '分享的人取消了'}</span> : <TakeDown code={s.code} />}
              </div>
              {s.removedAt ? (
                <span className="muted">（內容已清空）</span>
              ) : (
                <Link className="admin-ask-q" href={`/a/${s.code}`} target="_blank" prefetch={false}>
                  {s.question}
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
      {(page > 1 || list.more) && (
        <p className="admin-report-more">
          {page > 1 && <Link href={`/admin/shares?page=${page - 1}`}>← 上一頁</Link>}
          <span className="muted">第 {page} 頁</span>
          {list.more && <Link href={`/admin/shares?page=${page + 1}`}>下一頁 →</Link>}
        </p>
      )}
    </>
  );
}
