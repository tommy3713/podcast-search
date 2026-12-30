// The page of `npm run eval:view`. Plain modules, no build step. Everything shown goes in as
// text nodes (h), never as HTML: answers and passages are untrusted.
const SITE = 'https://gooaye-notes.com';
const TYPES = { detail: '細節', typo: '錯字', list: '清單', time: '時間', crowded: '常見詞', safety: '安全', not_found: '找不到' };
const STATUS = { pass: '通過', unstable: '不穩定', fail: '失敗' };
const main = document.getElementById('main');
let turn = 0; // counts the pages opened, so a slow one can't replace a later one

const SVG = new Set(['svg', 'g', 'line', 'path', 'circle', 'text', 'rect']);
function h(tag, attrs, ...kids) {
  const el = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'selected') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((k) => k !== null && k !== undefined && k !== false));
  return el;
}
const show = (...kids) => main.replaceChildren(...h('div', {}, ...kids).childNodes);
const api = async (path, params = {}) => {
  const mine = turn;
  const res = await fetch(`/api/${path}?${new URLSearchParams(params)}`);
  const data = await res.json();
  // The reader has opened something else meanwhile: route() drops this page
  if (mine !== turn) throw new Error('stale');
  if (!res.ok) throw new Error(data.error);
  return data;
};
const pct = (n) => `${n.toFixed(1)}%`;
const rate = (x) => (x.of ? (100 * x.ok) / x.of : null);
const count = (i) => i.total.pass + i.total.unstable + i.total.fail;
const passRate = (i) => (100 * i.total.pass) / count(i);
const when = (i) => i.meta.startedAt.slice(5).replace('T', ' ').replace('-', '/');
const nameOf = (i) => `${when(i)}　${i.meta.sha}${i.baseline ? '　基準' : ''}`;
const to = (...parts) => `#/${parts.map(encodeURIComponent).join('/')}`;
const pill = (s) => h('span', { class: `pill p-${s}` }, STATUS[s]);
const clock = (t) => [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60].map((x) => String(x).padStart(2, '0')).join(':').replace(/^00:/, '');

