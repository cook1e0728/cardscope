-- 遊戲王日版「每次收錄」：只放資料，網站還不讀。只給第二庫 cardscope-ip2（kcqtmmurmggitbivonll）。
-- 復原：supabase/rollback/20261226120000_ip2_yugioh_jp_releases.down.sql（刪掉這兩張表與一支函式，其他都沒動過）
-- 套用：node scripts/run-sql.mjs supabase/ip2/20261226120000_yugioh_jp_releases.sql --db ip2，再跑 scripts/import-yugioh-jp-releases.mjs --apply。
--
-- 為什麼另開兩張表，不寫進 tcg_series、tcg_printings：系列清單、版本選單、搜尋、sitemap、預熱、卡片頁都讀那兩張表，
-- 寫進去就會多出日版系列、每張卡多出一串再版，還會觸發瀏覽鍵重建。放在這裡，沒有任何查詢會讀到。
-- 也不對 tcg_cards、tcg_printings 設外鍵：設了會在既有表上加觸發器，還會讓 PostgREST 多認出一種關聯。對不對得上由匯入程式核對。
-- 站上原本的日版印刷（收藏與 ?printing= 網址存的編號）一列都不改；printing_id 只是記下「這次收錄就是原本那一列」，之後要開放時沿用。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is not null then raise exception '這份只給第二庫 cardscope-ip2 用（要加 --db ip2）'; end if;
end $$;

create table if not exists public.yugioh_jp_packs (
  pid text not null,
  name_ja text not null,
  category text,
  release_date date not null,
  codes text[] not null default '{}',
  official_count integer,
  constraint yugioh_jp_packs_pkey primary key (pid)
);
comment on table public.yugioh_jp_packs is '遊戲王日版系列（官方資料庫的一個パック一列）。網站還不讀。';
comment on column public.yugioh_jp_packs.codes is '卡號前綴，由多到少；空的代表這個パック的卡沒有印卡號。同一個代號可能出現在好幾個パック。';
comment on column public.yugioh_jp_packs.official_count is '官方パック頁標示的張數；還沒公開卡表的是 null。';

create table if not exists public.yugioh_jp_releases (
  id bigint generated always as identity not null,
  card_id text not null,
  cid integer not null,
  pid text not null,
  ciid smallint not null,
  card_number text,
  rarity text,
  rarity_version text,
  enc text,
  printing_id bigint,
  constraint yugioh_jp_releases_pkey primary key (id),
  constraint yugioh_jp_releases_pid_fkey foreign key (pid) references public.yugioh_jp_packs(pid),
  constraint yugioh_jp_releases_key unique nulls not distinct (cid, pid, ciid, card_number, rarity, rarity_version)
);
comment on table public.yugioh_jp_releases is '遊戲王日版每次收錄：一張卡在一個パック的一種稀有度、一種卡圖一列。來源網址是官方詳細頁（由 cid 組出）。網站還不讀。';
comment on column public.yugioh_jp_releases.card_number is '官方沒寫卡號（1999 年的老卡、部分特典）就是 null，不用別版補。';
comment on column public.yugioh_jp_releases.rarity_version is '同一個稀有度代碼的特別版，例如 SE 的 SPECIAL RED Ver.；一般版是 null。';
comment on column public.yugioh_jp_releases.enc is '官方圖片網址要帶的代碼；沒有就不能組出這次收錄的卡圖。';
comment on column public.yugioh_jp_releases.printing_id is '站上原本的 tcg_printings.id；null 是這次才補的收錄。';
create index if not exists yugioh_jp_releases_pid_idx on public.yugioh_jp_releases (pid);
create index if not exists yugioh_jp_releases_card_idx on public.yugioh_jp_releases (card_id);
create unique index if not exists yugioh_jp_releases_printing_uidx on public.yugioh_jp_releases (printing_id) where printing_id is not null;

alter table public.yugioh_jp_packs enable row level security;
alter table public.yugioh_jp_releases enable row level security;
revoke all on public.yugioh_jp_packs, public.yugioh_jp_releases from public, anon, authenticated;
grant select, insert, update, delete on public.yugioh_jp_packs, public.yugioh_jp_releases to service_role;

-- 把原本的日版印刷對到它自己的那一次收錄：同官方編號、同卡圖、同卡號、同稀有度、同發售日。只寫 yugioh_jp_releases，可重跑。
-- 原本的卡號撞到唯一鍵時後面多了「 稀有度」，所以只比第一個詞。
-- 沒印卡號的（1999～2000 年的老卡）兩邊都是空的也算相同；同樣條件有兩筆以上時照樣留空。
create or replace function public.yugioh_jp_link_printings() returns jsonb language plpgsql set search_path to '' as $function$
declare v_total integer; v_linked integer; v_unlinked jsonb;
begin
  update public.yugioh_jp_releases r set printing_id = p.id
  from public.tcg_printings p, public.yugioh_jp_packs k
  where p.source = 'yugioh-neuron' and p.provider_id = 'jp:' || r.cid || ':' || r.ciid
    and k.pid = r.pid and k.release_date = p.release_date and p.card_id = r.card_id
    and nullif(split_part(p.local_card_number, ' ', 1), '') is not distinct from r.card_number and p.rarity is not distinct from r.rarity
    and r.printing_id is null
    and not exists (select 1 from public.yugioh_jp_releases o where o.printing_id = p.id)
    -- 同一天、同卡號、同稀有度有兩筆（一般版與特別版，或兩個パック）時分不出是哪一筆，留空讓人看
    and not exists (select 1 from public.yugioh_jp_releases o join public.yugioh_jp_packs ok on ok.pid = o.pid
      where o.cid = r.cid and o.ciid = r.ciid and o.id <> r.id and ok.release_date = k.release_date
        and o.card_number is not distinct from r.card_number and o.rarity is not distinct from r.rarity);
  select count(*) into v_total from public.tcg_printings p where p.source = 'yugioh-neuron';
  select count(*) into v_linked from public.yugioh_jp_releases r where r.printing_id is not null;
  select coalesce(jsonb_agg(x.id order by x.id), '[]') into v_unlinked from (
    select p.id from public.tcg_printings p where p.source = 'yugioh-neuron'
      and not exists (select 1 from public.yugioh_jp_releases r where r.printing_id = p.id) order by p.id limit 50) x;
  return jsonb_build_object('printings', v_total, 'linked', v_linked, 'unlinkedSample', v_unlinked);
end $function$;
revoke all on function public.yugioh_jp_link_printings() from public, anon, authenticated;
grant execute on function public.yugioh_jp_link_printings() to service_role;

notify pgrst, 'reload schema';
commit;
