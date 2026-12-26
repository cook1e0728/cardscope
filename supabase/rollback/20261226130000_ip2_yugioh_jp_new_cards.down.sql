-- 退回 scripts/import-yugioh-jp-new-cards.mjs 建的日版卡。只用在第二庫：node scripts/run-sql.mjs <這個檔> --db ip2
-- 只刪 id 是 yugioh-neuron- 開頭、還沒合到美版、也沒人用到的卡。只要有一張已經合到美版、被收藏、有價格或玩家回報，就整份不做，由人決定。
-- 刪掉的卡可以用同一個匯入程式建回來，卡片 id 相同。重跑無害。
begin;
set local lock_timeout = '3s';
do $$
declare v_n integer; v_cards integer; v_rows integer; r record;
begin
  if to_regclass('public.card_other_versions') is not null then raise exception '這份只給第二庫 cardscope-ip2 用（要加 --db ip2）'; end if;
  lock table public.tcg_cards, public.tcg_printings, public.tcg_canonical_cards, public.card_images in share row exclusive mode;
  select count(*) into v_cards from public.tcg_cards where id like 'yugioh-neuron-%';
  select count(*) into v_n from public.tcg_cards c where c.id like 'yugioh-neuron-%'
    and (c.source <> 'yugioh-neuron' or exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.source <> 'yugioh-neuron') or exists (select 1 from public.card_images i where i.card_id = c.id));
  if v_n > 0 then raise exception '有 % 張已經合到美版，刪掉會連美版一起不見，沒有改任何資料', v_n; end if;
  -- 卡片、印刷、瀏覽鍵和每次收錄以外，任何表的 *card_id 或 JSON 欄位（例如收藏）用到這些卡就停
  for r in select c.table_name, c.column_name from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      where c.table_schema = 'public' and ((c.column_name ~ 'card_ids?$' and c.table_name not in ('tcg_printings', 'card_images', 'yugioh_jp_releases')) or (c.data_type = 'jsonb' and c.table_name !~ '^(tcg_|yugioh_swap_fix_backup$)')) loop
    execute format('select count(*) from public.%I where %I::text ~ %L', r.table_name, r.column_name, '\myugioh-neuron-[0-9]') into v_n;
    if v_n > 0 then raise exception '%.% 有 % 列用到這些卡，沒有改任何資料', r.table_name, r.column_name, v_n; end if;
  end loop;
  -- 每次收錄表（可能還沒建）照官方編號存，卡刪掉後那幾筆也要拿掉；重跑收錄匯入就會回來
  if to_regclass('public.yugioh_jp_releases') is not null then delete from public.yugioh_jp_releases where card_id like 'yugioh-neuron-%'; end if;
  delete from public.tcg_printings where card_id like 'yugioh-neuron-%';
  delete from public.tcg_cards where id like 'yugioh-neuron-%';
  get diagnostics v_rows = row_count;
  if v_rows <> v_cards then raise exception '刪到 % 張，應為 %', v_rows, v_cards; end if;
  delete from public.tcg_canonical_cards where id like 'yugioh-neuron-%';
  raise notice '刪掉 % 張', v_rows;
end $$;
commit;