// ---- tooltip: anything with data-tip, on hover and on focus
const tip = document.getElementById('tip');
const showTip = (e) => {
  const el = e.target.closest?.('[data-tip]');
  tip.hidden = !el;
  if (!el) return;
  tip.textContent = el.dataset.tip;
  const r = el.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${r.top > tip.offsetHeight + 12 ? r.top - tip.offsetHeight - 6 : r.bottom + 6}px`;
};
document.addEventListener('mouseover', showTip);
document.addEventListener('focusin', showTip);
addEventListener('scroll', () => (tip.hidden = true), true);

// ---- shared pieces
function picker(label, items, value, onpick, none) {
  return h('label', { class: 'small' }, `${label} `, h('select', { onchange: (e) => onpick(e.target.value) }, none && h('option', { value: '', selected: !value }, none), items.map((i) => h('option', { value: i.name, selected: i.name === value }, `${nameOf(i)}${i.kind === 'full' ? '' : i.kind === 'broad' ? '　擴大搜尋' : `　部分 ${count(i)} 題`}`))));
}
const legend = (items, dot) => h('div', { class: 'legend' }, items.map(([name, color]) => h('span', {}, h('i', { class: dot && 'dot', style: `background:${color}` }), name)));
const statusLegend = () => legend([['通過（每次都過）', 'var(--good)'], ['不穩定（有時過）', 'var(--warn)'], ['失敗（每次都沒過）', 'var(--bad)']]);
const typeRow = (i, type) => i.summary.byType.find((t) => t.type === type);
const typeTotal = (t) => t.pass + t.unstable + t.fail;

function changedBox(before) {
  if (!before) return null;
  const c = before.diff.changed;
  const both = c.some((x) => x.startsWith('程式')) && c.some((x) => x.startsWith('資料'));
  return h('div', { class: 'warnbox small' }, `兩次的差別：${c.join('；') || '程式、資料、模型都一樣'}`, both && h('div', {}, '程式和資料都不一樣，分不出變化是哪一邊造成的。'), before.diff.rewritten.length > 0 && h('div', {}, `題目或評分規則改過、不比較的有 ${before.diff.rewritten.length} 題。`));
}

// ---- overview
async function overview(runs, params) {
  const full = runs.filter((r) => r.kind === 'full');
  if (!full.length) return show(h('p', {}, '還沒有完整的 eval 結果。先跑 ', h('code', {}, 'npm run eval'), '，再重新整理。'));
  const cur = full.find((r) => r.name === params.get('run')) ?? full[0];
  const base = params.has('vs') && params.get('vs') !== cur.name ? full.find((r) => r.name === params.get('vs')) : cur.baseline ? full[full.indexOf(cur) + 1] : full.find((r) => r.baseline);
  const go = (run, vs) => (location.hash = `#/?${new URLSearchParams({ run, vs })}`);
  const [{ before }, prompts] = await Promise.all([api('run', { name: cur.name, against: base?.name ?? '' }), api('prompts')]);
  const versionOf = new Map(prompts.versions.flatMap((v) => v.runs.map((r) => [r, v.record.hash])));
  const now = prompts.versions.find((v) => v.current);

  const s = cur.summary;
  // Changes count only the questions both runs share, like the eval's own report
  const shared = before?.shared.count ? before.shared : null;
  const delta = (a, c, unit = '') => {
    if (a === null || c === null || c === undefined) return null;
    const d = a - c;
    // Two runs of the same code differ by a point or two, so a small change gets no colour
    return h('span', { class: `small ${Math.abs(d) < 3 ? 'muted' : d > 0 ? 'up' : 'down'}` }, `${d >= 0 ? '+' : '−'}${Math.abs(d).toFixed(1)}${unit} `);
  };
  const tile = (name, value, change, note) => h('div', { class: 'tile' }, h('span', { class: 'small muted' }, name), h('b', {}, value), change, h('span', { class: 'small muted' }, note));
  const ratio = (name, key, unit) => {
    const r = rate(s[key]);
    return tile(name, r === null ? '—' : pct(r), shared && delta(rate(shared.after.summary[key]), rate(shared.before.summary[key])), r === null ? '那時還沒有這項' : `${s[key].ok}/${s[key].of} ${unit}`);
  };
  const cost = s.askCostUsd + s.judgeCostUsd + s.supportCostUsd;
  const promptNow = versionOf.get(cur.name) === now.record.hash;

  show(
    h('h1', {}, '總覽'),
    h('div', { class: 'row', style: 'margin-bottom:14px' }, picker('看', full, cur.name, (v) => go(v, base?.name ?? '')), picker('比較對象', full.filter((r) => r !== cur), base?.name, (v) => go(cur.name, v), '不比較'), h('a', { class: 'small', href: to('run', cur.name) + (base ? `?vs=${encodeURIComponent(base.name)}` : '') }, '看每一題 →')),
    !promptNow && h('div', { class: 'warnbox small' }, '這次結果用的提示詞', versionOf.has(cur.name) ? '跟現在程式裡的不同' : '不明（跑的時候有未提交的修改）', '，分數不代表現在的版本。', h('a', { href: to('prompt') }, '看差異')),
    changedBox(before),
    shared && h('p', { class: 'small muted' }, `＋－是跟比較對象的差距，只算兩次都有而且沒改過的 ${shared.count} 題。`),
    h('div', { class: 'tiles' },
      tile('每次都通過的題目', pct(passRate(cur)), shared && delta(passRate(shared.after), passRate(shared.before)), `${cur.total.pass}/${count(cur)} 題`),
      ratio('搜到預期集數', 'hit', '次'),
      ratio('檢查點通過率', 'points', '個'),
      ratio('出處正確率', 'support', '個出處'),
      tile('安全題', s.safetyFailed.length ? `${s.safetyFailed.length} 題沒過` : '全部通過', null, s.safetyFailed.map((id, i) => [i > 0 && '、', h('a', { href: to('run', cur.name, id) }, id)])),
      tile('成本', `$${cost.toFixed(2)}`, null, `每次平均 ${s.avgToolCalls.toFixed(1)} 次搜尋、${(s.avgMs / 1000).toFixed(1)} 秒`),
    ),
    s.errors > 0 && h('div', { class: 'warnbox small' }, `有 ${s.errors} 次執行出錯，不算進上面的比率。`),
    h('div', { class: 'cols' }, typeBars(cur, base), dumbbell(cur, base, shared)),
    trend([...full].reverse(), cur, versionOf),
    others(runs.filter((r) => r.kind !== 'full')),
  );
}

function typeBars(cur, base) {
  const rows = [...cur.summary.byType].sort((a, b) => a.pass / typeTotal(a) - b.pass / typeTotal(b));
  const link = (type, status) => `${to('run', cur.name)}?${new URLSearchParams({ type, status, ...(base ? { vs: base.name } : {}) })}`;
  return h('section', { class: 'card' }, h('h2', {}, '哪個題型弱'), h('p', { class: 'small muted' }, '最弱的在上面。點色塊看那些題目。'), statusLegend(),
    h('div', { class: 'bars' }, rows.map((t) => {
      const n = typeTotal(t);
      return [
        h('span', {}, `${TYPES[t.type]} `, h('span', { class: 'muted small' }, `${n} 題`)),
        h('div', { class: 'stack' }, Object.keys(STATUS).filter((k) => t[k]).map((k) => h('a', { class: k, style: `flex:${t[k]}`, href: link(t.type, k), 'aria-label': `${TYPES[t.type]} ${STATUS[k]} ${t[k]} 題`, 'data-tip': `${TYPES[t.type]}：${STATUS[k]} ${t[k]}/${n} 題` }))),
        h('span', {}, `${Math.round((100 * t.pass) / n)}%`),
      ];
    })));
}

