import { imageUrl } from './lib/feature.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const yen = (n) => (n == null ? '-' : `${Number(n).toLocaleString('ja-JP')}円`);
const fmtTime = (t) => {
  const d = new Date(t * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const ago = (t) => {
  const m = Math.round((Date.now() / 1000 - t) / 60);
  if (m < 1) return 'たった今';
  if (m < 60) return `${m}分前`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}時間前` : `${Math.round(h / 24)}日前`;
};
const norm = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/[\s・･\-ー_/.:]/g, '');

const S = {
  cards: [],
  byId: new Map(),
  byImg: new Map(),
  byModel: new Map(),
  changes: [],
  meta: {},
  history: null,
  stock: null, // 販売サイトの在庫（状態A）
  stockLog: null,
  fetchedAt: 0,
};

/* ---------------- データ ---------------- */
async function getJson(path) {
  const r = await fetch(`${path}?v=${Date.now()}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

async function loadData() {
  const [cards, changes, meta, stock] = await Promise.all([
    getJson('data/cards.json'), getJson('data/changes.json'), getJson('data/meta.json'),
    getJson('data/stock.json').catch(() => null), // 在庫はなくても動く
  ]);
  S.stock = stock;
  S.stockLog = null;
  S.meta = meta;
  S.fetchedAt = cards.fetchedAt;
  S.siteUpdatedAt = cards.siteUpdatedAt;
  S.cards = cards.cards;
  S.byId = new Map();
  S.byImg = new Map();
  S.byModel = new Map();
  for (const c of [...(cards.retired || []), ...cards.cards]) {
    c._s = norm(`${c.n} ${c.m} ${c.x} ${c.r} ${c.p}`);
    S.byId.set(c.id, c);
  }
  for (const c of cards.cards) {
    if (!S.byImg.has(c.i)) S.byImg.set(c.i, []);
    S.byImg.get(c.i).push(c);
    if (!S.byModel.has(c.m)) S.byModel.set(c.m, []);
    S.byModel.get(c.m).push(c);
  }
  S.changes = changes;
  S.history = null;
  renderStatus();
  renderUpdates();
  renderSearch(true);
  fillRarity();
  renderStock(true);
}

function renderStatus() {
  const old = Date.now() / 1000 - S.fetchedAt > 3 * 3600;
  $('#status').innerHTML = `<span class="${old ? 'up' : ''}">最終チェック ${fmtTime(S.fetchedAt)}（${ago(S.fetchedAt)}）</span> ・ ${S.cards.length.toLocaleString()}件`;
  const seen = +localStorage.getItem('seenT') || 0;
  const n = S.changes.filter((e) => e.t > seen).length;
  const b = $('#badge');
  b.hidden = !seen || !n || currentTab === 'updates';
  b.textContent = n > 99 ? '99+' : n;
}

// 開きっぱなしでも新しいデータが来たら反映する
async function poll() {
  if (document.hidden) return;
  try {
    const meta = await getJson('data/meta.json');
    if (meta.fetchedAt !== S.fetchedAt) {
      await loadData();
      if (currentTab === 'updates') markSeen();
    }
    else renderStatus();
  } catch {}
}
setInterval(poll, 5 * 60 * 1000);
document.addEventListener('visibilitychange', poll);

/* ---------------- リスト1行 ---------------- */
function cardSub(c) {
  return [c.m, c.r, c.x].filter(Boolean).map(esc).join(' / ');
}
// 在庫の記録：[在庫, 販売価格, 1枚以下になった時刻, 24時間・3日・7日で減った枚数]
const stockOf = (c) => S.stock?.items[c.i];
const stockText = (q) => (q === 0 ? '<span class="low">在庫なし</span>' : `在庫 <span class="${q <= 1 ? 'low' : ''}">${q.toLocaleString()}枚</span>`);
function stockLine(c) {
  const s = stockOf(c);
  return s ? `<div class="stk">${stockText(s[0])}　販売 ${yen(s[1])}</div>` : '';
}
function itemHtml(c, right, extraTag = '') {
  return `<button class="item" data-id="${c.id}">
    <img loading="lazy" src="${imageUrl(c.i)}" alt="">
    <div><div class="name">${extraTag}${c.h ? '<span class="tag hot">注目</span>' : ''}${esc(c.n)}</div><div class="sub">${cardSub(c)}</div>${stockLine(c)}</div>
    <div class="price">${right}</div>
  </button>`;
}
function diffHtml(from, to) {
  const d = to - from;
  const pct = from ? (d / from) * 100 : 0;
  const cls = d > 0 ? 'up' : 'down';
  return `<div class="diff ${cls}">${d > 0 ? '+' : ''}${d.toLocaleString()}円（${d > 0 ? '+' : ''}${pct.toFixed(pct > -10 && pct < 10 ? 1 : 0)}%）</div>`;
}
function eventRight(e) {
  if (e.k === 'new') return `<div class="now">${yen(e.to)}</div><div class="diff new">新着</div>`;
  if (e.k === 'gone') return `<div class="was">${yen(e.from)}</div><div class="diff gone">掲載終了</div>`;
  return `<div class="now">${yen(e.to)}</div><div class="was">${yen(e.from)}</div>${diffHtml(e.from, e.to)}`;
}
const KIND_TAG = { up: '<span class="tag up">↑</span>', down: '<span class="tag down">↓</span>', new: '<span class="tag new">新</span>', gone: '<span class="tag gone">終</span>' };

/* ---------------- 更新タブ ---------------- */
const U = { range: 'last', kind: 'all', limit: 200 };
function chipGroup(id, onChange) {
  $(`#${id}`).addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    $$(`#${id} button`).forEach((x) => x.classList.toggle('on', x === b));
    onChange(b.dataset.v);
  });
}
chipGroup('upd-range', (v) => ((U.range = v), (U.limit = 200), renderUpdates()));
chipGroup('upd-kind', (v) => ((U.kind = v), (U.limit = 200), renderUpdates()));
$('#upd-sort').addEventListener('change', () => renderUpdates());
$('#upd-group').addEventListener('change', () => renderUpdates());

