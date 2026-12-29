-- 無極力量 SC2a 158–170、SC2b 160–172 共 26 張 HR／UR：標記從「非官方卡號，待確認」改成「依日版推定」（ADR 0078）。只改 26 筆版本的 metadata.officialListing，不動卡片、圖片與價格。
-- 一定要先部署認得 tw-jp-inferred 的網站程式，再套用；順序反了，這 26 張會暫時沒有任何卡號標示。
-- 可重跑（第二次 0 筆）。這批只要有一張已經標過就整份略過，所以之後更正過的卡不會被改回來。
-- 復原：supabase/rollback/20261229160000_pokemon_tw_sc2_inferred_label.down.sql。單張更正的步驟在 ADR 0078「依日版推定的標示」。
-- 避開每小時 :25（browse-keys-publish）與 :38～:43（price-reference-refresh）套用。

begin;
set local lock_timeout = '3s';

create temp table inferred on commit drop as
select p.id, p.metadata->>'officialListing' listing, p.data_status
from public.tcg_printings p join public.tcg_cards c on c.id = p.card_id
where p.region = 'TW' and p.metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227' and c.metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227'
  and (c.id ~ '^pokemon-curated-tw-sc2a-(15[89]|16[0-9]|170)$' or c.id ~ '^pokemon-curated-tw-sc2b-(16[0-9]|17[0-2])$');

do $$ begin
  if (select count(*) from inferred) <> 26 then raise exception '推定的卡應該是 26 張，實際 % 張，先查清楚', (select count(*) from inferred); end if;
  -- 看過台版實卡的（沒有標示、verified）跳過；其他狀態都不是預期的
  if exists (select 1 from inferred where not (listing is null and data_status = 'verified')
      and not (coalesce(listing, '') in ('tw-not-listed', 'tw-jp-inferred') and data_status = 'pending')) then
    raise exception '有卡的標示或狀態和核對時不同，整批不寫';
  end if;
end $$;

with u as (
  update public.tcg_printings p set metadata = p.metadata || '{"officialListing": "tw-jp-inferred"}', updated_at = now()
  from inferred i where i.id = p.id and i.listing = 'tw-not-listed' and not exists (select 1 from inferred where listing = 'tw-jp-inferred')
  returning 1
)
select count(*) marked from u;

commit;
