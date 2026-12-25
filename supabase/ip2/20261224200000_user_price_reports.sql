-- 玩家回報成交價（ADR 0077）：第二庫（cardscope-ip2），和收藏同步放一起，因為 Google 登入也在這個專案。
-- 帳號只存 SHA-256（和 collection_sync 同一個鍵），不存信箱、姓名、賣家或截圖。
-- 主鍵 = 帳號＋卡片＋品相：同一個帳號再回報一次是取代，不會變成兩票。
-- 只有 service_role 能讀寫；RLS 開著而且不設任何 policy，匿名與一般登入者無法直接讀寫別人的回報。
-- 這個檔案只是草稿，尚未套用。

create table if not exists public.user_price_reports (
  account_hash text not null,
  card_id text not null,
  condition text not null,
  amount_twd integer not null,
  traded_on date not null,
  updated_at timestamp with time zone not null default now(),
  constraint user_price_reports_pkey primary key (account_hash, card_id, condition),
  constraint user_price_reports_hash_check check (account_hash ~ '^[0-9a-f]{64}$'),
  constraint user_price_reports_card_check check (card_id like 'pokemon-%' and length(card_id) <= 128),
  constraint user_price_reports_condition_check check (condition in ('NM', 'LP', 'MP', 'HP', 'DMG')),
  constraint user_price_reports_amount_check check (amount_twd between 1 and 10000000)
);

comment on table public.user_price_reports is 'CardSeek 玩家回報的寶可夢台版成交價（新台幣，未經查證）；不和任何平台價格混算。';

create index if not exists user_price_reports_card_idx on public.user_price_reports (card_id, traded_on, updated_at);

alter table public.user_price_reports enable row level security;
revoke all on public.user_price_reports from public, anon, authenticated;
grant select, insert, update, delete on public.user_price_reports to service_role;

-- 站長隱藏清單：以（account_hash, card_id）為主鍵，涵蓋該帳號對同一張卡的所有品況（防止改報其他品況繞過）。
-- 隱藏後立即不計入，修改、刪除重報或刪除雲端資料後重報也不會恢復計入；自隱藏日起滿 180 天由排程自動刪除。
-- 一般登入者的 API 不會寫入也不會回傳此表內容；只有持有 service_role 金鑰的站長命令列工具能管理。
create table if not exists public.user_price_report_hidden (
  account_hash text not null,
  card_id text not null,
  hidden_at timestamp with time zone not null default now(),
  reason text not null default '',
  constraint user_price_report_hidden_pkey primary key (account_hash, card_id),
  constraint user_price_report_hidden_hash_check check (account_hash ~ '^[0-9a-f]{64}$'),
  constraint user_price_report_hidden_card_check check (card_id like 'pokemon-%' and length(card_id) <= 128),
  constraint user_price_report_hidden_reason_check check (length(reason) <= 300)
);

comment on table public.user_price_report_hidden is 'CardSeek 站長隱藏的可疑玩家回報索引（同卡全品況）：僅存雜湊鍵、卡號、隱藏時間與原因，滿 180 天自動刪除。';

create index if not exists user_price_report_hidden_card_idx on public.user_price_report_hidden (card_id);
create index if not exists user_price_report_hidden_hidden_at_idx on public.user_price_report_hidden (hidden_at);

alter table public.user_price_report_hidden enable row level security;
revoke all on public.user_price_report_hidden from public, anon, authenticated;
grant select, insert, update, delete on public.user_price_report_hidden to service_role;

-- 畫面只用近 90 天；成交滿 180 天的回報與隱藏滿 180 天的隱藏紀錄，每天 03:50（UTC）由同一函式自動刪除。
create extension if not exists pg_cron;

create or replace function public.user_price_reports_purge_stale()
 returns integer
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_reports integer;
  v_hidden integer;
begin
  delete from public.user_price_reports where traded_on < current_date - 180;
  get diagnostics v_reports = row_count;
  delete from public.user_price_report_hidden where hidden_at < now() - interval '180 days';
  get diagnostics v_hidden = row_count;
  return v_reports + v_hidden;
end;
$function$;

revoke all on function public.user_price_reports_purge_stale() from public, anon, authenticated;

select cron.unschedule(jobid) from cron.job where jobname = 'user-price-reports-purge';
select cron.schedule('user-price-reports-purge', '50 3 * * *', 'select public.user_price_reports_purge_stale()');

-- 刪除 Google 登入帳號（auth.users）時，一併刪除該帳號的所有玩家回報成交價（隱藏紀錄保留至滿 180 天防止重報繞過）。
-- 加上例外保護：若回報表不存在或清理失敗，僅記錄警告並放行，絕不阻斷使用者刪除帳號。
create or replace function public.user_price_reports_on_auth_user_delete()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_hash text;
begin
  v_hash := encode(pg_catalog.sha256(convert_to('google:' || old.id::text, 'UTF8')), 'hex');
  begin
    delete from public.user_price_reports where account_hash = v_hash;
  exception when others then
    raise warning 'user_price_reports_on_auth_user_delete skipped: %', sqlerrm;
  end;
  return old;
end;
$function$;

revoke all on function public.user_price_reports_on_auth_user_delete() from public, anon, authenticated;

drop trigger if exists trg_user_price_reports_auth_delete on auth.users;
create trigger trg_user_price_reports_auth_delete
  after delete on auth.users
  for each row execute function public.user_price_reports_on_auth_user_delete();