function renderUpdates() {
  const all = S.changes;
  const lastT = all.length ? Math.max(...all.map((e) => e.t)) : 0;
  const now = Date.now() / 1000;
  const since = { last: lastT, '24h': now - 86400, '7d': now - 7 * 86400, '30d': now - 30 * 86400 }[U.range];
  let evs = all.filter((e) => e.t >= since);
  const grouped = $('#upd-group').checked && U.range !== 'last';

  if (grouped) {
    const m = new Map();
    for (const e of [...evs].sort((a, b) => a.t - b.t)) {
      const g = m.get(e.id);
      if (!g) m.set(e.id, { ...e, n: 1 });
      else {
        g.to = e.to;
        g.t = e.t;
        g.n++;
        if (e.k === 'gone') g.k = 'gone';
        else if (g.k === 'gone' && e.k === 'new') g.k = g.from != null ? 'x' : 'new';
      }
    }
    evs = [];
    for (const g of m.values()) {
      if (g.k === 'gone' || g.k === 'new') { evs.push(g); continue; }
      if (g.k === 'x') g.to = S.byId.get(g.id)?.a ?? g.to;
      if (g.from === g.to) continue; // 上がって下がって元どおり
      g.k = g.to > g.from ? 'up' : 'down';
      evs.push(g);
    }
  }
  if (U.kind !== 'all') evs = evs.filter((e) => e.k === U.kind);

  const sort = $('#upd-sort').value;
  const absd = (e) => Math.abs((e.to ?? 0) - (e.from ?? 0));
  const pct = (e) => (e.from && e.to != null ? Math.abs(e.to - e.from) / e.from : e.k === 'new' ? 0 : 0);
  const cmp = {
    time: (a, b) => b.t - a.t || absd(b) - absd(a),
    abs: (a, b) => absd(b) - absd(a),
    pct: (a, b) => pct(b) - pct(a),
    price: (a, b) => (b.to ?? b.from) - (a.to ?? a.from),
  }[sort];
  evs.sort(cmp);

  const cnt = evs.reduce((o, e) => ((o[e.k] = (o[e.k] || 0) + 1), o), {});
  const label = U.range === 'last' ? (lastT ? `${fmtTime(lastT)} の更新` : 'まだ変化の記録がありません（初回取得のあと、次の更新から記録されます）') : { '24h': '24時間', '7d': '7日間', '30d': '30日間' }[U.range];
  $('#upd-summary').innerHTML = lastT || U.range !== 'last'
    ? `${label}：<span class="up">↑${cnt.up || 0}</span>　<span class="down">↓${cnt.down || 0}</span>　<span class="new">新着${cnt.new || 0}</span>　<span class="gone">終了${cnt.gone || 0}</span>`
    : label;

  let html = '';
  let lastHead = null;
  for (const e of evs.slice(0, U.limit)) {
    const c = S.byId.get(e.id);
    if (!c) continue;
    if (sort === 'time' && !grouped && U.range !== 'last') {
      const h = fmtTime(e.t);
      if (h !== lastHead) html += `<div class="group-h">${h}</div>`;
      lastHead = h;
    }
    html += itemHtml(c, eventRight(e), KIND_TAG[e.k]);
  }
  if (evs.length > U.limit) html += `<button class="more" id="upd-more">もっと見る（残り${evs.length - U.limit}件）</button>`;
  if (!evs.length && (lastT || U.range !== 'last')) html = '<div class="summary">この条件の変化はありません</div>';
  $('#upd-list').innerHTML = html;
  $('#upd-more')?.addEventListener('click', () => ((U.limit += 300), renderUpdates()));
}

