import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { Recap, RecapCard, RecapRow } from '../recap.ts';
import { drawable, drawPng, OG_SIZE, textWidth } from './episode-image.tsx';

// The year in review's posters (1080×1350, /2026/image/<card>) and its link preview. Each card
// has its own colours and the layout of the thing it is about: the running story on a tennis
// court, games on a handheld's screen, music on a record, places on a departures board, food on
// a plate, sponsors on a till receipt. Drawn by drawPng like the other images: text is measured
// and cut here, never by satori.
const W = 1080;
const H = 1350;
const PAD = 64;
const BRAND = '股癌 2026 年度回顧';
const SITE = 'gooaye-notes.com/2026';
const FAN = '非官方粉絲網站';

// Text cut to `px` wide at a font size
function cut(text: string, size: number, px: number): string {
  const s = drawable(text);
  if (textWidth(s) * size <= px) return s;
  const chars = [...s];
  while (chars.length && (textWidth(chars.join('')) + 1) * size > px) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}
// The largest size up to `max` that fits a text in `px`
const sizeFor = (text: string, max: number, px: number) => Math.min(max, Math.floor(px / Math.max(1, textWidth(text))));

const at = (left: number, top: number, more: CSSProperties = {}): CSSProperties => ({ position: 'absolute', left, top, display: 'flex', ...more });

// The fonts stop at a medium sans; a stroke in the text's own colour makes it bold (any
// thicker and 癌 or 顧 fills in)
function Heavy({ size, color, children, style }: { size: number; color: string; children: ReactNode; style?: CSSProperties }) {
  return (
    <div style={{ display: 'flex', fontSize: size, lineHeight: 1.15, color, WebkitTextStrokeWidth: size * 0.026, WebkitTextStrokeColor: color, whiteSpace: 'nowrap', ...style }}>{children}</div>
  );
}

const Svg = ({ children, w = W, h = H }: { children: ReactNode; w?: number; h?: number }) => (
  <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ position: 'absolute', left: 0, top: 0 }}>
    {children}
  </svg>
);

function Poster({ bg, ink, children }: { bg: string; ink: string; children: ReactNode }) {
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', overflow: 'hidden', background: bg, color: ink, fontFamily: 'Sans' }}>
      {children}
      <div style={at(PAD, H - 82, { right: PAD, justifyContent: 'space-between', alignItems: 'baseline', fontSize: 27 })}>
        <Heavy size={29} color={ink}>{BRAND}</Heavy>
        <div style={{ display: 'flex' }}>{`${SITE}　${FAN}`}</div>
      </div>
    </div>
  );
}

const points = (list: [number, number][]) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

// Hours: a dial with a ray per episode, the longer the episode the longer the ray
function overview(card: RecapCard, recap: Recap) {
  const ink = '#ffffff';
  const [cx, cy] = [540, 520];
  const mins = recap.episodes.map((e) => e.minutes).filter((m) => m > 0);
  const [lo, hi] = [Math.min(...mins), Math.max(...mins)];
  const col = (W - 2 * PAD) / card.rows.length;
  return (
    <Poster bg="#f0412a" ink={ink}>
      <Svg>
        {mins.map((m, i) => {
          const a = (i / mins.length) * 2 * Math.PI - Math.PI / 2;
          const r = 385 + (hi > lo ? (m - lo) / (hi - lo) : 0.5) * 95;
          return <line key={i} x1={cx + 330 * Math.cos(a)} y1={cy + 330 * Math.sin(a)} x2={cx + r * Math.cos(a)} y2={cy + r * Math.sin(a)} stroke="#ffd9a8" strokeWidth={11} strokeLinecap="round" />;
        })}
      </Svg>
      <div style={at(0, cy - 230, { width: W, flexDirection: 'column', alignItems: 'center' })}>
        <Heavy size={sizeFor(card.big.value, 330, 560)} color={ink} style={{ lineHeight: 1 }}>{card.big.value}</Heavy>
        <Heavy size={76} color={ink}>{card.big.unit}</Heavy>
      </div>
      <div style={at(0, 1012, { width: W, justifyContent: 'center', fontSize: 38 })}>{cut(card.lead, 38, 950)}</div>
      {card.rows.map((r, i) => (
        <div key={r.name} style={at(PAD + i * col, 1108, { width: col, flexDirection: 'column', alignItems: 'center', gap: 4 })}>
          <div style={{ display: 'flex', fontSize: 28, color: '#ffd9a8' }}>{r.name}</div>
          <Heavy size={sizeFor(r.shown, 38, col - 16)} color={ink}>{r.shown}</Heavy>
        </div>
      ))}
    </Poster>
  );
}

