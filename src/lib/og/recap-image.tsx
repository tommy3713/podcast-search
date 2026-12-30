import type { Recap, RecapCard } from '../recap.ts';
import { drawable, drawPng, fit, OG_SIZE, textWidth } from './episode-image.tsx';

// The year in review's images: each card as a portrait to post (/2026/image/<card>), and the
// first one's number with the year's top topics for link previews (/2026/opengraph-image).
// Drawn like the episodes' (same fonts, text cut here and never by satori), on the logo's slate.
const TALL = { width: 1080, height: 1350 };
const BG = 'linear-gradient(160deg, #22394f, #14202c)';
const INK = '#f3f7fa';
const SOFT = '#a9bccd';
const TEAL = '#6ad7b4';
const SITE = 'gooaye-notes.com/2026';
const FAN = '非官方粉絲網站';
const BRAND = '股癌 Gooaye';

const yearLabel = (title: string) => `股癌 2026 年度回顧｜${title}`;

function tall(card: RecapCard) {
  const max = Math.max(1, ...card.rows.map((r) => r.value ?? 0));
  // Rows share the height: few are large, eight still fit
  const many = card.rows.length > 5;
  const font = many ? 33 : card.rows.length > 3 ? 40 : 48;
  const rows = card.rows.map((r) => ({ ...r, name: fit(drawable(r.name), 880 / font - textWidth(r.shown)), quote: r.quote ? fit(drawable(`「${r.quote}」`), 30) : '' }));
  const lead = drawable(card.lead);
  const label = yearLabel(card.title);
  const node = (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: BG, fontFamily: 'Sans', color: INK, padding: '72px 76px 60px' }}>
      <div style={{ display: 'flex', fontSize: 34, color: TEAL }}>{label}</div>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 20, marginTop: 24 }}>
        <div style={{ display: 'flex', fontFamily: 'Serif', fontSize: many ? 170 : 210, lineHeight: 1.1 }}>{card.big.value}</div>
        <div style={{ display: 'flex', fontFamily: 'Serif', fontSize: 64 }}>{card.big.unit}</div>
      </div>
      <div style={{ display: 'block', marginTop: 12, fontSize: 38, lineHeight: 1.45, color: SOFT }}>{lead}</div>
      <div style={{ display: 'flex', flexDirection: 'column', flex: 1, justifyContent: 'center', gap: many ? 17 : card.rows.length > 3 ? 30 : 56 }}>
        {rows.map((r) => (
          <div key={r.name} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: font, lineHeight: 1.3 }}>
              <div style={{ display: 'flex' }}>{r.name}</div>
              <div style={{ display: 'flex', color: TEAL }}>{r.shown}</div>
            </div>
            {r.quote && <div style={{ display: 'flex', fontSize: 29, color: SOFT }}>{r.quote}</div>}
            {r.value !== null && <div style={{ display: 'flex', width: `${Math.max(2, (r.value / max) * 100)}%`, height: 12, borderRadius: 6, background: TEAL }} />}
          </div>
        ))}
      </div>
      {card.note && <div style={{ display: 'flex', fontSize: 25, color: SOFT, marginBottom: 20 }}>{card.note}</div>}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: '2px solid rgba(169, 188, 205, 0.3)', paddingTop: 26 }}>
        <div style={{ display: 'flex', fontSize: 34 }}>{SITE}</div>
        <div style={{ display: 'flex', fontSize: 25, color: SOFT }}>{FAN}</div>
      </div>
    </div>
  );
  return drawPng(node, TALL, [card.big.value, card.big.unit], [label, lead, ...rows.flatMap((r) => [r.name, r.shown, r.quote]), card.note ?? '', SITE, FAN]);
}

function wide(recap: Recap) {
  const topics = recap.cards.find((c) => c.id === 'topics')?.rows.slice(0, 3) ?? [];
  const title = '2026 年度回顧';
  const facts = [`${recap.episodes.length} 集`, ...recap.cards.filter((c) => c.id === 'overview').map((c) => `${c.big.value} ${c.big.unit}`)];
  const tops = topics.map((r) => `${fit(drawable(r.name), 12)} ${r.shown}`);
  const node = (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: BG, fontFamily: 'Sans', color: INK, padding: '64px 76px 52px' }}>
      <div style={{ display: 'flex', fontSize: 34, color: TEAL }}>{BRAND}</div>
      <div style={{ display: 'flex', fontFamily: 'Serif', fontSize: 124, lineHeight: 1.25, marginTop: 10 }}>{title}</div>
      <div style={{ display: 'flex', gap: 36, fontSize: 48, marginTop: 14 }}>
        {facts.map((f) => (
          <div key={f} style={{ display: 'flex' }}>{f}</div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 40, fontSize: 32, color: SOFT, marginTop: 28 }}>
        {tops.map((t) => (
          <div key={t} style={{ display: 'flex' }}>{t}</div>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 'auto', fontSize: 30 }}>
        <div style={{ display: 'flex' }}>{SITE}</div>
        <div style={{ display: 'flex', fontSize: 25, color: SOFT }}>{FAN}</div>
      </div>
    </div>
  );
  return drawPng(node, OG_SIZE, [title], [BRAND, ...facts, ...tops, SITE, FAN]);
}

// Kept, the drawing itself while under way, until the recap changes
let cached: { version: string; images: Map<string, Promise<ArrayBuffer>> } | undefined;

// `id`: a card's, or `wide`. null: no such card.
export function recapImage(recap: Recap, id: string): Promise<ArrayBuffer> | null {
  const card = recap.cards.find((c) => c.id === id);
  if (!card && id !== 'wide') return null;
  if (cached?.version !== recap.version) cached = { version: recap.version, images: new Map() };
  const { images } = cached;
  let drawing = images.get(id);
  if (!drawing) {
    images.set(id, (drawing = card ? tall(card) : wide(recap)));
    // A failure isn't kept: the next request draws again
    drawing.catch(() => images.delete(id));
  }
  return drawing;
}

export async function recapImageResponse(recap: Recap | null, id: string): Promise<Response> {
  const drawing = recap && recapImage(recap, id);
  if (!drawing) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  try {
    // An hour: a new episode, or a corrected one, changes the numbers beside it on the page
    return new Response(await drawing, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' } });
  } catch (err) {
    console.error(`recap image ${id}:`, err);
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
