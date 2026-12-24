-- 玩家回報成交價（ADR 0077）：第二庫（cardscope-ip2），和收藏同步放一起，因為 Google 登入也在這個專案。
-- 帳號只存 SHA-256（和 collection_sync 同一個鍵），不存信箱、姓名、賣家或截圖。
-- 主鍵 = 帳號＋卡片＋品相：同一個帳號再回報一次是取代，不會變成兩票。
-- 只有 service_role 能讀寫；RLS 開著而且不設 policy。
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

create index if not exists user_price_reports_card_idx on public.user_price_reports (card_id, traded_on);

alter table public.user_price_reports enable row level security;
revoke all on public.user_price_reports from public, anon, authenticated;
grant select, insert, update, delete on public.user_price_reports to service_role;

-- 畫面只用近 90 天；成交滿 180 天的回報每天自動刪除（和收藏同步的保存期限相同）。
create extension if not exists pg_cron;
select cron.unschedule(jobid) from cron.job where jobname = 'user-price-reports-purge';
select cron.schedule('user-price-reports-purge', '50 3 * * *', $$delete from public.user_price_reports where traded_on < current_date - 180$$);
