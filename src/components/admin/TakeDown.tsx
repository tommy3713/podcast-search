'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

// Takes a shared answer down, on a second press: its words are gone for good
export function TakeDown({ code }: { code: string }) {
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/shares', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
      if (!res.ok) setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `失敗（${res.status}）`);
      router.refresh();
    } catch {
      setError('失敗，請檢查連線再試一次。');
    } finally {
      setBusy(false);
      setSure(false);
    }
  }
  return (
    <>
      {sure ? (
        <>
          <button type="button" className="btn primary" disabled={busy} onClick={go}>
            確定下架
          </button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setSure(false)}>
            不要
          </button>
        </>
      ) : (
        <button type="button" className="btn" onClick={() => setSure(true)}>
          下架
        </button>
      )}
      {error && <span className="report-error">{error}</span>}
    </>
  );
}
