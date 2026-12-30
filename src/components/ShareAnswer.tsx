'use client';

import { useEffect, useState } from 'react';
import { ShareTools } from '@/components/ShareTools';

export type ShareRef = { code: string; key: string };

// The keys of what this browser shared, so the shared page itself offers 取消分享 here and
// nowhere else; on this device only
const KEYS = 'gooaye.shares';
const MAX_KEYS = 200;
function readKeys(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(KEYS) ?? '{}');
    return v && typeof v === 'object' ? (v as Record<string, string>) : {};
  } catch {
    return {};
  }
}
function writeKeys(change: (keys: Record<string, string>) => void): void {
  try {
    const keys = readKeys();
    change(keys);
    localStorage.setItem(KEYS, JSON.stringify(Object.fromEntries(Object.entries(keys).slice(-MAX_KEYS))));
  } catch {
    // Storage blocked: pressing 分享 on the answer again gives the key back
  }
}

async function send(method: 'POST' | 'DELETE', body: object): Promise<{ status: number; data: Partial<ShareRef> & { error?: string } }> {
  try {
    const res = await fetch('/api/share', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  } catch {
    return { status: 0, data: { error: '連線中斷，請再試一次。' } };
  }
}

const toolsOf = (code: string) => ({ path: `/a/${code}`, image: { url: `/a/${code}/image`, name: `gooaye-${code}.png` } });

// 分享 under one's own answer: says what becomes public, makes the page on the second press,
// then offers its link and image
export function ShareAnswer({ logId, share, onShare }: { logId: number; share?: ShareRef; onShare: (s: ShareRef | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function make() {
    setBusy(true);
    setNote(null);
    const { status, data } = await send('POST', { id: logId });
    setBusy(false);
    if (status !== 200 || !data.code || !data.key) return setNote(data.error ?? '沒有成功，請再試一次。');
    const made = { code: data.code, key: data.key };
    writeKeys((k) => {
      delete k[made.code];
      k[made.code] = made.key;
    });
    onShare(made);
  }

  return (
    <div className="share">
      <div>
        <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 15V3M7.5 7 12 3l4.5 4M5 12v8h14v-8" />
          </svg>
          {share ? '已分享' : '分享'}
        </button>
      </div>
      {open && (
        <div className="card share-panel">
          {share ? (
            <>
              <a className="share-url mono" href={`/a/${share.code}`} target="_blank">
                {window.location.host}/a/{share.code}
              </a>
              <ShareTools {...toolsOf(share.code)}>
                <CancelShare
                  share={share}
                  onGone={() => {
                    onShare(undefined);
                    setNote('已取消，分享頁打不開了。');
                  }}
                />
              </ShareTools>
            </>
          ) : (
            <>
              <p>
                會做成一個公開頁面，有連結的人都看得到這個<b>問題</b>、<b>回答</b>和<b>出處</b>。不會顯示你的名字或帳號；問題裡有不想公開的內容就不要分享。頁面會一直留著，你可以隨時取消。
              </p>
              <div>
                <button type="button" className="btn primary" disabled={busy} onClick={make}>
                  {busy ? '製作中…' : '公開並取得連結'}
                </button>
              </div>
            </>
          )}
          {note && (
            <p className="fine" role="status">
              {note}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function CancelShare({ share, onGone }: { share: ShareRef; onGone: () => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function cancel() {
    setBusy(true);
    setError(null);
    const { status, data } = await send('DELETE', share);
    setBusy(false);
    // 404: cancelled elsewhere, or taken down
    if (status !== 200 && status !== 404) return setError(data.error ?? '沒有取消成功，請再試一次。');
    writeKeys((k) => delete k[share.code]);
    onGone();
  }
  if (!sure) {
    return (
      <button type="button" className="btn ghost" onClick={() => setSure(true)}>
        取消分享
      </button>
    );
  }
  return (
    <>
      <button type="button" className="btn" disabled={busy} onClick={cancel}>
        確定取消，刪掉這一頁
      </button>
      <button type="button" className="btn ghost" disabled={busy} onClick={() => setSure(false)}>
        留著
      </button>
      {error && <span className="rate-error">{error}</span>}
    </>
  );
}

// The tools on the shared page: anyone may pass it on, and the browser that shared it can cancel
export function SharedPageTools({ code }: { code: string }) {
  const [key, setKey] = useState<string | null>(null);
  useEffect(() => {
    const k = readKeys()[code];
    setKey(typeof k === 'string' ? k : null);
  }, [code]);
  return (
    <div className="share">
      <ShareTools {...toolsOf(code)}>{key && <CancelShare share={{ code, key }} onGone={() => window.location.reload()} />}</ShareTools>
    </div>
  );
}