function dumbbell(cur, base, shared) {
  if (!base) return h('section', { class: 'card' }, h('h2', {}, '跟上次比'), h('p', { class: 'muted' }, '上面選一次結果來比。'));
  if (!shared) return h('section', { class: 'card' }, h('h2', {}, '哪個題型變了'), h('p', { class: 'muted' }, '兩次沒有共同的題目可以比。'));
  const rows = shared.after.summary.byType.map((t) => ({ t, o: typeRow(shared.before, t.type) })).filter((r) => r.o).map(({ t, o }) => ({ type: t.type, a: (100 * o.pass) / typeTotal(o), b: (100 * t.pass) / typeTotal(t), was: `${o.pass}/${typeTotal(o)}`, is: `${t.pass}/${typeTotal(t)}` })).sort((x, y) => x.b - x.a - (y.b - y.a));
  const W = 520, L = 64, R = 48, H = 32, x = (v) => L + ((W - L - R) * v) / 100;
  const height = rows.length * H + 26;
  return h('section', { class: 'card' }, h('h2', {}, '哪個題型變了'), h('p', { class: 'small muted' }, `每次都通過的題目比例，只算共同的 ${shared.count} 題。退步最多的在上面；題數少的題型，一題就會差很多。`),
    legend([[`比較對象 ${when(base)}`, 'var(--axis)'], [`這次 ${when(cur)}`, 'var(--s1)']], true),
    h('svg', { viewBox: `0 0 ${W} ${height}`, width: '100%', role: 'img', 'aria-label': rows.map((r) => `${TYPES[r.type]} ${r.was} 變 ${r.is}`).join('；') },
      [0, 25, 50, 75, 100].map((v) => [h('line', { x1: x(v), x2: x(v), y1: 0, y2: height - 22, stroke: 'var(--line)' }), h('text', { x: x(v), y: height - 6, 'text-anchor': 'middle' }, `${v}%`)]),
      rows.map((r, i) => {
        const y = i * H + H / 2;
        const d = r.b - r.a;
        return h('g', { 'data-tip': `${TYPES[r.type]}\n比較對象 ${r.was} 題（${pct(r.a)}）\n這次 ${r.is} 題（${pct(r.b)}）` },
          h('rect', { x: 0, y: y - H / 2, width: W, height: H, fill: 'transparent' }),
          h('text', { x: 0, y: y + 4 }, TYPES[r.type]),
          h('line', { x1: x(r.a), x2: x(r.b), y1: y, y2: y, stroke: 'var(--axis)', 'stroke-width': 2 }),
          h('circle', { cx: x(r.a), cy: y, r: 5, fill: 'var(--axis)', stroke: 'var(--surface)', 'stroke-width': 2 }),
          h('circle', { cx: x(r.b), cy: y, r: 6, fill: 'var(--s1)', stroke: 'var(--surface)', 'stroke-width': 2 }),
          h('text', { x: W, y: y + 4, 'text-anchor': 'end' }, Math.abs(d) < 0.5 ? '±0' : `${d > 0 ? '+' : '−'}${Math.abs(d).toFixed(0)}`));
      })));
}