// The story: a court seen from above, its lines between the moments
function journey(card: RecapCard) {
  const top = 372;
  const step = (1180 - top) / card.rows.length;
  const [bx, by] = [905, 190];
  return (
    <Poster bg="#2458c6" ink="#ffffff">
      <Svg>
        {card.rows.map((r, i) => (
          <line key={r.name} x1={PAD} x2={W - PAD} y1={top + i * step} y2={top + i * step} stroke="#ffffff" strokeWidth={7} />
        ))}
        <path d={`M${PAD} ${top} V1180 H${W - PAD} V${top} M250 ${top} V1180`} stroke="#ffffff" strokeWidth={7} fill="none" />
        <circle cx={bx} cy={by} r={225} fill="#dcf53c" />
        <path d={`M${bx - 190} ${by - 120} Q${bx - 10} ${by} ${bx - 120} ${by + 190} M${bx + 90} ${by - 206} Q${bx + 40} ${by + 20} ${bx + 218} ${by + 55}`} stroke="#ffffff" strokeWidth={14} fill="none" />
      </Svg>
      <Heavy size={104} color="#ffffff" style={at(PAD, 88)}>從網球拍</Heavy>
      <Heavy size={104} color="#ffffff" style={at(PAD, 214)}>跑到半馬</Heavy>
      {card.rows.map((r, i) => (
        <div key={r.name} style={at(PAD, top + i * step, { width: W - 2 * PAD, height: step, alignItems: 'center' })}>
          <Heavy size={44} color="#dcf53c" style={{ width: 186, justifyContent: 'center' }}>{r.shown}</Heavy>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingLeft: 34 }}>
            <Heavy size={48} color="#ffffff">{cut(r.name, 48, 690)}</Heavy>
            {r.quote && <div style={{ display: 'flex', fontSize: 31 }}>{cut(`「${r.quote}」`, 31, 700)}</div>}
          </div>
        </div>
      ))}
      {card.note && <div style={at(PAD, 1199, { fontSize: 26 })}>{card.note}</div>}
    </Poster>
  );
}

// The ranking as type: the more episodes, the larger the name
function topics(card: RecapCard) {
  const ink = '#141414';
  const [first, second, ...rest] = card.rows as [RecapRow, RecapRow | undefined, ...RecapRow[]];
  const room = W - 2 * PAD;
  const big = sizeFor(first.name, 410, room);
  const nextSize = second ? sizeFor(second.name, 150, room - 150) : 0;
  return (
    <Poster bg="#ffd21f" ink={ink}>
      <div style={at(PAD, 64, { fontSize: 40 })}>除了股票，2026 最常聊</div>
      <div style={at(PAD - 6, 116, { flexDirection: 'column', width: room + 12 })}>
        <Heavy size={big} color={ink} style={{ lineHeight: 1.1 }}>{cut(first.name, big, room + 6)}</Heavy>
        <Heavy size={92} color="#e0301e">{first.shown}</Heavy>
        {second && (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 22, marginTop: 26 }}>
            <Heavy size={nextSize} color={ink}>{cut(second.name, nextSize, room - 144)}</Heavy>
            <Heavy size={52} color="#e0301e">{second.shown}</Heavy>
          </div>
        )}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '20px 40px', marginTop: 40 }}>
          {rest.map((r) => (
            <div key={r.name} style={{ display: 'flex', alignItems: 'baseline', gap: 12 }}>
              <Heavy size={68} color={ink}>{cut(r.name, 68, 640)}</Heavy>
              <Heavy size={36} color="#e0301e">{r.shown}</Heavy>
            </div>
          ))}
        </div>
      </div>
    </Poster>
  );
}

