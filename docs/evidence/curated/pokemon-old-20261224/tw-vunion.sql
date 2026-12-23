-- 台版 V-UNION 拼圖卡：台版官方每組四張各有卡號，站內原本只收每組第一張。補其餘 15 張，只新增、可重跑。
-- 官方把四張放在同一頁、同一張拼好的圖，所以四張外連同一張官方圖（不轉存）。
with sets(series_id, code, first_no, total, detail) as (values
  ('pokemon-tcgdex-tw-sp5', 'SP5', 1, 13, 2067), ('pokemon-tcgdex-tw-sp5', 'SP5', 5, 13, 2068), ('pokemon-tcgdex-tw-sp5', 'SP5', 9, 13, 2069),
  ('pokemon-tcgdex-tw-s8a', 'S8a', 25, 28, 2095), ('pokemon-tcgdex-tw-s8b', 'S8b', 56, 184, 5247)
), src as (
  select s.*, lpad((s.first_no + k)::text, 3, '0') num, f.name_ja, f.name_zh, f.name_en
  from sets s cross join generate_series(1, 3) k
  join public.tcg_cards f on f.id = s.series_id || '-' || lpad(s.first_no::text, 3, '0') and f.name_zh like '%V-UNION'
), c as (
  insert into public.tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, name_ja, name_zh, name_en, aliases, search_text, source, data_status, metadata)
  select series_id || '-' || num, series_id || '-' || num, 'pokemon', series_id, detail || '-' || num, num, name_ja, name_zh, name_en,
    array[name_en, code || '-' || num, name_ja], concat_ws(' ', name_zh, num, code || '-' || num, lower(code) || num, name_ja, name_en), 'asia-pokemon-card-official-tw', 'verified',
    jsonb_build_object('officialDetailIds', jsonb_build_array(detail::text), 'nameJaBasis', 'zh-dictionary', 'nameEnBasis', 'zh-dictionary', 'curatedBatch', 'pokemon-tw-vunion-20261224')
  from src on conflict (id) do nothing returning id
), p as (
  insert into public.tcg_printings (card_id, series_id, provider_id, region, language, source_locale, local_set_code, local_card_number, source, source_url, data_status, image_rights_status, image_rehost_required, metadata)
  select c.id, series_id, detail || '-' || num, 'TW', 'zh-Hant-TW', 'zh-Hant-TW', code, num, 'asia-pokemon-card-official-tw', 'https://asia.pokemon-card.com/tw/card-search/detail/' || detail || '/', 'verified', 'not-provided', false,
    jsonb_build_object('officialDetailIds', jsonb_build_array(detail::text))
  from src join c on c.id = series_id || '-' || num returning card_id
), i as (
  insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select c.id, c.id, 'zh-Hant-TW', 'pokemon-tw-official', 'https://asia.pokemon-card.com/tw/card-img/tw' || lpad(detail::text, 8, '0') || '.png', 'https://asia.pokemon-card.com/tw/card-search/detail/' || detail || '/', true, 'not-provided', 'ADR 0031'
  from src join c on c.id = series_id || '-' || num returning card_id
)
select (select count(*) from c) cards, (select count(*) from p) printings, (select count(*) from i) images;
