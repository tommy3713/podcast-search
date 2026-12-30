// Draws /guess's share image into src/app/guess/opengraph-image.png, once: the page's image is
// the same every day, so the server never draws it. npx tsx scripts/og-image/guess.tsx
import { writeFileSync } from 'node:fs';
import { drawPng, OG_SIZE } from '../../src/lib/og/episode-image.tsx';

const years = ['2020', '2021', '2022', '2023', '2024', '2025', '2026'];
const node = (
  <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#2458c6', color: '#fff', fontFamily: 'Sans', padding: '60px 64px' }}>
    <div style={{ display: 'flex', fontSize: 34 }}>股癌猜年份，每天三句</div>
    <div style={{ display: 'flex', fontSize: 122, lineHeight: 1.2, marginTop: 34, WebkitTextStrokeWidth: 3, WebkitTextStrokeColor: '#fff' }}>這是哪一年說的？</div>
    <div style={{ display: 'flex', gap: 14, marginTop: 62 }}>
      {years.map((y) => (
        <div key={y} style={{ display: 'flex', width: 141, height: 96, alignItems: 'center', justifyContent: 'center', borderRadius: 14, fontSize: 42, background: y === '2023' ? '#dcf53c' : '#1a45a3', color: y === '2023' ? '#141414' : '#fff' }}>{y}</div>
      ))}
    </div>
    <div style={{ display: 'flex', marginTop: 'auto', fontSize: 30 }}>gooaye-notes.com/guess　非官方粉絲網站</div>
  </div>
);
const texts = ['股癌猜年份，每天三句這是哪一年說的？gooaye-notes.com/guess　非官方粉絲網站', ...years];
drawPng(node, OG_SIZE, [], texts).then((png) => writeFileSync('src/app/guess/opengraph-image.png', Buffer.from(png)));
