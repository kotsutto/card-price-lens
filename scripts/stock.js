// カードラッシュの販売サイトの在庫数（状態Aのカードだけ）を記録する。
//   data/stock.json     … { fetchedAt, startedAt, items: { 商品番号: [在庫, 販売価格, 1枚以下になった時刻, 24時間・3日・7日で減った枚数] } }
//   data/stock-log.json … { 商品番号: [[時刻, 在庫], ...] }（在庫が変わったときだけ追記、直近 KEEP_DAYS 日）
// 商品番号は買取表の画像番号（cards.json の i）と同じ。
// 状態A = 商品名の頭に〔状態A-〕〔PSA10鑑定済〕などが付いていないもの（サイトの「カードの状態表記について」より）
import fs from 'node:fs/promises';
import path from 'node:path';

const DATA_DIR = process.env.DATA_DIR || 'data';
const KEEP_DAYS = 30;
const LANES = 3, WAIT_MS = 700; // 同時に3つまで、間をあけて読む
const MAX_CHECK = 60; // 一覧から消えた商品を1つずつ確かめる数の上限
const UA = 'Mozilla/5.0 (compatible; card-price-lens/1.0)';
const BASE = 'https://www.cardrush-op.jp';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getHtml(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ja' }, signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (e) {
      if (attempt >= 3) throw new Error(`${url}: ${e.message}`);
      await sleep(5000 * attempt);
    }
  }
}

const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#0?39);/g, (_, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[k] || "'");
// 「在庫数 1,234枚」→ 1234、「在庫なし」→ 0、数がわからないもの → null
export function parseStock(s) {
  if (/在庫なし/.test(s)) return 0;
  const m = s.match(/在庫数\s*([\d,]+)/);
  return m ? +m[1].replace(/,/g, '') : null;
}
export const isStateA = (name) => !/^\s*[〔\[［]/.test(name) && /【.*】\s*\{.*\}/.test(name) && !name.includes('【サプライ】');

export function parseList(html) {
  const out = [];
  for (const b of html.split('<li class="list_item_cell').slice(1)) {
    const id = b.match(/data-product-id="(\d+)"/), n = b.match(/class="goods_name">([\s\S]*?)<\/span>/);
    const st = b.match(/<p class="stock[^"]*">([\s\S]*?)<\/p>/), p = b.match(/class="figure">([\d,]+)/);
    if (!id || !n || !st) continue;
    out.push({ id: +id[1], n: unesc(n[1]).trim(), q: parseStock(st[1]), p: p ? +p[1].replace(/,/g, '') : null });
  }
  const last = Math.max(1, ...[...html.matchAll(/[?&;]page=(\d+)/g)].map((m) => +m[1]));
  return { items: out, last };
}

// since より後に減った枚数の合計（増えた分は買い取りなどの補充なので数えない）
export function soldSince(log, since) {
  let n = 0;
  for (let k = 1; k < log.length; k++) if (log[k][0] > since) n += Math.max(0, log[k - 1][1] - log[k][1]);
  return n;
}

// 前の記録（prev, log）に今回の在庫 now: Map(id → {q, p}) を重ねる
export function update(prev, log, now, t) {
  const cutoff = t - KEEP_DAYS * 86400;
  const items = {};
  for (const [id, { q, p }] of now) {
    const old = prev?.items[id];
    const h = (log[id] ||= []);
    if (!h.length || h.at(-1)[1] !== q) h.push([t, q]);
    while (h.length > 1 && h[1][0] <= cutoff) h.shift(); // 期間の最初の時点の数は残す
    const low = q > 1 ? 0 : old && old[0] > 1 ? t : old?.[2] || 0; // 0 = 記録を始める前から
    items[id] = [q, p, low, ...[1, 3, 7].map((d) => soldSince(h, t - d * 86400))];
  }
  for (const id of Object.keys(log)) if (!items[id]) delete log[id];
  return { fetchedAt: t, startedAt: prev?.startedAt ?? t, items };
}

const readJson = async (f, d) => { try { return JSON.parse(await fs.readFile(path.join(DATA_DIR, f), 'utf8')); } catch { return d; } };

async function main() {
  const t = Math.floor(Date.now() / 1000);
  const prev = await readJson('stock.json', null);
  const minAge = +(process.env.MIN_AGE_MIN || 0);
  if (prev && t - prev.fetchedAt < minAge * 60) return console.log('在庫：前回から時間がたっていないので取りにいかない');

  // ふだんは在庫がある商品だけを読む（約85ページ）。初回は在庫なしも全部読む（約160ページ）
  const url = (p) => `${BASE}/product-list?num=100&sort=price${prev ? '&available=1' : ''}&page=${p}`;
  const seen = new Map();
  let total = 0;
  const add = (html) => { const r = parseList(html || ''); for (const x of r.items) seen.set(x.id, x); total += r.items.length; return r; };
  const { last } = add(await getHtml(url(1)));
  const pages = Array.from({ length: last - 1 }, (_, k) => k + 2);
  await Promise.all(Array.from({ length: LANES }, async () => {
    while (pages.length) { const p = pages.shift(); await sleep(WAIT_MS); add(await getHtml(url(p))); }
  }));
  // 作りが変わった・途中で切れたときは、全部「売り切れ」と記録しないよう止める
  if (total < (last - 1) * 95) throw new Error(`一覧が正しく読めない（${last}ページで${total}件）`);

  const now = new Map();
  for (const x of seen.values()) if (isStateA(x.n) && x.q != null) now.set(x.id, x);
  let checked = 0, kept = 0;
  if (prev) {
    const had = Object.entries(prev.items).filter(([, v]) => v[0] > 0).length;
    const have = [...now.values()].filter((x) => x.q > 0).length;
    if (have < had * 0.8) throw new Error(`在庫ありの件数が急に減った（${had} → ${have}）`);
    // 一覧にない商品：前から 0 ならそのまま。前は在庫があったものは、読んでいる間に
    // ページがずれて見落とした可能性があるので、商品ページで確かめる
    const gone = [];
    for (const [id, v] of Object.entries(prev.items)) {
      if (now.has(+id)) continue;
      if (v[0] > 0) gone.push([+id, v]); else now.set(+id, { q: 0, p: v[1] });
    }
    await Promise.all(Array.from({ length: LANES }, async () => {
     while (gone.length) {
      const [id, v] = gone.shift();
      let q = v[0]; // 確かめられなければ前の数のまま（次の回にまた確かめる）
      if (checked < MAX_CHECK) {
        checked++;
        await sleep(WAIT_MS);
        try {
          const html = await getHtml(`${BASE}/product/${id}`);
          const m = html?.match(/class="detail_section stock[^"]*">([\s\S]*?)<\/div>/);
          q = html == null ? 0 : (m && parseStock(m[1])) ?? q;
        } catch { kept++; }
      } else kept++;
      now.set(id, { q, p: v[1] });
     }
    }));
  }

  const log = await readJson('stock-log.json', {});
  const out = update(prev, log, now, t);
  await fs.writeFile(path.join(DATA_DIR, 'stock-log.json'), JSON.stringify(log));
  await fs.writeFile(path.join(DATA_DIR, 'stock.json'), JSON.stringify(out));
  const v = Object.values(out.items);
  console.log(`在庫：状態A ${v.length} 種類（なし ${v.filter((x) => x[0] === 0).length} / 1枚 ${v.filter((x) => x[0] === 1).length}）、${last} ページ、商品ページで確認 ${checked} 件、前の数のまま ${kept} 件`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error('在庫の取得に失敗:', e.message); process.exit(1); });
