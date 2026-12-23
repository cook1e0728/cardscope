#!/usr/bin/env node
// 補上次缺的中文名與卡圖（fill.json）。只填空白欄位、metadata 只合併，可重跑。
// 用法（repo 根目錄）：node --env-file=.env.local docs/evidence/curated/pokemon-old-20261224/fill.mjs [--apply]
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const { names, images } = JSON.parse(readFileSync(new URL('./fill.json', import.meta.url), 'utf8'));
const lit = rows => `'${JSON.stringify(rows).replaceAll("'", "''")}'::jsonb`;
const queries = {
  names: `with u as (update public.tcg_cards c set name_zh = p.zh, updated_at = now(),
    metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object('nameZhBasis', 'derived-tw-official-prefix', 'nameZhRule', 'm6a-prefix-20261224')
  from jsonb_to_recordset(${lit(names)}) as p(id text, ja text, zh text)
  where c.id = p.id and c.name_ja = p.ja and c.game_id = 'pokemon' and nullif(btrim(c.name_zh), '') is null returning c.id) select count(*) n from u;`,
  images: `with i as (insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select c.id, c.canonical_id, 'ja-JP', 'tcgplayer', 'https://product-images.tcgplayer.com/fit-in/400x400/' || c.provider_id || '.jpg', 'https://www.tcgplayer.com/product/' || c.provider_id, true, 'not-provided', 'ADR 0031 curated pokemon-old-20261224'
  from public.tcg_cards c join jsonb_array_elements_text(${lit(images)}) x(id) on x.id = c.id
  where c.source = 'tcgplayer' and not exists (select 1 from public.card_images e where e.card_id = c.id) returning card_id) select count(*) n from i;`
};
console.log(`中文名 ${names.length}、卡圖 ${images.length}`);
if (process.argv.includes('--apply')) {
  const dir = mkdtempSync(join(tmpdir(), 'pokemon-fill-')), file = join(dir, 'q.sql');
  for (const [what, query] of Object.entries(queries)) {
    writeFileSync(file, query);
    console.log(what, execFileSync(process.execPath, [fileURLToPath(new URL('../../../../scripts/run-sql.mjs', import.meta.url)), file], { encoding: 'utf8' }).trim());
  }
  rmSync(dir, { recursive: true, force: true });
}
