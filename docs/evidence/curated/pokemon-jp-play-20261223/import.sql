-- 日版 PLAY 特典（Pokémon Players Club）004、005。只新增；任何 id 或唯一鍵相撞就整批回復。
insert into public.tcg_series (id, game_id, official_code, provider_id, name_ja, name_en, region, language, source_locale, source, source_url, metadata)
values ('pokemon-tcgplayer-ja-play', 'pokemon', 'PLAY', 'PLAY', 'PLAY プロモカード', 'PLAY Promotional cards', 'JP', 'ja-JP', 'ja-JP', 'tcgplayer',
  'https://tcgcsv.com/tcgplayer/85/24155/products', '{"tcgplayerGroupId":24155,"curatedBatch":"pokemon-jp-play-20261223"}');

with src(num, product, ja, zh, en, dex) as (values
  ('004', '613904', 'プラスル', '正電拍拍', 'Plusle', 311),
  ('005', '613903', 'マイナン', '負電拍拍', 'Minun', 312)
), cards as (
  insert into public.tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, name_ja, name_zh, name_en, aliases, search_text, source, data_status, metadata)
  select 'pokemon-tcgplayer-ja-play-' || num, 'pokemon-tcgplayer-ja-play-' || num, 'pokemon', 'pokemon-tcgplayer-ja-play', product, num, ja, zh, en,
    array['PLAY-' || num, num || '/PLAY'],
    concat_ws(' ', ja, zh, en, num, 'PLAY-' || num, 'play' || num, num || '/PLAY'), 'tcgplayer', 'pending',
    jsonb_build_object('tcgplayerProductId', product, 'copyrightYear', 2003, 'curatedBatch', 'pokemon-jp-play-20261223',
      'art', jsonb_build_object('illustrator', 'Sumiyoshi Kizuki', 'dexId', jsonb_build_array(dex)))
  from src returning id
), prints as (
  insert into public.tcg_printings (card_id, series_id, provider_id, region, language, source_locale, local_set_code, local_card_number, source, source_url, data_status, image_rights_status, image_rehost_required, metadata)
  select 'pokemon-tcgplayer-ja-play-' || num, 'pokemon-tcgplayer-ja-play', product, 'JP', 'ja-JP', 'ja-JP', 'PLAY', num, 'tcgplayer',
    'https://www.tcgplayer.com/product/' || product, 'pending', 'not-provided', false, jsonb_build_object('tcgplayerProductId', product)
  from src returning card_id
), images as (
  insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select 'pokemon-tcgplayer-ja-play-' || num, 'pokemon-tcgplayer-ja-play-' || num, 'ja-JP', 'tcgplayer',
    'https://product-images.tcgplayer.com/fit-in/400x400/' || product || '.jpg', 'https://www.tcgplayer.com/product/' || product, true, 'not-provided', 'ADR 0031 curated pokemon-jp-play-20261223'
  from src returning card_id
)
select (select count(*) from cards) cards, (select count(*) from prints) printings, (select count(*) from images) images;