/* ---------------- さがす ---------------- */
const Q = { limit: 100 };
function fillRarity() {
  const sel = $('#q-rarity');
  const cur = sel.value;
  const rs = [...new Set(S.cards.map((c) => c.r).filter(Boolean))].sort();
  sel.innerHTML = '<option value="">レアリティ：すべて</option>' + rs.map((r) => `<option ${r === cur ? 'selected' : ''}>${esc(r)}</option>`).join('');
}
function renderSearch(reset) {
  if (reset) Q.limit = 100;
  const words = $('#q').value.split(/[\s　]+/).map(norm).filter(Boolean);
  const rar = $('#q-rarity').value;
  let list = S.cards.filter((c) => (!rar || c.r === rar) && words.every((w) => c._s.includes(w)));
  const s = $('#q-sort').value;
  if (s === 'asc') list = [...list].sort((a, b) => a.a - b.a);
  if (s === 'updated') list = [...list].sort((a, b) => (a.u < b.u ? 1 : -1));
  $('#q-summary').textContent = `${list.length.toLocaleString()}件`;
  $('#q-list').innerHTML = list.slice(0, Q.limit).map((c) => itemHtml(c, `<div class="now">${yen(c.a)}</div>`)).join('');
  $('#q-more').hidden = list.length <= Q.limit;
}
let qTimer;
$('#q').addEventListener('input', () => (clearTimeout(qTimer), (qTimer = setTimeout(() => renderSearch(true), 150))));
$('#q-rarity').addEventListener('change', () => renderSearch(true));
$('#q-sort').addEventListener('change', () => renderSearch(true));
$('#q-more').addEventListener('click', () => ((Q.limit += 200), renderSearch()));

/* ---------------- 在庫 ---------------- */
const K = { mode: 'low', low: 'all', days: '3', limit: 100, min: { low: '0', sold: '500' }, sort: { low: 'price', sold: 'count' } };
const K_SORTS = {
  low: [['price', '買取価格が高い順'], ['recent', '最近1枚以下になった順'], ['sold', '7日で売れた枚数順']],
  sold: [['count', '売れた枚数が多い順'], ['rate', '在庫が減った割合が大きい順'], ['price', '買取価格が高い順']],
};
function stockControls() {
  $('#st-low').hidden = K.mode !== 'low';
  $('#st-days').hidden = K.mode !== 'sold';
  $('#st-min').value = K.min[K.mode];
  $('#st-sort').innerHTML = K_SORTS[K.mode].map(([v, l]) => `<option value="${v}" ${v === K.sort[K.mode] ? 'selected' : ''}>${l}</option>`).join('');
}
function renderStock(reset) {
  if (reset) K.limit = 100;
  if (!S.stock) {
    $('#st-summary').textContent = '在庫の記録がまだありません';
    $('#st-list').innerHTML = '';
    $('#st-more').hidden = true;
    return;
  }
  const min = +K.min[K.mode], sort = K.sort[K.mode];
  const di = { 1: 3, 3: 4, 7: 5 }[K.days];
  const { fetchedAt, startedAt } = S.stock;
  let rows = S.cards.map((c) => ({ c, s: stockOf(c) })).filter(({ c, s }) => s && c.a >= min);
  let right;
  if (K.mode === 'low') {
    rows = rows.filter(({ s }) => s[0] <= 1 && (K.low === 'all' || s[0] === +K.low));
    right = ({ c, s }) => `<div class="now">${yen(c.a)}</div>${s[2] ? `<div class="sub2">${ago(s[2])}に1枚以下</div>` : ''}${s[5] ? `<div class="sub2">7日で${s[5]}枚売れた</div>` : ''}`;
  } else {
    rows = rows.filter(({ s }) => s[di] > 0);
    right = ({ c, s }) => `<div class="sold">${s[di]}枚 売れた</div><div class="sub2">買取 ${yen(c.a)}</div>`;
  }
  const rate = (s) => s[di] / (s[di] + s[0]);
  const byPrice = (a, b) => b.c.a - a.c.a;
  rows.sort({
    price: byPrice,
    recent: (a, b) => b.s[2] - a.s[2] || byPrice(a, b),
    sold: (a, b) => b.s[5] - a.s[5] || byPrice(a, b),
    count: (a, b) => b.s[di] - a.s[di] || byPrice(a, b),
    rate: (a, b) => rate(b.s) - rate(a.s) || b.s[di] - a.s[di] || byPrice(a, b),
  }[sort]);
  const old = Date.now() / 1000 - fetchedAt > 26 * 3600;
  let sum = `${rows.length.toLocaleString()}件 ・ <span class="${old ? 'up' : ''}">在庫チェック ${fmtTime(fetchedAt)}</span>`;
  // 記録が期間に足りないうちは、いつからの数かを出す
  if (K.mode === 'sold' && fetchedAt - startedAt < K.days * 86400) sum += ` ・ ${fmtTime(startedAt)}からの記録`;
  $('#st-summary').innerHTML = sum;
  $('#st-list').innerHTML = rows.slice(0, K.limit).map((r) => itemHtml(r.c, right(r))).join('') || '<div class="summary">この条件のカードはありません</div>';
  $('#st-more').hidden = rows.length <= K.limit;
}
chipGroup('st-mode', (v) => ((K.mode = v), stockControls(), renderStock(true)));
chipGroup('st-low', (v) => ((K.low = v), renderStock(true)));
chipGroup('st-days', (v) => ((K.days = v), renderStock(true)));
$('#st-min').addEventListener('change', (ev) => ((K.min[K.mode] = ev.target.value), renderStock(true)));
$('#st-sort').addEventListener('change', (ev) => ((K.sort[K.mode] = ev.target.value), renderStock(true)));
$('#st-more').addEventListener('click', () => ((K.limit += 200), renderStock()));
stockControls();

