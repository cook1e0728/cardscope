-- 復原 20261227230000_pokemon_tw_sc2_pilot.sql：只刪這一批 53 張（批次標記＋來源＋id 三者都符合）。可重複執行。
-- 這 53 張之後才加上的卡圖與價格會跟著刪除；別的卡都不動。
begin;
set local lock_timeout = '3s';

create temp table sc2_pilot_ids on commit drop as
select id from public.tcg_cards
where metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227' and source = 'bulbapedia'
  and id ~ '^pokemon-curated-tw-sc2[ab]-1[4-7][0-9]$';

do $$ begin
  if (select count(*) from sc2_pilot_ids) not in (0, 53) then
    raise exception '這一批應該是 53 張（或已經退回的 0 張），實際 % 張，先查清楚', (select count(*) from sc2_pilot_ids);
  end if;
  if exists (select 1 from public.tcg_cards c join sc2_pilot_ids x on x.id = c.canonical_id where c.id <> x.id) then
    raise exception '已有別的卡連到這一批，先解除連結再退回';
  end if;
end $$;

delete from public.tcg_printings where card_id in (select id from sc2_pilot_ids);
delete from public.tcg_cards where id in (select id from sc2_pilot_ids);
delete from public.tcg_canonical_cards k where k.id in (select id from sc2_pilot_ids) and not exists (select 1 from public.tcg_cards c where c.canonical_id = k.id);

commit;
