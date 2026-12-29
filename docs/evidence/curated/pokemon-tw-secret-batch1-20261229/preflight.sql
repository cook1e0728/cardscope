select distinct
  -- 上線前唯讀檢查：主庫這 9 個系列裡，卡號正規化後落在這 179 個號碼的既有卡與版本。預期 0 筆；有任何一筆就不要套用。套用後再跑仍是 0 筆（這一批自己不算）。
  -- 0 筆不代表一定能套用：系列張數、稀有度表、中文名、同 id 由正式 SQL 自己檢查，不合就整批停下。
  -- 執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-secret-batch1-20261229/preflight.sql --read-only
  -- 比對條件和 supabase/migrations/20261229150000_pokemon_tw_secret_batch1.sql 的「已有同號的卡或版本」相同，要一起改。
  p.code || '-' || p.num target, x.source_table, x.card_id, x.num stored_number, x.provider_id, x.source, (select name_zh from public.tcg_cards where id = x.card_id) name_zh
from (select x.code, lpad(n::text, 3, '0') num from (values ('S12', 115, 125), ('S12a', 259, 262), ('S11', 101, 127), ('S11a', 69, 94), ('S10a', 72, 99), ('S10b', 72, 81), ('S10b', 83, 88), ('S10b', 90, 93), ('S10P', 68, 88), ('S10D', 68, 88), ('S4', 101, 121)) x(code, lo, hi) cross join generate_series(x.lo, x.hi) n) p
join (
    select r.*, v.code, ltrim(substring(regexp_replace(
        lower(regexp_replace(normalize(case when normalize(r.num, NFKC) ~ '[0-9]' then r.num else r.provider_id end, NFKC), '[[:space:]]+', '', 'g')),
        '^.*' || v.code || '(?=[^0-9a-z]*[0-9])', '') from '[0-9]+'), '0') bare
    from (
      select 'tcg_cards' source_table, c.id card_id, c.series_id, null::text card_series_id, null::text set_code, c.official_card_number num, c.provider_id, c.source, c.metadata
        from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-s12', 'pokemon-tcgdex-tw-s12a', 'pokemon-tcgdex-tw-s11', 'pokemon-tcgdex-tw-s11a', 'pokemon-tcgdex-tw-s10a', 'pokemon-tcgdex-tw-s10b', 'pokemon-tcgdex-tw-s10p', 'pokemon-tcgdex-tw-s10d', 'pokemon-tcgdex-tw-s4')
      union all select 'tcg_printings', t.card_id, t.series_id, c.series_id, case when t.region = 'TW' then lower(regexp_replace(normalize(t.local_set_code, NFKC), '[[:space:]]+', '', 'g')) end,
        t.local_card_number, t.provider_id, t.source, t.metadata from public.tcg_printings t left join public.tcg_cards c on c.id = t.card_id
    ) r cross join (values ('s12'), ('s12a'), ('s11'), ('s11a'), ('s10a'), ('s10b'), ('s10p'), ('s10d'), ('s4')) v(code)
    where v.code = r.set_code or 'pokemon-tcgdex-tw-' || v.code in (r.series_id, r.card_series_id)
  ) x on x.code = lower(p.code) and x.bare = ltrim(p.num, '0')
where x.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch1-20261229'
order by 1, 2, 3;
