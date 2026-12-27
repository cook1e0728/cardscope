select distinct
  -- 上線前唯讀檢查：主庫 SC2a、SC2b 裡，卡號正規化後落在這 53 個號碼的既有卡與版本。預期 0 筆；有任何一筆就不要套用試點 SQL。
  -- 0 筆不代表一定能套用：這裡只查同號。同 id 的別張卡、孤立的作品列、系列張數、稀有度表、中文名由正式 SQL 自己檢查，不合就整批停下，以正式 SQL 為準。
  -- 執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-sc2-20261227/preflight.sql --read-only
  -- 比對條件和 supabase/migrations/20261227230000_pokemon_tw_sc2_pilot.sql 的「已有同號的卡或版本」相同，要一起改。
  p.code || '-' || p.num target, x.source_table, x.card_id, x.num stored_number, x.provider_id, x.source, (select name_zh from public.tcg_cards where id = x.card_id) name_zh
from (select 'SC2a' code, n::text num from generate_series(146, 170) n union all select 'SC2b', n::text from generate_series(145, 172) n) p
join (
  select r.*, v.code, ltrim(substring(regexp_replace(
      lower(regexp_replace(normalize(case when normalize(r.num, NFKC) ~ '[0-9]' then r.num else r.provider_id end, NFKC), '[[:space:]]+', '', 'g')),
      '^.*' || v.code || '(?=[^0-9a-z]*[0-9])', '') from '[0-9]+'), '0') bare
  from (
    select 'tcg_cards' source_table, c.id card_id, c.series_id, null::text card_series_id, null::text set_code, c.official_card_number num, c.provider_id, c.source, c.metadata
      from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-sc2a', 'pokemon-tcgdex-tw-sc2b')
    union all select 'tcg_printings', t.card_id, t.series_id, c.series_id, case when t.region = 'TW' then lower(regexp_replace(normalize(t.local_set_code, NFKC), '[[:space:]]+', '', 'g')) end,
      t.local_card_number, t.provider_id, t.source, t.metadata from public.tcg_printings t left join public.tcg_cards c on c.id = t.card_id
  ) r cross join (values ('sc2a'), ('sc2b')) v(code)
  where v.code = r.set_code or 'pokemon-tcgdex-tw-' || v.code in (r.series_id, r.card_series_id)
) x on x.code = lower(p.code) and x.bare = p.num
where x.metadata->>'curatedBatch' is distinct from 'pokemon-tw-sc2-pilot-20261227'
order by 1, 2, 3;
