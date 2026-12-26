import type { ReactNode } from 'react';
import { citedOrder, episodeLabel, labelBlocks, parseAnswer } from '../ask/render.ts';
import type { Share } from '../ask/share.ts';
import { formatTimestamp } from '../summary.ts';
import { drawable, drawPng, OG_SIZE, textWidth } from './episode-image.tsx';

// A shared answer's two images, from the shared copy only: `wide` for link previews
// (/a/<code>/opengraph-image) and `tall` to post (/a/<code>/image). Same fonts and drawing as
// the episodes' (episode-image.tsx): text is measured and cut here, never by satori.
export type ShareShape = 'wide' | 'tall';
// Sizes in px; units: about how many CJK characters fit on a line at that size; room: the
// height left for the answer under a question of `lines` lines
const SHAPES = {
  wide: { size: OG_SIZE, pad: '48px 72px 40px 84px', question: { font: 46, units: 22, lines: 2 }, body: { font: 28, units: 36, gap: 8, room: 256 }, sources: 0 },
  tall: { size: { width: 1080, height: 1350 }, pad: '64px 68px 52px 80px', question: { font: 54, units: 17, lines: 4 }, body: { font: 33, units: 27.5, gap: 14, room: 620 }, sources: 6 },
} as const;

export type Line = { label: string; text: string; li: boolean };

const LINE_HEIGHT = 1.45;
const QUESTION_LINE_HEIGHT = 1.35;
const LABEL_SCALE = 0.8;

// How many rows text takes at `units` a row: CJK breaks anywhere, a Latin word moves to the
// next row whole (one longer than a row is broken)
export function rowsOf(text: string, units: number): number {
  let rows = 1;
  let used = 0;
  for (const t of text.match(/[!-~]+|[^!-~]/gu) ?? []) {
    const w = textWidth(t);
    if (used + w <= units) used += w;
    else if (t === ' ') continue; // hangs at the end of its row
    else {
      rows += (used > 0 ? 1 : 0) + Math.ceil(w / units) - 1;
      used = w > units ? w % units : w;
    }
  }
  return rows;
}

// Text cut to `max` rows, with … where it was cut
export function fitRows(text: string, units: number, max: number): string {
  if (rowsOf(text, units) <= max) return text;
  const chars = [...text];
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (rowsOf(`${chars.slice(0, mid).join('')}…`, units) <= max) lo = mid;
    else hi = mid - 1;
  }
  return `${chars.slice(0, lo).join('').trimEnd()}…`;
}

// As many of the answer's lines as fit in `room` px: each takes its label's row, its text's
// rows and the gap before it; the one that runs out of room is cut with …, and so is the last
// one shown when others follow
export function fitLines(lines: Line[], b: { font: number; units: number; gap: number }, room: number): { lines: Line[]; cut: boolean } {
  const row = b.font * LINE_HEIGHT;
  const out: Line[] = [];
  let left = room;
  for (const l of lines) {
    const rows = Math.floor((left - (out.length ? b.gap : 0) - (l.label ? row * LABEL_SCALE : 0)) / row);
    if (rows < 1) break;
    const need = rowsOf(l.text, b.units);
    if (need > rows) {
      out.push({ ...l, text: fitRows(l.text, b.units, rows) });
      return { lines: out, cut: true };
    }
    left -= (out.length ? b.gap : 0) + (l.label ? row * LABEL_SCALE : 0) + need * row;
    out.push(l);
  }
  const cut = out.length < lines.length;
  if (cut && out.length) out[out.length - 1] = { ...out.at(-1)!, text: `${out.at(-1)!.text.replace(/[。，、；：]$/, '')}…` };
  return { lines: out, cut };
}

export function shareLines(share: Share): { lines: Line[]; sources: string[] } {
  const epOf = new Map(Object.values(share.sources).map((s) => [s.n, s.ep]));
  const blocks = labelBlocks(parseAnswer(share.answer, new Set(epOf.keys())), epOf);
  const lines = blocks
    .map((b) => ({
      label: b.eps.length ? episodeLabel(b.eps) : '',
      text: drawable(b.parts.map((p) => (p.kind === 'cite' ? '' : p.text)).join('')),
      li: b.kind === 'li',
    }))
    .filter((l) => l.text);
  const sources = [...new Set(citedOrder(blocks).map((n) => share.sources[n]!).map((s) => `EP${s.ep} ${formatTimestamp(s.t)}`))];
  return { lines, sources };
}

const INK = '#1d2733';
const MUTED = '#5f6b7a';
const SLATE = '#537395';
const TEAL = '#2f8f73';
const DISCLAIMER = 'AI 根據逐字稿產生，可能有誤；不是投資建議';

// Not a fragment: satori lays one out as a box of its own, without the row's gap
const row = (children: ReactNode[], style: object = {}) => <div style={{ display: 'flex', alignItems: 'center', ...style }}>{children}</div>;

