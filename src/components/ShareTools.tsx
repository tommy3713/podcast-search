'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';

type Image = { url: string; name: string };

// Saves an image: on a phone through the share sheet, which can put it in the photo library or
// straight into an app (a download lands in Files), elsewhere as a download
function useSaveImage({ url, name }: Image) {
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const image = useRef<File | null>(null);
  useEffect(() => setCanShare(typeof navigator.share === 'function' && window.matchMedia('(pointer: coarse)').matches), []);

  async function save() {
    setNote(null);
    setBusy(true);
    try {
      if (!image.current) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(String(res.status));
        image.current = new File([await res.blob()], name, { type: 'image/png' });
      }
      const file = image.current;
      if (canShare && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(file);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      }
    } catch (err) {
      const kind = err instanceof Error ? err.name : '';
      // The press had run out by the time the image was drawn; it is here now
      if (kind === 'NotAllowedError') setNote('圖片好了，再按一次「存圖片」。');
      else if (kind !== 'AbortError') setNote('圖片拿不到，請再試一次。');
    } finally {
      setBusy(false);
    }
  }
  return { save, busy, note, setNote, canShare };
}

const Note = ({ children }: { children: string | null }) =>
  children && (
    <p className="fine" role="status">
      {children}
    </p>
  );

// Copy the page's link, save its image, the system's share sheet
export function ShareTools({ path, image, children }: { path: string; image: Image; children?: ReactNode }) {
  const { save, busy, note, setNote, canShare } = useSaveImage(image);
  const url = () => `${window.location.origin}${path}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url());
      setNote('連結複製好了。');
    } catch {
      setNote(`複製不了，請自己複製：${url()}`);
    }
  }

  return (
    <>
      <div className="share-tools">
        <button type="button" className="btn primary" onClick={copy}>
          複製連結
        </button>
        <button type="button" className="btn" disabled={busy} onClick={save}>
          {busy ? '準備圖片…' : '存圖片'}
        </button>
        {canShare && (
          <button type="button" className="btn" onClick={() => navigator.share({ url: url() }).catch(() => {})}>
            分享到…
          </button>
        )}
        {children}
      </div>
      <Note>{note}</Note>
    </>
  );
}

// 存圖片 alone, for one card of a page. `of`: what it is an image of, for screen readers
export function SaveImage({ image, of }: { image: Image; of: string }) {
  const { save, busy, note } = useSaveImage(image);
  return (
    <div className="save-image">
      <button type="button" className="btn" disabled={busy} onClick={save}>
        {busy ? '準備圖片…' : '存圖片'}
        <span className="sr-only">：{of}</span>
      </button>
      <Note>{note}</Note>
    </div>
  );
}