// On a handheld's green screen, a block per episode
const SPRITE = ['..#.....#..', '...#...#...', '..#######..', '.##.###.##.', '###########', '#.#######.#', '#.#.....#.#', '...##.##...'];
function games(card: RecapCard) {
  const ink = '#10300f';
  const max = Math.max(1, ...card.rows.map((r) => r.value ?? 0));
  const cell = Math.min(50, Math.floor((W - 2 * PAD) / max));
  const step = Math.min(205, 830 / card.rows.length);
  return (
    <Poster bg="#a5c417" ink={ink}>
      <Svg>
        {SPRITE.flatMap((line, y) => [...line].map((ch, x) => ch === '#' && <rect key={`${x} ${y}`} x={W - PAD - 11 * 30 + x * 30} y={84 + y * 30} width={30.5} height={30.5} fill={ink} />))}
        {card.rows.flatMap((r, i) => Array.from({ length: r.value ?? 0 }, (_, k) => <rect key={`${i} ${k}`} x={PAD + k * cell} y={502 + i * step} width={cell - 6} height={42} fill={ink} />))}
      </Svg>
      <Heavy size={200} color={ink} style={at(PAD, 62, { lineHeight: 1 })}>{card.big.value}</Heavy>
      <Heavy size={58} color={ink} style={at(PAD, 282)}>{`${card.big.unit}聊到電玩`}</Heavy>
      {card.rows.map((r, i) => (
        <div key={r.name} style={at(PAD, 430 + i * step, { width: W - 2 * PAD, justifyContent: 'space-between' })}>
          <Heavy size={48} color={ink}>{cut(r.name, 48, 780)}</Heavy>
          <Heavy size={48} color={ink}>{r.shown}</Heavy>
        </div>
      ))}
    </Poster>
  );
}

// A record, with the ranking as its track list
function media(card: RecapCard) {
  const ink = '#1a1016';
  const [cx, cy] = [540, 300];
  const step = 340 / Math.max(4, card.rows.length);
  return (
    <Poster bg="#ff9ac4" ink={ink}>
      <Svg>
        <circle cx={cx} cy={cy} r={500} fill={ink} />
        {[470, 440, 410, 380, 350, 320, 290, 260].map((r) => <circle key={r} cx={cx} cy={cy} r={r} fill="none" stroke="#4a3a44" strokeWidth={3} />)}
        <path d={`M${cx} ${cy} L${cx + 330} ${cy + 372} A497 497 0 0 0 ${cx + 440} ${cy + 230} Z`} fill="#ffffff" opacity={0.13} />
        <circle cx={cx} cy={cy} r={220} fill="#ff5a1f" />
      </Svg>
      <div style={at(0, cy - 128, { width: W, flexDirection: 'column', alignItems: 'center' })}>
        <Heavy size={150} color="#ffffff" style={{ lineHeight: 1 }}>{card.big.value}</Heavy>
        <Heavy size={36} color="#ffffff" style={{ marginTop: 14 }}>{`${card.big.unit}聊到書影音`}</Heavy>
      </div>
      {card.rows.map((r, i) => (
        <div key={r.name} style={at(PAD, 846 + i * step, { width: W - 2 * PAD, alignItems: 'baseline' })}>
          <Heavy size={34} color="#c2185b" style={{ width: 60 }}>{String(i + 1)}</Heavy>
          <Heavy size={52} color={ink} style={{ flex: 1 }}>{cut(r.name, 52, 720)}</Heavy>
          <Heavy size={42} color={ink}>{r.shown}</Heavy>
        </div>
      ))}
    </Poster>
  );
}

// An airport's split-flap board, a character to a flap
const FLAPS = 7;
function travel(card: RecapCard) {
  const ink = '#ffffff';
  const size = 98;
  const gap = 8;
  const step = 156;
  const flap = (ch: string, key: string, color = ink) => (
    <div key={key} style={{ display: 'flex', position: 'relative', width: size, height: 126, borderRadius: 10, background: '#2b2e36', alignItems: 'center', justifyContent: 'center' }}>
      <Heavy size={66} color={color}>{ch}</Heavy>
      <div style={{ position: 'absolute', left: 0, top: 61, width: size, height: 4, background: '#14161b' }} />
    </div>
  );
  return (
    <Poster bg="#14161b" ink={ink}>
      <div style={at(0, 0, { width: W, height: 330, background: '#ffc400' })} />
      <Svg>
        <g transform="translate(850 165) rotate(45) scale(9.6)">
          <path d="M0 -14 C1.6 -14 2 -11 2 -9 V-4 L13 3.5 V6.5 L2 3 V9 L5.5 12 V14 L0 12.4 L-5.5 14 V12 L-2 9 V3 L-13 6.5 V3.5 L-2 -4 V-9 C-2 -11 -1.6 -14 0 -14 Z" fill="#14161b" />
        </g>
      </Svg>
      <Heavy size={170} color="#14161b" style={at(PAD, 40, { lineHeight: 1 })}>{card.big.value}</Heavy>
      <Heavy size={54} color="#14161b" style={at(PAD, 226)}>{`${card.big.unit}聊到旅遊`}</Heavy>
      {card.rows.map((r, i) => {
        const name = [...drawable(r.name)];
        const shown = name.length > FLAPS ? [...name.slice(0, FLAPS - 1), '…'] : name;
        return (
          <div key={r.name} style={at(PAD, 384 + i * step, { gap })}>
            {Array.from({ length: FLAPS }, (_, k) => flap(shown[k] ?? '', `n${k}`))}
            {[...String(r.value ?? 0).padStart(2, ' ')].map((ch, k) => flap(ch.trim(), `v${k}`, '#ffc400'))}
          </div>
        );
      })}
      <div style={at(PAD + 7 * (size + gap), 1170, { width: 2 * size + gap, justifyContent: 'center', fontSize: 28 })}>集數</div>
    </Poster>
  );
}

