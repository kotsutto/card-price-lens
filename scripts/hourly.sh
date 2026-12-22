#!/usr/bin/env bash
# 毎時の価格更新（Claude の定期タスクから動かす。GitHub の実行環境は cardrush に断られることが多いため）
#   1. data ブランチを取り出す  2. 価格と在庫を取得  3. 新しいカードの特徴を計算
#   4. data ブランチに保存     5. GitHub Actions で公開だけする（取得はとばす）
# 使い方：リポジトリの中で  bash scripts/hourly.sh
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=kotsutto/card-price-lens
export NODE_USE_ENV_PROXY=1   # この環境では Node の通信もプロキシを通す

[ -d node_modules/sharp ] || npm ci --omit=dev --no-audit --no-fund >/dev/null

rm -rf data && mkdir data
git fetch -q --depth 1 origin data
git archive FETCH_HEAD | tar -x -C data
before=$(node -e "console.log(require('./data/meta.json').fetchedAt||'')" 2>/dev/null || true)

# 販売サイトの在庫（状態A）も同時に取る。失敗しても価格の更新は続ける
MIN_AGE_MIN=${MIN_AGE_MIN:-40} node scripts/stock.js & stock_pid=$!
trap 'kill $stock_pid 2>/dev/null || true' EXIT
MIN_AGE_MIN=${MIN_AGE_MIN:-40} node scripts/scrape.js
after=$(node -e "console.log(require('./data/meta.json').fetchedAt||'')")
if [ "$before" = "$after" ]; then echo "RESULT: 取得しなかった（前回から時間がたっていない）"; exit 0; fi
node scripts/embed.js
wait $stock_pid || echo "在庫は取れなかった（前回の在庫のまま公開する）"

tmp=$(mktemp -d)
cp -r data/. "$tmp/"
( cd "$tmp" && git init -q && git checkout -q --orphan data-hourly && git add -A &&
  git -c user.name="card-price-lens-bot" -c user.email="noreply@users.noreply.github.com" commit -q -m "data $(date -u +%Y-%m-%dT%H:%MZ)" &&
  git push -q -f "$(cd - >/dev/null && git remote get-url origin)" HEAD:refs/heads/data )
rm -rf "$tmp"

gh api -X POST "repos/$REPO/actions/workflows/update.yml/dispatches" -f ref=main -F 'inputs[skip_scrape]=true'
node -e "const m=require('./data/meta.json');console.log('RESULT: OK', JSON.stringify(m))"
