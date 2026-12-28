-- 復原 20261229120000_pokemon_tw_sc2_borrowed_art.sql：只刪這一批借用的日版圖（依 rights_note 開頭）。可重複執行，0 筆代表已經退回。
-- 要連 53 張卡一起退時，先跑這份，再跑 20261227230000_pokemon_tw_sc2_pilot.down.sql（它看到有卡圖會停）。
begin;
set local lock_timeout = '3s';

do $$ begin
  if exists (select 1 from public.card_images where starts_with(rights_note, 'ADR 0078 暫用日版卡圖（pokemon-tw-sc2-jp-art-20261229） stand-in:')
      and (source is distinct from 'tcgplayer' or language is distinct from 'ja-JP' or card_id !~ '^pokemon-curated-tw-sc2[ab]-1[4-7][0-9]$')) then
    raise exception '用這個 rights_note 開頭的列有不屬於這一批的，先查清楚';
  end if;
end $$;

with d as (delete from public.card_images where starts_with(rights_note, 'ADR 0078 暫用日版卡圖（pokemon-tw-sc2-jp-art-20261229） stand-in:') returning 1)
select count(*) deleted_images from d;

commit;
