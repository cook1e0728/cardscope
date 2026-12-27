-- 復原 supabase/ip2/20261227120000_yugioh_swapped_cards.sql，只用在第二庫（--db ip2）。
-- 用它存下的整列備份還原：刪掉的三筆美版印刷用原編號放回，其他列只還原那份檔案改過的欄位。還原後刪掉備份表；重跑不會再寫。
begin;
set local lock_timeout = '3s';
do $$
declare v_n integer; v_rows integer;
begin
  if to_regclass('public.card_other_versions') is not null then raise exception '這份只給第二庫 cardscope-ip2 用（要加 --db ip2）'; end if;
  if to_regclass('public.yugioh_swap_fix_backup') is null then raise notice '沒有備份表：沒有套用過，或已經退回'; return; end if;
  lock table public.tcg_cards, public.tcg_printings, public.tcg_canonical_cards, public.card_images in share row exclusive mode;
  if (select count(*) from public.yugioh_swap_fix_backup where (table_name, row_id) in (('tcg_printings', '13000'), ('tcg_printings', '45395'), ('tcg_printings', '63965'))) <> 3
    or exists (select 1 from public.tcg_printings where id in (13000, 45395, 63965)) then
    raise exception '備份或現況和預期不同，沒有改任何資料';
  end if;
  select count(*) into v_n from public.tcg_printings;

  update public.tcg_printings p set card_id = b.data->>'card_id', image_url = b.data->>'image_url', image_rehost_required = (b.data->>'image_rehost_required')::boolean, updated_at = (b.data->>'updated_at')::timestamptz
    from public.yugioh_swap_fix_backup b where b.table_name = 'tcg_printings' and b.row_id = p.id::text;
  get diagnostics v_rows = row_count;
  if v_rows <> 4 then raise exception '還原到 % 筆印刷，應為 4，整份取消', v_rows; end if;
  insert into public.tcg_printings overriding system value
    select (jsonb_populate_record(null::public.tcg_printings, b.data)).* from public.yugioh_swap_fix_backup b
    where b.table_name = 'tcg_printings' and b.row_id in ('13000', '45395', '63965');
  update public.tcg_cards c set name_ja = o.name_ja, aliases = o.aliases, search_text = o.search_text, updated_at = o.updated_at
    from public.yugioh_swap_fix_backup b, jsonb_populate_record(null::public.tcg_cards, b.data) o where b.table_name = 'tcg_cards' and c.id = b.row_id;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '卡片改到 % 列，應為 2，整份取消', v_rows; end if;
  update public.tcg_canonical_cards k set name_ja = o.name_ja, name_en = o.name_en, aliases = o.aliases, updated_at = o.updated_at
    from public.yugioh_swap_fix_backup b, jsonb_populate_record(null::public.tcg_canonical_cards, b.data) o where b.table_name = 'tcg_canonical_cards' and k.id = b.row_id;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '作品列改到 % 列，應為 2，整份取消', v_rows; end if;
  update public.card_images i set image_url = b.data->>'image_url'
    from public.yugioh_swap_fix_backup b where b.table_name = 'card_images' and i.id::text = b.row_id;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '卡圖改到 % 列，應為 2，整份取消', v_rows; end if;
  -- 套用後才新增的美版印刷也跟著卡片的圖換回去
  update public.tcg_printings p set image_url = i.image_url from public.card_images i
    where i.card_id = p.card_id and i.id::text in (select row_id from public.yugioh_swap_fix_backup where table_name = 'card_images')
      and p.source = 'ygoprodeck' and p.image_url is not null and p.id::text not in (select row_id from public.yugioh_swap_fix_backup where table_name = 'tcg_printings');

  select count(*) into v_rows from public.tcg_printings;
  if v_rows <> v_n + 3 then raise exception '印刷筆數由 % 變成 %，應該多 3 筆，整份取消', v_n, v_rows; end if;
  drop table public.yugioh_swap_fix_backup;
end $$;
commit;
