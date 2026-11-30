-- 寶可夢日版本卡沒有自己卡圖的卡，給 official-jp-images 工作從日本官方卡片搜尋補外連圖（ADR 0031，2026-12-01）。
-- 更新自 20261126090000_image_official_jp_targets.sql：
--   1. 排除日本官方卡片搜尋沒有收錄的 DP 以前舊世代（依 providers/pokemon-jp-manifest.mjs 與 scripts/import-pokemon-jp-series.sh，TCGdex 舊世代 series id 為 pokemon-tcgdex-ja-<lower(code)>；WCP 官網有收錄故不排除；不用 e% 避免誤傷 ep08）。
--   2. card_images 中 rights_note 含 stand-in: 的借用圖仍算缺圖。
--   3. 排序改成新系列優先（release_date desc nulls last, id）。
create or replace function public.image_official_jp_targets(p_limit integer default 100)
returns table(series_id text, official_code text, cards jsonb)
language sql
stable
set search_path to ''
as $$
  with missing as (
    select c.id, c.canonical_id, c.series_id, c.official_card_number, c.name_ja
    from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
    where c.game_id = 'pokemon' and s.region = 'JP' and coalesce(c.name_ja, '') <> ''
      and s.id not like 'pokemon-tcgdex-ja-pmcg%'
      and s.id not like 'pokemon-tcgdex-ja-adv%'
      and s.id not like 'pokemon-tcgdex-ja-pcg%'
      and s.id not like 'pokemon-tcgdex-ja-neo%'
      and s.id not like 'pokemon-tcgdex-ja-vs%'
      and s.id not like 'pokemon-tcgdex-ja-web%'
      and s.id not in (
        'pokemon-tcgdex-ja-e1',
        'pokemon-tcgdex-ja-e2',
        'pokemon-tcgdex-ja-e3',
        'pokemon-tcgdex-ja-e4',
        'pokemon-tcgdex-ja-e5',
        'pokemon-tcgdex-ja-gym1',
        'pokemon-tcgdex-ja-gym2',
        'pokemon-tcgdex-ja-play'
      )
      and not exists (
        select 1 from public.card_images i
        where i.card_id = c.id
          and i.image_url is not null
          and coalesce(i.rights_note, '') not like '%stand-in:%'
      )
      and not exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.image_url is not null)
  )
  select s.id, s.official_code,
    jsonb_agg(jsonb_build_object('id', m.id, 'canonicalId', m.canonical_id, 'number', m.official_card_number, 'nameJa', m.name_ja) order by m.id)
  from missing m join public.tcg_series s on s.id = m.series_id
  where coalesce(s.official_code, '') <> ''
  group by s.id, s.official_code, s.release_date
  order by s.release_date desc nulls last, s.id
  limit least(greatest(coalesce(p_limit, 100), 1), 500);
$$;

revoke all on function public.image_official_jp_targets(integer) from public, anon, authenticated;
grant execute on function public.image_official_jp_targets(integer) to service_role;

-- 回滾：重新執行 supabase/migrations/20261126090000_image_official_jp_targets.sql 的定義即可還原：
-- create or replace function public.image_official_jp_targets(p_limit integer default 100)
-- returns table(series_id text, official_code text, cards jsonb)
-- language sql
-- stable
-- set search_path to ''
-- as $$
--   with missing as (
--     select c.id, c.canonical_id, c.series_id, c.official_card_number, c.name_ja
--     from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
--     where c.game_id = 'pokemon' and s.region = 'JP' and coalesce(c.name_ja, '') <> ''
--       and not exists (select 1 from public.card_images i where i.card_id = c.id and i.image_url is not null)
--       and not exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.image_url is not null)
--   )
--   select s.id, s.official_code,
--     jsonb_agg(jsonb_build_object('id', m.id, 'canonicalId', m.canonical_id, 'number', m.official_card_number, 'nameJa', m.name_ja) order by m.id)
--   from missing m join public.tcg_series s on s.id = m.series_id
--   where coalesce(s.official_code, '') <> ''
--   group by s.id, s.official_code
--   order by s.id
--   limit least(greatest(coalesce(p_limit, 100), 1), 500);
-- $$;
