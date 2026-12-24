-- 近 7 天漲跌也套用「相鄰兩筆差 3 倍以上＝紀錄異常」（和走勢圖的 biggestJump 同一條規則，看同樣的 180 天）。
--   資料庫只留 16 天快照，更早的在 Storage 封存檔，請求時去讀太慢；所以刪除舊列的當下，把它和下一筆的異常跳動記進 price_jumps。
--   一對相鄰的列只要還有一列以上在資料庫就由查詢當場比對，舊的那列一離開資料庫就已經記下，兩邊合起來沒有空窗。
--   variant 去掉 'tcgapi-'／'tcgcsv-' 前綴：走勢圖把兩者畫成同一條線。

create table if not exists public.price_jumps (
  card_id text not null,
  provider text not null,
  variant text not null,
  from_date date not null,
  primary key (card_id, provider, variant, from_date)
);
alter table public.price_jumps enable row level security;
revoke all on public.price_jumps from anon, authenticated;
grant select, insert, update, delete on public.price_jumps to service_role;
comment on table public.price_jumps is 'Archived neighbouring snapshots that differ by 3x or more (from_date = the older one). Written by price_snapshots_archive_delete and the one-off price-jumps-backfill job.';

-- 與 20261126120000 相同，只在刪除前多一段 insert。
create or replace function public.price_snapshots_archive_delete(p_date date, p_expected integer)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
  v_deleted integer;
begin
  if p_date is null or p_date >= current_date - 16 then
    raise exception 'ARCHIVE_DATE_TOO_RECENT: %', p_date;
  end if;
  select count(*) into v_count
  from public.price_snapshots s
  where s.snapshot_date = p_date
    and exists (
      select 1 from public.price_snapshots n
      where n.card_id = s.card_id and n.provider = s.provider and n.variant = s.variant and n.snapshot_date > s.snapshot_date
    );
  if v_count is distinct from p_expected then
    raise exception 'ARCHIVE_COUNT_MISMATCH: archived %, now archivable %', p_expected, v_count;
  end if;
  insert into public.price_jumps (card_id, provider, variant, from_date)
  select s.card_id, s.provider, regexp_replace(s.variant, '^tcg(api|csv)-', ''), s.snapshot_date
  from public.price_snapshots s
  cross join lateral (
    select n.amount from public.price_snapshots n
    where n.card_id = s.card_id and n.provider = s.provider and n.currency = s.currency and n.amount > 0
      and regexp_replace(n.variant, '^tcg(api|csv)-', '') = regexp_replace(s.variant, '^tcg(api|csv)-', '') and n.snapshot_date > s.snapshot_date
    order by n.snapshot_date limit 1
  ) next_row
  where s.snapshot_date = p_date and s.amount > 0
    and greatest(s.amount, next_row.amount) >= 3 * least(s.amount, next_row.amount)
    -- 走勢圖不畫 2026-12-22 前抄自其他版本的反閃價（dropCopiedReversePrices），這裡也不算
    and not (s.provider = 'cardmarket' and s.variant = 'reverse' and s.snapshot_date < date '2026-12-22' and exists (
      select 1 from public.price_snapshots o
      where o.card_id = s.card_id and o.provider = s.provider and o.variant <> 'reverse' and o.snapshot_date = s.snapshot_date and o.amount = s.amount))
  on conflict do nothing;
  delete from public.price_snapshots s
  where s.snapshot_date = p_date
    and exists (
      select 1 from public.price_snapshots n
      where n.card_id = s.card_id and n.provider = s.provider and n.variant = s.variant and n.snapshot_date > s.snapshot_date
    );
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- 與 20261222200000 選同樣的列，多一欄 jumped（回傳欄位變了，只能先 drop 再建；舊版 Worker 不讀新欄位，先後部署都可以）。
drop function if exists public.price_reference_prior(text[], integer);
create function public.price_reference_prior(p_ids text[], p_days integer default 7)
 returns table(card_id text, provider text, variant text, currency text, amount numeric, snapshot_date date, jumped boolean)
 language sql
 stable
 set search_path to ''
as $function$
  with points as (
    select s.card_id, s.provider, s.variant, s.currency, s.amount, s.snapshot_date, regexp_replace(s.variant, '^tcg(api|csv)-', '') as line,
           lag(s.amount) over (partition by s.card_id, s.provider, regexp_replace(s.variant, '^tcg(api|csv)-', ''), s.currency order by s.snapshot_date) as before
    from public.price_snapshots s
    where p_ids is not null and s.card_id = any(p_ids)
      and s.snapshot_date >= current_date - 180
      and s.amount > 0
      and s.provider in ('cardmarket', 'tcgplayer')
  ), lines as (
    select p.card_id, p.provider, p.line, p.currency, coalesce(bool_or(greatest(p.amount, p.before) >= 3 * least(p.amount, p.before)), false) as jumped
    from points p group by p.card_id, p.provider, p.line, p.currency
  )
  select distinct on (p.card_id, p.provider, p.variant) p.card_id, p.provider, p.variant, p.currency, p.amount, p.snapshot_date,
         l.jumped or exists (select 1 from public.price_jumps j where j.card_id = p.card_id and j.provider = p.provider and j.variant = p.line and j.from_date >= current_date - 180)
  from points p
  join lines l on l.card_id = p.card_id and l.provider = p.provider and l.line = p.line and l.currency = p.currency
  where p.snapshot_date <= current_date - least(greatest(coalesce(p_days, 7), 1), 30)
    and p.snapshot_date >= current_date - 60
  order by p.card_id, p.provider, p.variant, p.snapshot_date desc;
$function$;

revoke all on function public.price_reference_prior(text[], integer) from public, anon, authenticated;
grant execute on function public.price_reference_prior(text[], integer) to service_role;

notify pgrst, 'reload schema';