/* ---------------- カードの詳細 ---------------- */
document.addEventListener('click', (ev) => {
  const it = ev.target.closest('.item[data-id]');
  if (it) openDetail(+it.dataset.id);
});
$('#modal-close').addEventListener('click', () => ($('#modal').hidden = true));
$('#modal').addEventListener('click', (ev) => ev.target.id === 'modal' && ($('#modal').hidden = true));

async function openDetail(id) {
  const c = S.byId.get(id);
  if (!c) return;
  const live = S.cards.includes(c);
  const others = (S.byModel.get(c.m) || []).filter((x) => x.id !== c.id);
  const evs = S.changes.filter((e) => e.id === id).sort((a, b) => b.t - a.t);
  const st = live && stockOf(c);
  $('#modal-body').innerHTML = `
    <div class="detail-top">
      <img src="${imageUrl(c.i)}" alt="">
      <div>
        <h2>${esc(c.n)}</h2>
        <div class="bigprice">${live ? yen(c.a) : `<span class="gone">掲載終了（最後 ${yen(c.a)}）</span>`}</div>
        <div class="kv">
          ${c.m ? `型番：${esc(c.m)}<br>` : ''}${c.r ? `レアリティ：${esc(c.r)}<br>` : ''}${c.x ? `種類：${esc(c.x)}<br>` : ''}
          ${c.e ? `色：${esc(c.e)}<br>` : ''}${c.p ? `収録：${esc(c.p)}<br>` : ''}
          サイトの更新：${esc((c.u || '').slice(0, 16).replace('T', ' '))}
        </div>
      </div>
    </div>
    <svg class="chart" id="chart"></svg>
    <h3>価格の記録</h3><div class="hist" id="hist"><span class="spinner"></span></div>
    ${st ? `<h3>販売サイトの在庫（状態A）</h3>
    <div class="stk">${stockText(st[0])}　販売 ${yen(st[1])}　売れた枚数 24時間 <b>${st[3]}</b>・3日 <b>${st[4]}</b>・7日 <b>${st[5]}</b></div>
    <div class="hist" id="st-hist"></div>
    <p class="note"><a href="https://www.cardrush-op.jp/product/${c.i}" target="_blank" rel="noopener">販売ページを見る ↗</a></p>` : ''}
    ${others.length ? `<h3>同じ型番のほかの種類（${others.length}）</h3><div class="list" style="padding:0">${others.map((o) => itemHtml(o, `<div class="now">${yen(o.a)}</div>`)).join('')}</div>` : ''}
    <p class="note"><a href="https://cardrush.media/onepiece/buying_prices?name=${encodeURIComponent(c.n)}&model_number=${encodeURIComponent(c.m)}" target="_blank" rel="noopener">カードラッシュで見る ↗</a></p>`;
  $('#modal').hidden = false;
  $('#modal .sheet').scrollTop = 0;

  if (!S.history) {
    try { S.history = await getJson('data/history.json'); } catch { S.history = {}; }
  }
  if (st) {
    const box = $('#st-hist'); // 読んでいる間に別のカードを開いても、そちらには書かない
    if (!S.stockLog) S.stockLog = await getJson('data/stock-log.json').catch(() => ({}));
    box.innerHTML = [...(S.stockLog[c.i] || [])].reverse().slice(0, 30).map(([t, q], k, arr) => {
      const d = arr[k + 1] ? q - arr[k + 1][1] : 0;
      return `<div><span>${fmtTime(t)}</span><span>${q}枚 ${d ? `<span class="${d > 0 ? 'down' : 'up'}">${d > 0 ? '+' : ''}${d}</span>` : ''}</span></div>`;
    }).join('');
  }
  const h = S.history[id] || [];
  const pts = [...h];
  if (live && pts.length) pts.push([Math.max(S.fetchedAt, pts.at(-1)[0]), c.a]);
  drawChart($('#chart'), pts);
  const gone = evs.find((e) => e.k === 'gone');
  $('#hist').innerHTML =
    (gone ? `<div><span>${fmtTime(gone.t)}</span><span class="gone">掲載終了</span></div>` : '') +
    [...h].reverse().map(([t, a], k, arr) => {
      const prev = arr[k + 1];
      const d = prev ? a - prev[1] : 0;
      return `<div><span>${fmtTime(t)}</span><span>${yen(a)} ${prev ? `<span class="${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d.toLocaleString()}</span>` : '<span class="note">（記録開始）</span>'}</span></div>`;
    }).join('') || '<div class="note">まだ記録がありません</div>';
}