// A plate on a checked tablecloth
function food(card: RecapCard) {
  const ink = '#2a1512';
  const sq = 90;
  const stripes = Array.from({ length: Math.ceil(H / sq / 2) }, (_, i) => i * 2 * sq);
  return (
    <Poster bg="#fff6ee" ink={ink}>
      <Svg>
        {stripes.map((v) => <rect key={`v${v}`} x={v} y={0} width={sq} height={H} fill="#e02b3c" opacity={0.55} />)}
        {stripes.map((v) => <rect key={`h${v}`} x={0} y={v} width={W} height={sq} fill="#e02b3c" opacity={0.55} />)}
        <circle cx={540} cy={626} r={516} fill="#7a0f1a" opacity={0.25} />
        <circle cx={540} cy={610} r={510} fill="#ffffff" />
        <circle cx={540} cy={610} r={400} fill="none" stroke="#e6dcd3" strokeWidth={5} />
        <rect x={0} y={H - 112} width={W} height={112} fill="#fff6ee" />
      </Svg>
      <div style={at(0, 278, { width: W, flexDirection: 'column', alignItems: 'center' })}>
        <Heavy size={190} color="#e02b3c" style={{ lineHeight: 1 }}>{card.big.value}</Heavy>
        <Heavy size={48} color={ink} style={{ marginTop: 14 }}>{`${card.big.unit}聊到吃喝`}</Heavy>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 22, marginTop: 48 }}>
          {card.rows.map((r) => (
            <div key={r.name} style={{ display: 'flex', alignItems: 'baseline', gap: 18 }}>
              <Heavy size={50} color={ink}>{cut(r.name, 50, 520)}</Heavy>
              <Heavy size={36} color="#e02b3c">{r.shown}</Heavy>
            </div>
          ))}
        </div>
      </div>
    </Poster>
  );
}

// A till receipt
function sponsors(card: RecapCard) {
  const ink = '#1b1b1b';
  const [x, w, bottom] = [150, 780, 1190];
  const teeth: [number, number][] = Array.from({ length: 27 }, (_, i) => [x + w - (i * w) / 26, i % 2 ? bottom : bottom - 26]);
  const step = Math.min(98, 420 / card.rows.length);
  const bars = Array.from({ length: 90 }, (_, i) => 3 + ((i * 7 + (i % 5) * 3) % 8));
  let bx = x + 60;
  return (
    <Poster bg="#00a878" ink="#ffffff">
      <Svg>
        <polygon points={points([[x + 14, 74], [x + w + 14, 74], [x + w + 14, bottom - 12], [x + 14, bottom - 12]])} fill="#00664a" opacity={0.45} />
        <polygon points={points([[x, 60], [x + w, 60], ...teeth])} fill="#ffffff" />
        {[330, 862].map((y) => <line key={y} x1={x + 60} x2={x + w - 60} y1={y} y2={y} stroke={ink} strokeWidth={4} strokeDasharray="14 10" />)}
        {bars.map((b, i) => {
          const el = <rect key={i} x={bx} y={1030} width={i % 2 ? 0 : b} height={96} fill={ink} />;
          bx += b + (i % 2 ? 2 : 0);
          return bx < x + w - 60 ? el : null;
        })}
      </Svg>
      <div style={at(x, 112, { width: w, flexDirection: 'column', alignItems: 'center' })}>
        <Heavy size={76} color={ink}>業配明細</Heavy>
        <div style={{ display: 'flex', marginTop: 16, fontSize: 34, color: ink }}>感謝他們陪你聽完廣告</div>
      </div>
      {card.rows.map((r, i) => (
        <div key={r.name} style={at(x + 60, 372 + i * step, { width: w - 120, justifyContent: 'space-between', alignItems: 'baseline' })}>
          <Heavy size={50} color={ink}>{cut(r.name, 50, 490)}</Heavy>
          <Heavy size={50} color={ink}>{r.shown}</Heavy>
        </div>
      ))}
      <div style={at(x + 60, 898, { width: w - 120, justifyContent: 'space-between', alignItems: 'baseline' })}>
        <Heavy size={48} color={ink}>合計</Heavy>
        <Heavy size={76} color="#00855f">{`${card.big.value} ${card.big.unit}`}</Heavy>
      </div>
    </Poster>
  );
}

