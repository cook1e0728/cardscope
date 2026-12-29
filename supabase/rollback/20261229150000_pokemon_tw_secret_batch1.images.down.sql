-- 只撤 20261229150000_pokemon_tw_secret_batch1.sql 借用的日版圖，卡片留著（畫面回到「圖片待補」）。依 rights_note 開頭刪除，可重複執行。
-- 撤完之後若重跑正式 SQL，圖會再放回去。
begin;
set local lock_timeout = '3s';

do $$ begin
  if exists (select 1 from public.card_images where starts_with(rights_note, 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch1-20261229） stand-in:')
      and (source is distinct from 'tcgplayer' or language is distinct from 'ja-JP' or card_id !~ '^pokemon-curated-tw-(s12|s12a|s11|s11a|s10a|s10b|s10p|s10d|s4)-[0-9]{3}$')) then
    raise exception '用這個 rights_note 開頭的列有不屬於這一批的，先查清楚';
  end if;
end $$;

with d as (delete from public.card_images where starts_with(rights_note, 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch1-20261229） stand-in:') returning 1)
select count(*) deleted_images from d;

commit;
