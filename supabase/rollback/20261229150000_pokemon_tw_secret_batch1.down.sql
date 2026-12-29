-- 復原 20261229150000_pokemon_tw_secret_batch1.sql：只刪這一批 179 張卡和它們借用的日版圖（批次標記＋來源＋id 三者都符合）。可重複執行。
-- 這批卡之後才加上的價格會跟著刪除；後來加了別的版本、別的卡圖，或作品列不是這一批建立的，就停下不刪。
begin;
set local lock_timeout = '3s';

create temp table tw_secret_ids on commit drop as
select id from public.tcg_cards
where metadata->>'curatedBatch' = 'pokemon-tw-secret-batch1-20261229' and source = 'tcgplayer'
  and id ~ '^pokemon-curated-tw-(s12|s12a|s11|s11a|s10a|s10b|s10p|s10d|s4)-[0-9]{3}$';

do $$ begin
  if (select count(*) from tw_secret_ids) not in (0, 179) then
    raise exception '這一批應該是 179 張（或已經退回的 0 張），實際 % 張，先查清楚', (select count(*) from tw_secret_ids);
  end if;
  if exists (select 1 from public.tcg_cards c join tw_secret_ids x on x.id = c.canonical_id where c.id <> x.id) then
    raise exception '已有別的卡連到這一批，先解除連結再退回';
  end if;
  -- 作品列由觸發器在同一筆交易建立，兩邊的 created_at 一定相同；不同就是原本就有的列。
  if exists (select 1 from tw_secret_ids x join public.tcg_cards c on c.id = x.id left join public.tcg_canonical_cards k on k.id = x.id
      where k.created_at is distinct from c.created_at) then
    raise exception '作品列不是這一批建立的，先查清楚';
  end if;
  if exists (select 1 from public.tcg_printings t join tw_secret_ids x on x.id = t.card_id where t.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch1-20261229')
    or exists (select 1 from public.card_images i join tw_secret_ids x on x.id = i.card_id where not starts_with(coalesce(i.rights_note, ''), 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch1-20261229） stand-in:')) then
    raise exception '這一批的卡後來多了別的版本或卡圖，先移走再退回';
  end if;
end $$;

delete from public.card_images where card_id in (select id from tw_secret_ids);
delete from public.tcg_printings where card_id in (select id from tw_secret_ids);
delete from public.tcg_cards where id in (select id from tw_secret_ids);
delete from public.tcg_canonical_cards k where k.id in (select id from tw_secret_ids) and not exists (select 1 from public.tcg_cards c where c.canonical_id = k.id);

commit;