function wide(recap: Recap) {
  const hours = recap.cards.find((c) => c.id === 'overview')?.big;
  const ink = '#141414';
  const [bx, by] = [1010, 455];
  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', position: 'relative', overflow: 'hidden', background: '#ffd21f', color: ink, fontFamily: 'Sans' }}>
      <Svg w={OG_SIZE.width} h={OG_SIZE.height}>
        <circle cx={1070} cy={70} r={330} fill={ink} />
        {[300, 270, 240, 210, 180].map((r) => <circle key={r} cx={1070} cy={70} r={r} fill="none" stroke="#4b4534" strokeWidth={3} />)}
        <circle cx={1070} cy={70} r={130} fill="#f0412a" />
        <circle cx={bx} cy={by} r={150} fill="#dcf53c" />
        <path d={`M${bx - 126} ${by - 80} Q${bx - 8} ${by} ${bx - 80} ${by + 126} M${bx + 60} ${by - 137} Q${bx + 26} ${by + 14} ${bx + 145} ${by + 38}`} stroke="#ffffff" strokeWidth={10} fill="none" />
      </Svg>
      <Heavy size={136} color={ink} style={at(60, 66)}>股癌 2026</Heavy>
      <Heavy size={136} color={ink} style={at(60, 226)}>年度回顧</Heavy>
      <Heavy size={50} color="#c9200f" style={at(64, 428)}>{`${recap.episodes.length} 集${hours ? `，${hours.value} ${hours.unit}` : ''}`}</Heavy>
      <div style={at(64, 536, { fontSize: 30 })}>{`${SITE}　${FAN}`}</div>
    </div>
  );
}

const POSTERS: Record<string, (card: RecapCard, recap: Recap) => ReactElement> = { overview, journey, topics, games, media, travel, food, sponsors };

// Every string in a drawing, for cutting the font down to its characters. The posters are plain
// elements but for the few components here, which are called to see what they draw.
function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (!node || typeof node !== 'object' || !('props' in node)) return '';
  const el = node as ReactElement<{ children?: ReactNode }>;
  return typeof el.type === 'function' ? textOf((el.type as (p: object) => ReactNode)(el.props)) : textOf(el.props.children);
}

const paint = (node: ReactElement, size: { width: number; height: number }) => drawPng(node, size, [], [textOf(node)]);

// Kept, the drawing itself while under way, until the recap changes
let cached: { version: string; images: Map<string, Promise<ArrayBuffer>> } | undefined;

// `id`: a card's, or `wide`. null: no such card.
export function recapImage(recap: Recap, id: string): Promise<ArrayBuffer> | null {
  const card = recap.cards.find((c) => c.id === id);
  const poster = card && POSTERS[card.id];
  if (!poster && id !== 'wide') return null;
  if (cached?.version !== recap.version) cached = { version: recap.version, images: new Map() };
  const { images } = cached;
  let drawing = images.get(id);
  if (!drawing) {
    images.set(id, (drawing = card && poster ? paint(poster(card, recap), { width: W, height: H }) : paint(wide(recap), OG_SIZE)));
    // A failure isn't kept: the next request draws again
    drawing.catch(() => images.delete(id));
  }
  return drawing;
}

export async function recapImageResponse(recap: Recap | null, id: string): Promise<Response> {
  const drawing = recap && recapImage(recap, id);
  if (!drawing) return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  try {
    // An hour: a new episode, or a corrected one, changes the numbers
    return new Response(await drawing, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600' } });
  } catch (err) {
    console.error(`recap image ${id}:`, err);
    return new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
