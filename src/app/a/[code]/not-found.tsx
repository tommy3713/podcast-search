import Link from 'next/link';

export default function SharedNotFound() {
  return (
    <div className="card placeholder">
      <h2 className="display" style={{ margin: 0 }}>這個分享頁不在了</h2>
      <p className="muted" style={{ margin: 0 }}>可能是分享的人取消了，或網址不完整。你可以自己問一次。</p>
      <Link className="btn" href="/ask" style={{ justifySelf: 'start' }}>
        問 AI
      </Link>
    </div>
  );
}