const short = (v) => (v >= 10000 ? `${(v / 10000).toLocaleString('ja-JP', { maximumFractionDigits: v >= 1e6 ? 0 : 1 })}万` : Math.round(v).toLocaleString());
function drawChart(svg, pts) {
  const W = svg.clientWidth || 340, H = 170, P = { l: 52, r: 10, t: 10, b: 22 };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  if (pts.length < 2) {
    svg.innerHTML = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle">値段が変わるとグラフが出ます</text>`;
    return;
  }
  const t0 = pts[0][0], t1 = pts.at(-1)[0] || t0 + 1;
  let lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  if (lo === hi) { lo *= 0.9; hi *= 1.1; }
  const pad = (hi - lo) * 0.1; lo = Math.max(0, lo - pad); hi += pad;
  const x = (t) => P.l + ((t - t0) / (t1 - t0 || 1)) * (W - P.l - P.r);
  const y = (v) => P.t + (1 - (v - lo) / (hi - lo)) * (H - P.t - P.b);
  let d = `M${x(pts[0][0])},${y(pts[0][1])}`;
  for (let k = 1; k < pts.length; k++) d += ` H${x(pts[k][0])} V${y(pts[k][1])}`;
  const ticks = [lo, (lo + hi) / 2, hi];
  svg.innerHTML =
    ticks.map((v) => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="#2c303b"/><text x="${P.l - 6}" y="${y(v) + 3}" text-anchor="end">${short(v)}</text>`).join('') +
    `<path d="${d}" fill="none" stroke="#f0b429" stroke-width="2"/>` +
    pts.map((p) => `<circle cx="${x(p[0])}" cy="${y(p[1])}" r="2.5" fill="#f0b429"/>`).join('') +
    `<text x="${P.l}" y="${H - 6}">${fmtTime(t0)}</text><text x="${W - P.r}" y="${H - 6}" text-anchor="end">${fmtTime(t1)}</text>`;
}

/* ---------------- タブ ---------------- */
let currentTab = 'updates';
$('.tabs').addEventListener('click', (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  currentTab = b.dataset.tab;
  $$('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${currentTab}`));
  if (currentTab === 'updates') markSeen();
  if (currentTab === 'scan') scanModule().then((m) => m.prepare(S));
  window.scrollTo(0, 0);
});
function markSeen() {
  const lastT = S.changes.length ? Math.max(...S.changes.map((e) => e.t)) : 0;
  localStorage.setItem('seenT', String(Math.max(lastT, 1)));
  $('#badge').hidden = true;
}

// スキャン画面のプログラムは先に読んでおく（開いてすぐ写真を選んでも取りこぼさないように）
let scanP = null;
const scanModule = () => (scanP ||= import('./scan.js'));

loadData()
  .then(() => {
    scanModule().then((m) => m.bind?.(S));
    if (currentTab === 'updates') markSeen();
  })
  .catch((e) => {
    $('#status').textContent = `データを読めませんでした：${e.message}`;
  });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

export { S, openDetail, itemHtml, yen, esc, cardSub };
