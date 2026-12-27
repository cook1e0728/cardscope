-- 遊戲王掛錯的卡一次修完。只給第二庫 cardscope-ip2（kcqtmmurmggitbivonll）。
-- 套用：node scripts/run-sql.mjs supabase/ip2/20261227120000_yugioh_swapped_cards.sql --db ip2
-- 復原：supabase/rollback/20261227120000_ip2_yugioh_swapped_cards.down.sql（用這份存下的完整備份還原）
--
-- 原因：YGOPRODeck 把 74733322 和 48739627 兩個代碼對調。每日同步照代碼更新英文卡名，先前存的日版印刷、日文名、
-- 英文卡圖、舊美版印刷都留在原本的代碼上。官方資料庫：
--   神芸学都アルトメギア／Artmage Academic Arcane Arts Acropolis：DUAD-JP054、MAMO-EN101 → 現在的 48739627
--   無垢なる予幻視／Theorealize：DUAD-JP055、BLGG-EN127 → 現在的 74733322
-- MAMS-EN117 官方只有 Curse of Diabell（64998567）；來源曾把它列在 The Sanctified Darklord，後來改掉，舊印刷沒有移除。
--
-- 美版：正確的卡已經各有一筆同卡號的印刷（64911、64912、64035），同一張卡不能有兩筆，所以刪掉掛錯的 13000、45395、63965。
-- 其餘印刷 ID 不變。沒有任何價格表用印刷 ID 當鍵；只要發現有資料引用要刪的 ID，或這兩張卡有價格，就整份停止，由人確認。

begin;
set local lock_timeout = '3s';
do $$
declare
  c_theo constant text := 'yugioh-ygoprodeck-74733322'; -- Theorealize
  c_acro constant text := 'yugioh-ygoprodeck-48739627'; -- Artmage Academic Arcane Arts Acropolis
  c_url constant text := 'https://img.cardseektcg.com/yugioh/';
  v_n integer; v_rows integer; r record;
