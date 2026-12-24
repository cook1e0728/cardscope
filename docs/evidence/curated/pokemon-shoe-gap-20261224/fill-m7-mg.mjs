#!/usr/bin/env node
// M7、MG 官方匯入後補中文名（M7 取台版官方同號、MG 取站內官方同名）與官方卡圖外連（ADR 0031），並替 MG 指定 TCGCSV 系列（代號和 2013 年的 MG 重複）。只填空白，可重跑。
// 用法（repo 根目錄）：node --env-file=.env.local docs/evidence/curated/pokemon-shoe-gap-20261224/fill-m7-mg.mjs --apply
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rows = JSON.parse(readFileSync(new URL('./m7-mg-names-images.json', import.meta.url), 'utf8'));
const src = `jsonb_to_recordset('${JSON.stringify(rows).replaceAll("'", "''")}'::jsonb) p(id text, official text, ja text, zh text, basis text, image text)`;
const queries = {
  中文名: `with u as (update public.tcg_cards c set name_zh = p.zh, search_text = p.zh || ' ' || c.search_text, updated_at = now(), metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object('nameZhBasis', p.basis, 'nameZhRule', 'shoe-gap-20261224')
    from ${src} where c.id = p.id and c.name_ja = p.ja and c.provider_id = p.official and nullif(btrim(c.name_zh), '') is null returning c.id) select count(*) n from u;`,
  卡圖: `with i as (insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
    select c.id, c.canonical_id, 'ja-JP', 'pokemon-card-official-jp', 'https://www.pokemon-card.com' || p.image, 'https://www.pokemon-card.com/card-search/details.php/card/' || p.official || '/regu/all', true, 'not-provided', 'ADR 0031'
    from ${src} join public.tcg_cards c on c.id = p.id and c.provider_id = p.official where not exists (select 1 from public.card_images e where e.card_id = c.id) returning card_id) select count(*) n from i;`,
  對價系列: `with u as (update public.tcg_series set metadata = coalesce(metadata, '{}'::jsonb) || '{"tcgplayerGroupId": 24945}'::jsonb, updated_at = now() where id = 'pokemon-official-ja-mg' and metadata->>'tcgplayerGroupId' is null returning id) select count(*) n from u;`
};
if (process.argv.includes('--apply')) {
  const dir = mkdtempSync(join(tmpdir(), 'fill-m7-')), file = join(dir, 'q.sql');
  try {
    for (const [what, query] of Object.entries(queries)) {
      writeFileSync(file, query);
      console.log(what, execFileSync(process.execPath, [fileURLToPath(new URL('../../../../scripts/run-sql.mjs', import.meta.url)), file], { encoding: 'utf8' }).trim());
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else console.log(`${rows.length} 張，加 --apply 才寫入`);
