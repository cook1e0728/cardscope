with p as (
  -- 「依日版推定」標示的唯讀查核（一列）。執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-inferred-label-20261229/status.sql --read-only（開頭要是 with，註解放裡面，工具才收）
  -- 標記前：sc2_inferred 0、sc2_plain 53、batch1_inferred 0、batch1_plain 179。標記後：26、27、168、11。第 2–4 批寫入前 batch2、batch3、batch4 都是 0，寫入後是 181、196、137。other_inferred 一直是 0；再有新批次要加進下面的名單。
  -- 之後有卡確認、拿掉標示，inferred 會跟著變少。
  select t.metadata->>'curatedBatch' batch, t.metadata->>'officialListing' listing, t.region from public.tcg_printings t where t.metadata->>'officialListing' in ('tw-not-listed', 'tw-jp-inferred')
)
select
  count(*) filter (where batch = 'pokemon-tw-sc2-pilot-20261227' and listing = 'tw-jp-inferred') sc2_inferred,
  count(*) filter (where batch = 'pokemon-tw-sc2-pilot-20261227' and listing = 'tw-not-listed') sc2_plain,
  count(*) filter (where batch = 'pokemon-tw-secret-batch1-20261229' and listing = 'tw-jp-inferred') batch1_inferred,
  count(*) filter (where batch = 'pokemon-tw-secret-batch1-20261229' and listing = 'tw-not-listed') batch1_plain,
  count(*) filter (where batch = 'pokemon-tw-secret-batch2-20261229' and listing = 'tw-jp-inferred') batch2_inferred,
  count(*) filter (where batch = 'pokemon-tw-secret-batch3-20261229' and listing = 'tw-jp-inferred') batch3_inferred,
  count(*) filter (where batch = 'pokemon-tw-secret-batch4-20261229' and listing = 'tw-jp-inferred') batch4_inferred,
  count(*) filter (where listing = 'tw-jp-inferred' and (region is distinct from 'TW' or batch is null or batch not in ('pokemon-tw-sc2-pilot-20261227', 'pokemon-tw-secret-batch1-20261229', 'pokemon-tw-secret-batch2-20261229', 'pokemon-tw-secret-batch3-20261229', 'pokemon-tw-secret-batch4-20261229'))) other_inferred
from p;