begin
  if to_regclass('public.card_other_versions') is not null then raise exception '這份只給第二庫 cardscope-ip2 用（要加 --db ip2）'; end if;
  if to_regclass('public.yugioh_swap_fix_backup') is not null then
    if exists (select 1 from public.tcg_printings where id in (13000, 45395, 63965))
      or (select count(*) from public.tcg_printings where (id, card_id) in ((63223, c_acro), (63224, c_theo))) <> 2 then
      raise exception '已有備份，但現況不是修好的樣子，沒有改任何資料';
    end if;
    raise notice '已經改過，沒有寫入'; return;
  end if;
  lock table public.tcg_cards, public.tcg_printings, public.tcg_canonical_cards, public.card_images in share row exclusive mode;

  -- 1. 每一列都要和預期完全一樣，差一項就整份停止
  create temp table fix_expect on commit drop as select * from (values
    (63223, c_theo, 'JP', 'DUAD-JP054', 'yugioh-neuron', 'jp:21465:1', c_acro),
    (63224, c_acro, 'JP', 'DUAD-JP055', 'yugioh-neuron', 'jp:21466:1', c_theo),
    (13000, c_theo, 'US', 'MAMO-EN101', 'ygoprodeck', '74733322:MAMO-EN101:Ultra Rare:74733322', null),
    (45395, c_acro, 'US', 'BLGG-EN127', 'ygoprodeck', '48739627:BLGG-EN127:Ultra Rare:48739627', null),
    (63965, 'yugioh-ygoprodeck-48152161', 'US', 'MAMS-EN117', 'ygoprodeck', '48152161:MAMS-EN117:Ultra Rare:48152161', null),
    (64911, c_acro, 'US', 'MAMO-EN101', 'ygoprodeck', '48739627:MAMO-EN101:Ultra Rare:48739627', c_acro),
    (64912, c_theo, 'US', 'BLGG-EN127', 'ygoprodeck', '74733322:BLGG-EN127:Ultra Rare:74733322', c_theo),
    (64035, 'yugioh-ygoprodeck-64998567', 'US', 'MAMS-EN117', 'ygoprodeck', '64998567:MAMS-EN117:Ultra Rare:64998567', 'yugioh-ygoprodeck-64998567')
  ) v(id, card_id, region, number, source, provider_id, to_card);
  select count(*) into v_n from fix_expect f join public.tcg_printings p on p.id = f.id and p.card_id = f.card_id and p.region = f.region
    and p.local_card_number = f.number and p.source = f.source and p.provider_id = f.provider_id;
  if v_n <> 8 then raise exception '印刷和預期不同（符合 %／8 筆），沒有改任何資料', v_n; end if;
  select count(*), count(*) filter (where p.source = 'yugioh-neuron' or p.image_url is null or p.image_url = c_url || p.provider_card || '.jpg') into v_rows, v_n
    from (select *, split_part(card_id, '-', 3) provider_card from public.tcg_printings where card_id in (c_theo, c_acro)) p;
  if v_rows <> 6 or v_n <> 6 then raise exception '兩張卡的印刷或圖和預期不同（共 % 筆，符合 % 筆，應為 6），沒有改任何資料', v_rows, v_n; end if;
  -- 要刪的和要留的除了卡片以外是同一筆印刷
  select count(*) into v_n from (values (13000, 64911), (45395, 64912), (63965, 64035)) v(gone, kept)
    join public.tcg_printings a on a.id = v.gone join public.tcg_printings b on b.id = v.kept
    where (a.region, a.language, a.local_set_code, a.local_card_number, a.rarity, a.source) is not distinct from (b.region, b.language, b.local_set_code, b.local_card_number, b.rarity, b.source);
  if v_n <> 3 then raise exception '要刪和要留的印刷不是同一筆（符合 %／3 組），沒有改任何資料', v_n; end if;
  select count(*) into v_n from public.tcg_cards c where (c.id, c.canonical_id, c.name_en, c.name_ja) in (
    (c_theo, c_theo, 'Theorealize', '神芸学都アルトメギア'), (c_acro, c_acro, 'Artmage Academic Arcane Arts Acropolis', '無垢なる予幻視'));
  if v_n <> 2 then raise exception '卡名和預期不同（符合 %／2 張），沒有改任何資料', v_n; end if;
  select count(*), count(*) filter (where (i.card_id, i.source, i.image_url) in ((c_theo, 'cardscope-yugioh-cache', c_url || '74733322.jpg'), (c_acro, 'cardscope-yugioh-cache', c_url || '48739627.jpg')))
    into v_rows, v_n from public.card_images i where i.card_id in (c_theo, c_acro);
  if v_rows <> 2 or v_n <> 2 then raise exception '卡圖和預期不同（共 % 列，符合 % 列），沒有改任何資料', v_rows, v_n; end if;

  -- 2. 任何表引用要刪的印刷，或這兩張卡在卡片、印刷、卡圖以外還有資料（價格等），都停下來由人看
  for r in select c.table_name, c.column_name, c.data_type from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and (c.column_name ~ 'printing_ids?$' or (c.data_type = 'jsonb' and c.table_name !~ '^tcg_')
        or (c.column_name ~ 'card_id$' and c.table_name not in ('tcg_printings', 'card_images', 'browse_card_keys_mat', 'yugioh_jp_releases'))) loop
    execute format('select count(*) from public.%I where %I::text ~ $1', r.table_name, r.column_name) into v_n
      using case when r.data_type = 'jsonb' then '[Pp]rinting[A-Za-z_]*": *"?(13000|45395|63965)\M' when r.column_name ~ 'printing_ids?$' then '\m(13000|45395|63965)\M'
        else '^(' || c_theo || '|' || c_acro || ')$' end;
    if v_n > 0 then raise exception '%.% 有 % 列引用到，沒有改任何資料', r.table_name, r.column_name, v_n; end if;
  end loop;
  if exists (select 1 from pg_constraint where contype = 'f' and confrelid = 'public.tcg_printings'::regclass) then
    raise exception '有外鍵掛在 tcg_printings，刪除可能連帶刪掉別的資料，沒有改任何資料';
  end if;

  -- 3. 備份每一列要動的資料（整列），退回檔用它還原
  create table public.yugioh_swap_fix_backup (table_name text not null, row_id text not null, data jsonb not null, primary key (table_name, row_id));
  comment on table public.yugioh_swap_fix_backup is '20261227120000_yugioh_swapped_cards.sql 改動前的整列備份，網站不讀；確定不用退回後可刪。';
  alter table public.yugioh_swap_fix_backup enable row level security;
  revoke all on public.yugioh_swap_fix_backup from public, anon, authenticated;
  insert into public.yugioh_swap_fix_backup
    select 'tcg_printings', p.id::text, to_jsonb(p) from public.tcg_printings p where p.card_id in (c_theo, c_acro) or p.id = 63965
    union all select 'tcg_cards', c.id, to_jsonb(c) from public.tcg_cards c where c.id in (c_theo, c_acro)
    union all select 'tcg_canonical_cards', k.id, to_jsonb(k) from public.tcg_canonical_cards k where k.id in (c_theo, c_acro)
    union all select 'card_images', i.id::text, to_jsonb(i) from public.card_images i where i.card_id in (c_theo, c_acro);
  create temp table fix_counts (t text, n bigint) on commit drop;
  for r in select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name ~ '^(tcg_|card_images$|price_)' loop
    execute format('insert into fix_counts select %L, count(*) from public.%I', r.table_name, r.table_name);
  end loop;

  -- 4. 改
  delete from public.tcg_printings where id in (13000, 45395, 63965);
  get diagnostics v_rows = row_count;
  if v_rows <> 3 then raise exception '刪到 % 筆，應為 3', v_rows; end if;
  update public.tcg_printings p set card_id = f.to_card, updated_at = now() from fix_expect f where p.id = f.id and f.region = 'JP';
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '日版印刷改到 % 筆，應為 2', v_rows; end if;
  update public.tcg_cards c set updated_at = now(),
      name_ja = f.correct, aliases = array_replace(array_remove(c.aliases, f.stale), f.wrong, f.correct), search_text = replace(c.search_text, f.wrong, f.correct)
    from (values (c_theo, '神芸学都アルトメギア', '無垢なる予幻視', 'Artmage'), (c_acro, '無垢なる予幻視', '神芸学都アルトメギア', null)) f(id, wrong, correct, stale) where c.id = f.id;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '卡片改到 % 列，應為 2', v_rows; end if;
  -- 作品列的觸發器只補空的，不會蓋掉舊名字，所以照卡片重寫
  update public.tcg_canonical_cards k set name_ja = c.name_ja, name_en = c.name_en, updated_at = now(),
      aliases = (select array_agg(distinct v order by v) from unnest(c.aliases || array_remove(array[c.name_zh, c.name_ja, c.name_en, c.name_ko], null)) v where v <> '')
    from public.tcg_cards c where k.id = c.id and c.id in (c_theo, c_acro);
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '作品列改到 % 列，應為 2', v_rows; end if;
  -- 圖檔是代碼對調前存的：74733322.jpg 是 Artmage Academic Arcane Arts Acropolis，48739627.jpg 是 Theorealize。只換網址，不動檔案
  update public.card_images i set image_url = c_url || case i.card_id when c_theo then '48739627.jpg' else '74733322.jpg' end where i.card_id in (c_theo, c_acro);
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '卡圖改到 % 列，應為 2', v_rows; end if;
  update public.tcg_printings p set image_url = c_url || case p.card_id when c_theo then '48739627.jpg' else '74733322.jpg' end
    where p.source = 'ygoprodeck' and p.card_id in (c_theo, c_acro) and p.image_url like c_url || '%';

  -- 5. 筆數：只有 tcg_printings 少 3 筆，其他表一筆都不能變
  for r in select t, n from fix_counts loop
    execute format('select count(*) from public.%I', r.t) into v_n;
    if v_n <> r.n - 3 * (r.t = 'tcg_printings')::int then raise exception '% 筆數由 % 變成 %，整份取消', r.t, r.n, v_n; end if;
  end loop;
end $$;
commit;
