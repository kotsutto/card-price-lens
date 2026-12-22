// app/ と data/ をまとめて _site/ に置く（GitHub Pages に出すもの）
import fs from 'node:fs/promises';
const OUT = '_site';
await fs.rm(OUT, { recursive: true, force: true });
await fs.cp('app', OUT, { recursive: true });
await fs.mkdir(`${OUT}/data`, { recursive: true });
for (const f of ['cards.json', 'changes.json', 'history.json', 'meta.json', 'emb.json', 'emb.bin', 'patch.bin', 'stock.json', 'stock-log.json']) {
  await fs.copyFile(`${process.env.DATA_DIR || 'data'}/${f}`, `${OUT}/data/${f}`).catch(() => console.warn(`${f} なし`));
}
await fs.writeFile(`${OUT}/.nojekyll`, '');
console.log('built', OUT);
