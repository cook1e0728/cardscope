-- 復原 20261229160500_pokemon_tw_secret_batch1_inferred_label.sql：還標著「依日版推定」的改回「非官方卡號，待確認」。已更正、拿掉標示的卡不動。可重複執行，0 筆代表已經退回。
-- 網站要退到不認得 tw-jp-inferred 的版本時，先跑這份再退網站，否則這些卡會沒有標示。
begin;
set local lock_timeout = '3s';

with u as (
  update public.tcg_printings p set metadata = p.metadata || '{"officialListing": "tw-not-listed"}', updated_at = now()
  where p.metadata->>'curatedBatch' = 'pokemon-tw-secret-batch1-20261229' and p.metadata->>'officialListing' = 'tw-jp-inferred'
  returning 1
)
select count(*) unmarked from u;

commit;