function draw(share: Share, shape: ShareShape): Promise<ArrayBuffer> {
  const s = SHAPES[shape];
  const tall = shape === 'tall';
  // Characters the fonts lack are left out, which can be all of it (한국어, 😂)
  const question = fitRows(drawable(share.question) || '聽眾問的一題', s.question.units, s.question.lines);
  // A short question leaves its lines to the answer
  const spare = s.question.lines - rowsOf(question, s.question.units);
  const { lines, sources } = shareLines(share);
  const body = fitLines(lines, s.body, s.body.room + spare * s.question.font * QUESTION_LINE_HEIGHT);
  const shown = sources.slice(0, s.sources);
  const more = sources.length > shown.length ? `等 ${sources.length} 處` : '';
  const rest = body.cut ? '節錄，完整回答在網站' : '';
  const node = (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#f6f8fb', fontFamily: 'Sans', color: INK, position: 'relative' }}>
      <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 14, background: `linear-gradient(180deg, ${SLATE}, #6ad7b4)` }} />
      <div style={{ display: 'flex', flexDirection: 'column', padding: s.pad, height: '100%' }}>
        {row(
          [
            <div key="ai" style={{ display: 'flex', background: 'rgba(106, 215, 180, 0.22)', color: TEAL, borderRadius: 999, padding: '4px 16px' }}>AI 回答</div>,
            <div key="show" style={{ display: 'flex', color: MUTED }}>股癌 Gooaye 節目內容</div>,
          ],
          { gap: 14, fontSize: tall ? 26 : 22 },
        )}
        <div style={{ display: 'block', marginTop: tall ? 28 : 18, fontFamily: 'Serif', fontSize: s.question.font, lineHeight: QUESTION_LINE_HEIGHT, maxHeight: Math.ceil(s.question.font * QUESTION_LINE_HEIGHT * s.question.lines), overflow: 'hidden', wordBreak: 'break-word' }}>
          {question}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: s.body.gap, marginTop: tall ? 28 : 16, flex: 1, minHeight: 0, overflow: 'hidden', fontSize: s.body.font, lineHeight: LINE_HEIGHT, color: '#2b3644' }}>
          {body.lines.map((l, i) => (
            <div key={i} style={{ display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
              {l.label && <div style={{ display: 'flex', color: TEAL, fontSize: Math.round(s.body.font * LABEL_SCALE) }}>{l.label}</div>}
              <div style={{ display: 'block', wordBreak: 'break-word' }}>{l.text}</div>
            </div>
          ))}
        </div>
        {tall &&
          row(
            [...shown, more].filter(Boolean).map((x) => (
              <div key={x} style={{ display: 'flex', border: '2px solid #d7dee7', background: '#ffffff', borderRadius: 10, padding: '3px 12px', color: '#2b3644' }}>
                {x}
              </div>
            )),
            { flexWrap: 'wrap', gap: 10, marginTop: 20, fontSize: 24 },
          )}
        {row(
          [
            <div key="site" style={{ display: 'flex', fontSize: tall ? 32 : 28, color: SLATE }}>gooaye-notes.com</div>,
            <div key="fan" style={{ display: 'flex' }}>非官方粉絲網站</div>,
            <div key="rest" style={{ display: 'flex', marginLeft: 'auto' }}>{rest}</div>,
          ],
          { gap: 14, marginTop: tall ? 24 : 14, color: MUTED, fontSize: 22 },
        )}
        <div style={{ display: 'flex', marginTop: 6, color: MUTED, fontSize: 20 }}>{DISCLAIMER}</div>
      </div>
    </div>
  );
  const sans = ['AI 回答股癌 Gooaye 節目內容', ...body.lines.flatMap((l) => [l.label, l.text]), ...shown, more, 'gooaye-notes.com非官方粉絲網站', rest, DISCLAIMER];
  return drawPng(node, s.size, [question], sans);
}

// Drawn once while they are asked for, like the episodes'. A cancelled share's stays in
// memory until pushed out, but no route reads it without finding the share live first.
const CACHE_MAX = 40;
const cache = new Map<string, Promise<ArrayBuffer>>();
export function shareImage(share: Share, shape: ShareShape): Promise<ArrayBuffer> {
  const key = `${share.code} ${shape}`;
  const drawing = cache.get(key) ?? draw(share, shape);
  cache.delete(key);
  cache.set(key, drawing);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  drawing.catch(() => {
    if (cache.get(key) === drawing) cache.delete(key);
  });
  return drawing;
}

// private: a cancelled share is gone from here at once, so no shared cache (Cloudflare) may
// keep its image; a browser that saw it may for five minutes
export async function shareImageResponse(share: Share, shape: ShareShape): Promise<Response> {
  try {
    return new Response(await shareImage(share, shape), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=300', 'X-Robots-Tag': 'noindex' } });
  } catch (err) {
    console.error(`share image for /a/${share.code}:`, err);
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
