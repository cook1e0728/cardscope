-- 漲跌榜補回提早篩選（主庫）：只換 price_movers 一支函式，回傳內容與順序不變。可重複執行。
-- 復原：supabase/rollback/20261229100000_price_movers_prefilter.down.sql
-- 量測、內容比對與上線順序：docs/evidence/db-efficiency-4b-20261229/README.md
-- 套用：node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261229100000_price_movers_prefilter.sql，避開每小時 :24～:27、:38～:43 與 23:37～00:30。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

create or replace FUNCTION public.price_movers(p_days integer DEFAULT 14, p_min numeric DEFAULT 5, p_limit integer DEFAULT 20)
 RETURNS TABLE(direction text, card_id text, variant text, currency text, from_date date, from_amount numeric, to_date date, to_amount numeric, change_percent numeric, name_zh text, name_ja text, card_number text, series_code text, series_name text, image_url text, name_en text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- 整張快照只讀一次再分組比較；原本每張卡各往回查三次，一次要碰 12 萬個資料頁。
  -- 每張卡、每個版本、每天只有一列（主鍵），cardmarket 一律是 EUR（price_snapshots 的檢查條件），所以不必再比對幣別。
  with snaps as materialized (
    select s.card_id, s.variant, s.currency, s.snapshot_date, s.amount from public.price_snapshots s where s.provider = 'cardmarket'
  ), spans as (
    -- 起點：p_days 天前（含）最近的一筆，沒有就用最早的一筆。
    -- 2026-12-20：最新一筆要在 5 天內（正常每 0～4 天更新一次）；停更的卡不能拿一週前的價當「現在」上榜。
    select s.card_id, s.variant, max(s.snapshot_date) as to_date,
      coalesce(max(s.snapshot_date) filter (where s.snapshot_date <= current_date - greatest(p_days, 1)), min(s.snapshot_date)) as from_date
    from snaps s group by s.card_id, s.variant
    having max(s.snapshot_date) >= current_date - 5
      -- 最近 5 天的最高價都不到門檻，最新價一定也不到：先丟掉，後面少排序。精確條件仍在 pairs。
      and max(s.amount) filter (where s.snapshot_date >= current_date - 5) >= p_min
  ), steps as (
    select s.*, w.from_date, w.to_date,
      lag(s.amount) over (partition by s.card_id, s.variant order by s.snapshot_date) as pa,
      lead(s.snapshot_date) over (partition by s.card_id, s.variant order by s.snapshot_date) as next_date
    from spans w join snaps s on s.card_id = w.card_id and s.variant = w.variant and s.snapshot_date between w.from_date and w.to_date
    where w.to_date - w.from_date >= 7
  ), moves as (
    select t.card_id, t.variant, min(t.currency) as currency, t.from_date, t.to_date,
      max(t.amount) filter (where t.snapshot_date = t.from_date) as from_amount,
      max(t.amount) filter (where t.snapshot_date = t.to_date) as to_amount,
      max(t.amount) filter (where t.next_date = t.to_date and t.snapshot_date > t.from_date) as prev_amount,
      -- 2026-12-20：Cardmarket 冷門老卡的趨勢價常單次跳 5～10 倍後停住，首頁漲跌榜被這些洗版。
      -- 兩週內總漲跌超過 3 倍、或任兩筆相鄰快照差 2 倍以上，視為平台資料跳動，不上榜。
      coalesce(bool_or(t.pa > 0 and t.amount > 0 and (t.amount >= t.pa * 2 or t.pa >= t.amount * 2)), false) as jumped
    from steps t group by t.card_id, t.variant, t.from_date, t.to_date
  ), pairs as (
    select distinct on (m.card_id) m.card_id, m.variant, m.currency, m.from_date, m.from_amount, m.to_date, m.to_amount
    from moves m
    where not m.jumped and least(m.from_amount, m.to_amount) >= p_min and m.from_amount > 0
      and m.to_amount < m.from_amount * 3 and m.from_amount < m.to_amount * 3
      and sign(m.prev_amount - m.from_amount) = sign(m.to_amount - m.from_amount)
      and m.card_id not in (select public.price_products_shared(null))
    order by m.card_id, case m.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3 else 4 end, m.variant
  ), ranked as (
    select p.*, round((p.to_amount / p.from_amount - 1) * 100, 1) as pct from pairs p where p.to_amount <> p.from_amount
  ), picked as (
    (select 'up'::text as direction, r.* from ranked r where r.pct > 0 order by r.pct desc, r.to_amount desc, r.card_id limit least(greatest(p_limit, 1), 50))
    union all
    (select 'down'::text, r.* from ranked r where r.pct < 0 order by r.pct asc, r.from_amount desc, r.card_id limit least(greatest(p_limit, 1), 50))
  )
  select k.direction, k.card_id, k.variant, k.currency, k.from_date, k.from_amount, k.to_date, k.to_amount, k.pct,
         c.name_zh, c.name_ja, coalesce(p.local_card_number, c.official_card_number), s.official_code, coalesce(s.name_zh, s.name_ja, s.name_en),
         coalesce((select pr.image_url from public.tcg_printings pr where pr.card_id = k.card_id and pr.image_url is not null order by pr.id limit 1),
                  (select i.image_url from public.card_images i where i.card_id = k.card_id and i.image_url is not null and i.image_rights_status <> 'not-displayable' order by i.is_primary desc, i.id limit 1)),
         c.name_en
  from picked k
  join public.tcg_cards c on c.id = k.card_id
  left join public.tcg_series s on s.id = c.series_id
  left join lateral (select pr.local_card_number from public.tcg_printings pr where pr.card_id = k.card_id order by pr.id limit 1) p on true
  order by k.direction desc, abs(k.pct) desc, k.card_id;
$function$;

commit;