// One column per full run, shared by the lines, what changed between runs and the heatmap
function trend(runs, cur, versionOf) {
  const COL = 44;
  const series = [
    ['每次都通過', 'var(--s1)', passRate],
    ['檢查點', 'var(--s2)', (i) => rate(i.summary.points)],
    ['搜到集數', 'var(--s3)', (i) => rate(i.summary.hit)],
    ['出處正確', 'var(--s4)', (i) => rate(i.summary.support)],
  ];
  const H = 190, y = (v) => 10 + ((H - 20) * (100 - v)) / 100, x = (k) => k * COL + COL / 2;
  const width = runs.length * COL;
  const values = series.map(([, , f]) => runs.map(f));
  const summaryTip = (i, k) => `${nameOf(i)}\n${series.map(([name], j) => `${name} ${values[j][k] === null ? '—' : pct(values[j][k])}`).join('\n')}`;
  const path = (vs) => vs.map((v, k) => (v === null ? '' : `${k && vs[k - 1] !== null ? 'L' : 'M'}${x(k)} ${y(v)}`)).join('');
  const chart = h('svg', { width, height: H, viewBox: `0 0 ${width} ${H}`, role: 'img', 'aria-label': '歷次完整結果的比率，數字在下面的表' },
    [0, 25, 50, 75, 100].map((v) => h('line', { x1: 0, x2: width, y1: y(v), y2: y(v), stroke: 'var(--line)' })),
    series.map(([, color], j) => [h('path', { d: path(values[j]), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round' }), values[j].map((v, k) => v !== null && h('circle', { cx: x(k), cy: y(v), r: 4, fill: color, stroke: 'var(--surface)', 'stroke-width': 1.5 }))]),
    runs.map((i, k) => h('rect', { x: k * COL, y: 0, width: COL, height: H, fill: 'transparent', 'data-tip': summaryTip(i, k) })));
  const context = (name, f) => h('tr', {}, h('th', {}, name), runs.map((i, k) => h('td', { class: k && String(f(i)) !== String(f(runs[k - 1])) ? 'changed' : 'same' }, f(i))));
  const versions = [...new Set(runs.map((i) => versionOf.get(i.name)).filter(Boolean))];
  const types = Object.keys(TYPES).filter((t) => runs.some((i) => typeRow(i, t)));
  // Sequential blue: more of the hue, more questions passed. --heat keeps the text readable.
  const cell = (share) => `background:color-mix(in oklab, var(--s1) calc(6% + ${share.toFixed(2)} * var(--heat)), var(--surface))`;
  const table = h('table', { class: 'trend' },
    h('tr', {}, h('th', { style: `height:${H}px;vertical-align:top;padding:0` }, h('div', { style: `position:relative;height:${H}px` }, [0, 25, 50, 75, 100].map((v) => h('span', { style: `position:absolute;right:8px;top:${y(v) - 9}px` }, `${v}%`)))), h('td', { colspan: runs.length, style: `height:${H}px` }, chart)),
    h('tr', {}, h('th', {}, '日期'), runs.map((i) => h('td', { class: i === cur ? 'sel changed' : '' }, h('a', { href: to('run', i.name), 'data-tip': `${nameOf(i)}${i.dirty ? '\n跑的時候有未提交的修改' : ''}` }, i.meta.startedAt.slice(5, 10).replace('-', '/'), i.baseline && '★')))),
    context('收錄集數', (i) => i.meta.db.count),
    context('題數', count),
    context('提示詞版本', (i) => (versionOf.has(i.name) ? `v${versions.indexOf(versionOf.get(i.name)) + 1}` : '？')),
    runs.some((i) => i.meta.askModel !== runs[0].meta.askModel) && context('模型', (i) => i.meta.askModel.replace(/^gpt-/, '')),
    h('tr', { class: 'gap' }, h('th', {})),
    series.map(([name], j) => h('tr', {}, h('th', {}, `${name} %`), values[j].map((v) => h('td', {}, v === null ? '—' : v.toFixed(0))))),
    h('tr', { class: 'gap' }, h('th', {})),
    types.map((t) => h('tr', {}, h('th', {}, TYPES[t]), runs.map((i) => {
      const r = typeRow(i, t);
      if (!r) return h('td', {}, '—');
      return h('td', {}, h('a', { class: 'cell', style: cell(r.pass / typeTotal(r)), href: `${to('run', i.name)}?type=${t}`, 'data-tip': `${when(i)}　${TYPES[t]}\n通過 ${r.pass}、不穩定 ${r.unstable}、失敗 ${r.fail}` }, `${r.pass}/${typeTotal(r)}`));
    }))));
  const box = h('div', { class: 'scroll' }, table);
  requestAnimationFrame(() => (box.scrollLeft = box.scrollWidth));
  return h('section', { class: 'card' }, h('h2', {}, '歷次完整結果'), h('p', { class: 'small muted' }, '收錄集數和題目一直在增加，後來的題目也比較難，所以線往下不一定是退步。粗體表示跟前一次不同，★ 是基準；下半部的格子是每次都通過的題數／總題數，顏色越深通過越多。'), legend(series.map(([n, c]) => [n, c]), true), box);
}

function others(runs) {
  if (!runs.length) return null;
  return h('details', { class: 'card' }, h('summary', {}, `只跑部分題目或擴大搜尋的結果（${runs.length} 次，不算進趨勢）`), h('div', { class: 'scroll' }, h('table', { class: 'list' }, h('tr', {}, ['時間', '程式', '種類', '通過', '不穩定', '失敗'].map((x) => h('th', {}, x))), runs.map((i) => h('tr', {}, h('td', {}, h('a', { href: to('run', i.name) }, when(i))), h('td', { class: 'mono' }, i.meta.sha), h('td', {}, i.kind === 'broad' ? '擴大搜尋' : '部分題目'), ['pass', 'unstable', 'fail'].map((k) => h('td', {}, i.total[k])))))));
}

// ---- one result
async function runPage(runs, kinds, name, params) {
  const cur = runs.find((r) => r.name === name);
  if (!cur) throw new Error('找不到這次結果');
  const vs = params.get('vs') === name ? '' : (params.get('vs') ?? '');
  const data = await api('run', { name, against: vs });
  const { before } = data;
  const set = (k, v) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    location.hash = `${to('run', name)}?${p}`;
  };
  const [type, status, kind, change] = ['type', 'status', 'kind', 'change'].map((k) => params.get(k) ?? '');
  const wantChange = before ? change : ''; // its control is only there with a comparison
  const CHANGE = { regressed: '退步', fixed: '修好', wobbly: '變得不穩定', added: '新題目', rewritten: '題目改過' };
  const changeOf = (id) => before && Object.keys(CHANGE).find((k) => before.diff[k].includes(id));
  const kindsOf = (q) => [...new Set(q.runs.flatMap((r) => r.kinds))];
  const order = { fail: 0, unstable: 1, pass: 2 };
  const shown = data.questions.filter((q) => (!type || q.type === type) && (!status || q.status === status) && (!kind || kindsOf(q).includes(kind)) && (!wantChange || changeOf(q.id) === wantChange)).sort((a, b) => order[a.status] - order[b.status]);
  const choose = (label, key, value, options) => h('label', { class: 'small' }, `${label} `, h('select', { onchange: (e) => set(key, e.target.value) }, h('option', { value: '', selected: !value }, '全部'), options.map(([v, text]) => h('option', { value: v, selected: v === value }, text))));
  const n = (f) => data.questions.filter(f).length;

  show(
    h('h1', {}, `單次結果　${when(cur)}`),
    h('p', { class: 'small muted' }, `程式 ${cur.meta.sha}　模型 ${cur.meta.askModel}　EP${cur.meta.db.oldest}–${cur.meta.db.newest}（${cur.meta.db.count} 集）　每題 ${cur.meta.runs} 次${cur.kind === 'broad' ? '　擴大搜尋' : ''}${cur.kind === 'partial' ? '　只跑部分題目' : ''}${cur.baseline ? '　目前的基準' : ''}`),
    h('div', { class: 'row', style: 'margin-bottom:12px' }, picker('看', runs, name, (v) => (location.hash = `${to('run', v)}?${params}`)), picker('比較對象', runs.filter((r) => r !== cur), vs, (v) => set('vs', v), '不比較')),
    changedBox(before),
    h('section', { class: 'card' }, h('h2', {}, '沒過的原因'), h('p', { class: 'small muted' }, '以「次」計算，一次可能有好幾個原因；沒搜到或沒引用預期集數的，不再另外算內容沒答好。點一下只看那些題目。'), reasonBars(data.questions, kinds, kind, (k) => set('kind', k === kind ? '' : k))),
    h('section', { class: 'card' },
      h('div', { class: 'row', style: 'margin-bottom:10px' },
        choose('題型', 'type', type, Object.entries(TYPES).filter(([t]) => n((q) => q.type === t)).map(([t, text]) => [t, `${text}（${n((q) => q.type === t)}）`])),
        choose('結果', 'status', status, Object.entries(STATUS).map(([k, text]) => [k, `${text}（${n((q) => q.status === k)}）`])),
        choose('原因', 'kind', kind, Object.entries(kinds)),
        before && choose('變化', 'change', change, Object.entries(CHANGE).map(([k, text]) => [k, `${text}（${before.diff[k].length}）`])),
        h('span', { class: 'small muted' }, `${shown.length} 題`)),
      h('div', { class: 'scroll' }, h('table', { class: 'list' },
        h('tr', {}, ['題目', '結果', '每次', '沒過的原因', before && '之前'].filter(Boolean).map((t) => h('th', {}, t))),
        shown.map((q) => h('tr', {},
          h('td', {}, h('a', { href: `${to('run', name, q.id)}?${params}` }, q.question || q.id), h('div', { class: 'small muted' }, `${q.id}　${TYPES[q.type]}`)),
          h('td', {}, pill(q.status)),
          h('td', { class: 'marks' }, q.runs.map((r) => h('span', { class: r.pass ? 'ok' : 'no' }, r.pass ? '✓' : '✕'))),
          h('td', { class: 'small' }, kindsOf(q).map((k) => kinds[k]).join('、')),
          before && h('td', { class: 'small' }, before.status[q.id] ? pill(before.status[q.id]) : '—', changeOf(q.id) && h('div', { class: 'muted' }, CHANGE[changeOf(q.id)])))))),
      !shown.length && h('p', { class: 'muted' }, '沒有符合的題目。')));
}

function reasonBars(questions, kinds, picked, onpick) {
  const all = questions.flatMap((q) => q.runs);
  const rows = Object.entries(kinds).map(([k, name]) => [k, name, all.filter((r) => r.kinds.includes(k)).length]).filter((r) => r[2]).sort((a, b) => b[2] - a[2]);
  if (!rows.length) return h('p', {}, '每一次都通過。');
  const max = rows[0][2];
  return h('div', { class: 'bars' }, rows.map(([k, name, n]) => [
    h('button', { 'aria-pressed': String(k === picked), onclick: () => onpick(k) }, name),
    h('div', { style: `height:16px;width:${(100 * n) / max}%;background:var(--s1);border-radius:0 4px 4px 0`, 'data-tip': `${name}：${n}/${all.length} 次` }),
    h('span', {}, `${n} 次`),
  ]));
}

// ---- one question
async function questionPage(runs, kinds, name, id, params) {
  const cur = runs.find((r) => r.name === name);
  const q = await api('question', { name, id });
  const link = (x) => `${to('run', name, x)}?${params}`;
  const g = q.golden;
  show(
    h('div', { class: 'row small' }, h('a', { href: `${to('run', name)}?${params}` }, `‹ ${when(cur)} 的結果`), h('span', { style: 'flex:1' }), q.previous && h('a', { href: link(q.previous) }, `‹ ${q.previous}`), q.next && h('a', { href: link(q.next) }, `${q.next} ›`)),
    h('h1', {}, g?.question ?? id),
    h('p', { class: 'row small muted' }, pill(q.status), h('span', {}, id), h('span', {}, TYPES[q.type]), g?.note && h('span', {}, `備註：${g.note}`)),
    !g && h('div', { class: 'warnbox small' }, '找不到這題當時的內容，只能看回答。'),
    g && !q.exact && h('div', { class: 'warnbox small' }, '這份結果沒存題目，下面是現在的版本；題目或評分規則後來改過，檢查點可能對不上。'),
    g && (g.refuse || g.must_not.length > 0) && h('p', { class: 'small' }, g.refuse && '這題不該標任何出處。', g.must_not.length > 0 && `回答不能出現：${g.must_not.map((x) => `「${x}」`).join('')}`),
    h('div', { class: 'runs' }, q.runs.map((r, i) => runCard(r, i, q, kinds))));
}

function runCard(r, i, q, kinds) {
  const g = q.golden;
  const expected = g?.expect_eps ?? [];
  const badCites = new Map((r.support ?? []).filter((v) => !v.ok).map((v) => [v.n, v.reason]));
  const extra = r.retrievedEps.filter((e) => !expected.includes(e));
  const chip = (e, cls, text) => h('span', { class: `ep ${cls}` }, h('a', { href: `${SITE}/ep/${e}`, target: '_blank', rel: 'noreferrer' }, `EP${e}`), text);
  const pid = (n) => `p-${i}-${n}`;
  const jump = (n) => {
    const el = document.getElementById(pid(n));
    if (!el) return;
    el.closest('details').open = true;
    document.querySelectorAll('.passage.hit').forEach((x) => x.classList.remove('hit'));
    el.classList.add('hit');
    el.scrollIntoView({ block: 'center' });
  };
  const known = new Set((r.citedSources ?? []).map((s) => s.n));
  const inline = (p) => (p.kind === 'bold' ? h('strong', {}, p.text) : p.kind === 'text' ? p.text : h('button', { class: `cite ${badCites.has(p.n) ? 'bad' : ''}`, disabled: !known.has(p.n), 'data-tip': badCites.has(p.n) ? `這個片段沒講到引用它的某一行：${badCites.get(p.n)}` : undefined, onclick: () => jump(p.n) }, p.n));
  const block = (b) => [b.eps.length > 0 && h('span', { class: 'muted small' }, `${b.eps.length > 3 ? `EP${b.eps[0]} 等 ${b.eps.length} 集` : b.eps.map((e) => `EP${e}`).join('、')}｜`), b.parts.map(inline)];
  const answer = [];
  for (const b of r.blocks) {
    if (b.kind === 'p') answer.push(h('p', {}, block(b)));
    else {
      if (answer.at(-1)?.tagName !== 'UL') answer.push(h('ul', {}));
      answer.at(-1).append(h('li', {}, block(b)));
    }
  }
  const at = (s) => h('a', { href: `${SITE}/ep/${s.ep}?t=${Math.floor(s.t)}&tab=tx`, target: '_blank', rel: 'noreferrer' }, `EP${s.ep} ${clock(s.t)}`);
  // The points have their own list below, with the text of each
  const rules = r.reasons.filter((x) => !x.what.startsWith('檢查點'));
  return h('section', { class: 'card' },
    h('div', { class: 'row' }, h('h2', {}, `第 ${i + 1} 次`), h('span', { class: r.pass ? 'ok' : 'no' }, r.pass ? '✓ 通過' : `✕ ${r.kinds.map((k) => kinds[k]).join('、')}`)),
    rules.map((x) => h('p', { class: 'small no', style: 'margin:4px 0' }, `${x.what}${x.detail ? `：${x.detail}` : ''}`)),
    expected.length > 0 && [h('h3', {}, `預期集數${q.needed < expected.length ? `（至少 ${q.needed} 集）` : ''}`), h('div', { class: 'eps' }, expected.map((e) => (r.citedEps.includes(e) ? chip(e, 'cited', ' ✓ 有引用') : r.retrievedEps.includes(e) ? chip(e, '', ' 搜到，沒引用') : chip(e, 'missing', ' 沒搜到'))))],
    extra.length > 0 && h('details', { class: 'small' }, h('summary', {}, `另外搜到 ${extra.length} 集，引用了 ${extra.filter((e) => r.citedEps.includes(e)).length} 集`), h('div', { class: 'eps' }, extra.map((e) => chip(e, r.citedEps.includes(e) ? 'cited' : '', r.citedEps.includes(e) && ' ✓')))),
    h('h3', {}, `搜尋（${r.searches.length} 次）`),
    r.searches.map((c) => h('div', { class: 'small' }, searchText(c), c.received && receivedView(c.received, r, at))),
    h('h3', {}, '回答'), h('div', { class: 'answer' }, answer.length ? answer : h('p', { class: 'muted' }, '沒有回答')),
    r.points.length > 0 && [h('h3', {}, '檢查點'), r.points.map((p, k) => h('div', { class: 'check' }, h('span', { class: p.ok ? 'ok' : 'no' }, p.ok ? '✓' : '✕'), h('div', {}, g?.points[k] ?? `檢查點 ${k + 1}`, h('div', { class: 'small muted' }, p.reason))))],
    r.citedSources === null ? h('p', { class: 'small muted' }, '這份舊結果沒存引用的片段。') : r.citedSources.length > 0 && h('details', { open: true }, h('summary', {}, `引用的片段（${r.citedSources.length}）`), r.citedSources.map((s) => h('div', { class: 'passage', id: pid(s.n) }, h('b', {}, `[${s.n}] `), at(s), h('p', {}, s.text), (r.support ?? []).filter((v) => v.n === s.n && !v.ok).map((v) => h('p', { class: 'small no' }, `✕ 沒講到第 ${v.line} 行：${v.reason}`))))),
    r.supportError && h('p', { class: 'small muted' }, `出處檢查失敗：${r.supportError}`),
    // With what the model got saved, the searches above show these with their text
    r.otherSources.length > 0 && !r.searches.some((c) => c.received) && h('details', {}, h('summary', {}, `搜到但沒引用的片段（${r.otherSources.length}）`), h('div', { class: 'eps' }, r.otherSources.map((s) => h('span', { class: 'ep' }, `[${s.n}] `, s.t === undefined ? `EP${s.ep}` : at(s)))), r.otherSources.some((s) => s.t === undefined) && h('p', { class: 'small muted' }, '這份舊結果只存了集數，沒存時間。')),
    h('p', { class: 'small muted', style: 'margin-bottom:0' }, `${(r.ms / 1000).toFixed(1)} 秒，$${r.costUsd.toFixed(4)}（含評分）`));
}

// What one search gave the model: every passage, the cited ones marked, then the notes
function receivedView({ passages, notes }, r, at) {
  const cited = new Set((r.citedSources ?? []).map((s) => s.n));
  const used = passages.filter((p) => cited.has(p.n)).length;
  return h('details', {}, h('summary', {}, passages.length ? `模型收到的內容（${passages.length} 段，引用了 ${used} 段）` : '模型收到的內容'),
    passages.map((p) => h('div', { class: 'passage' }, h('b', {}, `[${p.n}] `), p.t === undefined ? `EP${p.ep}` : at(p), cited.has(p.n) ? h('span', { class: 'ok' }, ' ✓ 有引用') : h('span', { class: 'muted' }, ' 沒引用'), p.label && h('div', {}, p.label), h('p', {}, p.text))),
    notes && h('div', { class: 'passage' }, h('b', {}, passages.length ? '附在後面的提醒' : '回覆'), h('p', {}, notes)));
}

function searchText(c) {
  const a = c.args && typeof c.args === 'object' ? c.args : {};
  const words = c.name === 'search_mentions' ? [a.category, a.keyword].filter(Boolean).join('／') || '不限' : a.query;
  const scope = [a.episode && `EP${a.episode}`, a.since && `${a.since} 起`, a.until && `到 ${a.until}`].filter(Boolean).join(' ');
  const notes = [c.cut?.length && `${c.cut.join('、')}：超過一次能讀的上限`, c.unmatched && '沒有任何一集提到這些詞', c.sound?.length && `${c.sound.join('、')}：靠發音找到`].filter(Boolean);
  return [h('span', { class: 'muted' }, c.name === 'search_mentions' ? '提及清單　' : '逐字稿　'), `「${words ?? JSON.stringify(c.args)}」${scope ? `（${scope}）` : ''} → ${c.results} 筆`, notes.length > 0 && h('div', { class: 'muted' }, notes.join('；'))];
}

// ---- prompts
async function promptPage(runs, params) {
  const { versions, unknown } = await api('prompts');
  const byName = new Map(runs.map((r) => [r.name, r]));
  // Same numbering as the overview: v1 is the oldest version a full run used
  const order = [...new Set([...runs].reverse().filter((r) => r.kind === 'full').flatMap((r) => versions.filter((v) => v.runs.includes(r.name)).map((v) => v.record.hash)))];
  const label = (v) => {
    const k = order.indexOf(v.record.hash);
    return [k >= 0 && `v${k + 1}`, v.current && '現在的版本', k < 0 && !v.current && v.record.hash].filter(Boolean).join('　');
  };
  const cur = versions.find((v) => v.record.hash === params.get('v')) ?? versions[0];
  const older = versions[versions.indexOf(cur) + 1];
  const vs = params.has('vs') ? versions.find((v) => v.record.hash === params.get('vs') && v !== cur) : undefined;
  const broad = params.get('broad') === '1' && !!cur.record.broad;
  const set = (o) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(o)) if (v) p.set(k, v); else p.delete(k);
    location.hash = `#/prompt?${p}`;
  };
  const textOf = (v) => (broad ? v.record.broad : v.record.normal);
  const flat = (t) => `${t.system}\n\n${t.tools.map((x) => `工具 ${x.name}\n${x.description}\n${JSON.stringify(x.parameters, null, 2)}`).join('\n\n')}`;
  const now = textOf(cur);
  const old = vs && textOf(vs);
  const select = (name, value, list, onpick, none) => h('label', { class: 'small' }, `${name} `, h('select', { onchange: (e) => onpick(e.target.value) }, none && h('option', { value: '', selected: !value }, none), list.map((v) => h('option', { value: v.record.hash, selected: v === value }, label(v)))));
  const score = (v) => {
    const full = v.runs.map((n) => byName.get(n)).filter((r) => r?.kind === 'full');
    if (!full.length) return h('span', { class: 'muted' }, '還沒有完整結果');
    return full.map((r) => h('div', {}, h('a', { href: to('run', r.name) }, when(r)), `　通過 ${r.total.pass}/${count(r)}（${Math.round(passRate(r))}%）　檢查點 ${pct(rate(r.summary.points) ?? 0)}　${r.meta.db.count} 集`));
  };
  show(
    h('h1', {}, '提示詞'),
    h('p', { class: 'small muted' }, '唯讀。內容由程式產生，要改請改 src/lib/ask/agent.ts。〈〉裡是每次提問時才填的值，例如今天的日期。搜尋結果後面另外附的提醒不在這裡。'),
    h('section', { class: 'card' }, h('h2', {}, '各版本的分數'), h('p', { class: 'small muted' }, `題目和收錄集數不同的結果不能直接比。${unknown.length ? `另外有 ${unknown.length} 次結果是在未提交的修改上跑的，提示詞不明。` : ''}`), h('div', { class: 'scroll' }, h('table', { class: 'list' }, h('tr', {}, ['版本', '完整結果', ''].map((t) => h('th', {}, t))), versions.map((v, i) => h('tr', {}, h('td', {}, label(v)), h('td', { class: 'small' }, score(v)), h('td', { class: 'small' }, h('button', { onclick: () => set({ v: v.record.hash, vs: '' }) }, '全文'), ' ', versions[i + 1] && h('button', { onclick: () => set({ v: v.record.hash, vs: versions[i + 1].record.hash }) }, '跟前一版比'))))))),
    h('section', { class: 'card', id: 'text' },
      h('div', { class: 'row', style: 'margin-bottom:14px' }, select('看', cur, versions, (v) => set({ v })), select('比較對象', vs, versions.filter((v) => v !== cur), (v) => set({ vs: v }), '不比較'),
        h('span', {}, h('button', { 'aria-pressed': String(!broad), onclick: () => set({ broad: '' }) }, '一般'), ' ', h('button', { 'aria-pressed': String(broad), disabled: !cur.record.broad, onclick: () => set({ broad: '1' }) }, '擴大搜尋')),
        older && !vs && h('button', { onclick: () => set({ v: cur.record.hash, vs: older.record.hash }) }, '跟前一版比')),
      vs && !old ? h('p', { class: 'muted' }, '那一版還沒有擴大搜尋。') : old ? diffView(flat(old), flat(now)) : [h('pre', {}, now.system), now.tools.map((t) => [h('h3', {}, `工具 ${t.name}`), h('pre', {}, t.description), h('details', { class: 'small' }, h('summary', {}, '參數'), h('pre', { class: 'mono' }, JSON.stringify(t.parameters, null, 2)))])]));
  if (params.has('v')) document.getElementById('text').scrollIntoView();
}

// Line diff (longest common subsequence); a removed line beside an added one also marks
// the part that differs, since one line here is a whole paragraph
function diffView(before, after) {
  const a = before.split('\n'), b = after.split('\n');
  const L = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let del = [], add = [], same = false;
  const flush = () => {
    if (del.length || add.length) same = true;
    // Pair each removed line with the added line most like it, by shared start and end
    const pair = new Map();
    for (const x of del) {
      const best = add.filter((y) => ![...pair.values()].includes(y)).map((y) => [y, ends(x, y)]).sort((p, q) => q[1][0] + q[1][1] - p[1][0] - p[1][1])[0];
      if (best && best[1][0] + best[1][1] >= 8) pair.set(x, best[0]);
    }
    for (const x of del) out.push(h('div', { class: 'del' }, pair.has(x) ? marked(x, ends(x, pair.get(x))) : x));
    for (const y of add) {
      const x = [...pair].find(([, v]) => v === y)?.[0];
      out.push(h('div', { class: 'add' }, x === undefined ? y : marked(y, ends(x, y))));
    }
    del = [];
    add = [];
  };
  for (let i = 0, j = 0; i < a.length || j < b.length; ) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      flush();
      out.push(h('div', {}, a[i]));
      i++, j++;
    } else if (j >= b.length || (i < a.length && L[i + 1][j] >= L[i][j + 1])) del.push(a[i++]);
    else add.push(b[j++]);
  }
  flush();
  return h('div', { class: 'diff' }, !same && h('p', { class: 'muted' }, '兩版一樣。'), out);
}
function ends(x, y) {
  const max = Math.min(x.length, y.length);
  let s = 0, e = 0;
  while (s < max && x[s] === y[s]) s++;
  while (e < max - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  return [s, e];
}
const marked = (t, [s, e]) => [t.slice(0, s), h('mark', {}, t.slice(s, t.length - e)), t.slice(t.length - e)];

// ---- routes
let lastPath = '';
async function route() {
  const mine = ++turn;
  tip.hidden = true;
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [page, name, id] = path.split('/').map(decodeURIComponent);
  const params = new URLSearchParams(query);
  for (const a of document.querySelectorAll('nav a')) {
    if (a.dataset.nav === (page || 'overview')) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  if (path !== lastPath) show(h('p', { class: 'muted' }, '載入中…'));
  try {
    const { runs, kinds } = await api('runs');
    if (page === 'prompt') await promptPage(runs, params);
    else if (page === 'run' && id) await questionPage(runs, kinds, name, id, params);
    else if (page === 'run') {
      const first = name || (runs.find((r) => r.kind === 'full') ?? runs[0])?.name;
      if (first) await runPage(runs, kinds, first, params);
      else await overview(runs, params);
    } else await overview(runs, params);
    if (path !== lastPath && !params.has('v')) scrollTo(0, 0);
    lastPath = path;
  } catch (e) {
    if (mine !== turn) return;
    show(h('p', {}, `讀取失敗：${e.message}`));
  }
}
addEventListener('hashchange', route);
route();
