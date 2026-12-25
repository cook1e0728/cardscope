-- 遊戲王兩張卡的日版印刷與日文名互相掛錯，換回來。只給第二庫 cardscope-ip2（kcqtmmurmggitbivonll）。
-- 套用：node scripts/run-sql.mjs supabase/ip2/20261227120000_yugioh_swapped_cards.sql --db ip2
-- 復原：supabase/rollback/20261227120000_ip2_yugioh_swapped_cards.down.sql
--
-- 原因：11-05 收日版時，YGOPRODeck 的 74733322 是 Artmage Academic Arcane Arts Acropolis、48739627 是 Theorealize；
-- 後來它把兩個代碼對調，每日同步照代碼更新英文卡名，已經掛上去的日版印刷與日文名沒有跟著換。
-- 官方資料庫：cid 21465 是 神芸学都アルトメギア（DUAD-JP054），cid 21466 是 無垢なる予幻視（DUAD-JP055）。
--
-- 印刷 ID 不變：63223 仍是 DUAD-JP054、63224 仍是 DUAD-JP055，只換 card_id。收藏只存卡片 ID，不會被改到別張卡。
begin;
set local lock_timeout = '3s';
do $$
declare v_done integer; v_ready integer; v_rows integer;
begin
  if to_regclass('public.card_other_versions') is not null then raise exception '這份只給第二庫 cardscope-ip2 用（要加 --db ip2）'; end if;

  create temp table fix_printing on commit drop as select * from (values
    ('jp:21465:1', 'DUAD-JP054', 'yugioh-ygoprodeck-74733322', 'yugioh-ygoprodeck-48739627'),
    ('jp:21466:1', 'DUAD-JP055', 'yugioh-ygoprodeck-48739627', 'yugioh-ygoprodeck-74733322')) v(provider_id, number, from_card, to_card);
  create temp table fix_name on commit drop as select * from (values
    ('yugioh-ygoprodeck-74733322', '神芸学都アルトメギア', '無垢なる予幻視'),
    ('yugioh-ygoprodeck-48739627', '無垢なる予幻視', '神芸学都アルトメギア')) v(card_id, wrong, correct);

  -- 已經是要的樣子就不再寫；和預期不符（有人改過、少一張）就整份不做
  select count(*) filter (where p.card_id = f.to_card), count(*) filter (where p.card_id = f.from_card) into v_done, v_ready
    from fix_printing f join public.tcg_printings p on p.source = 'yugioh-neuron' and p.provider_id = f.provider_id and p.local_card_number = f.number;
  select v_done + count(*) filter (where c.name_ja = f.correct), v_ready + count(*) filter (where c.name_ja = f.wrong) into v_done, v_ready
    from fix_name f join public.tcg_cards c on c.id = f.card_id;
  if v_done = 4 then raise notice '已經改過，沒有寫入'; return; end if;
  if v_ready <> 4 then raise exception '現況和預期不同（符合 % 項，應為 4），沒有改任何資料', v_ready; end if;

  update public.tcg_printings p set card_id = f.to_card, updated_at = now()
    from fix_printing f where p.source = 'yugioh-neuron' and p.provider_id = f.provider_id and p.card_id = f.from_card;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '日版印刷改到 % 筆，應為 2', v_rows; end if;
  update public.tcg_cards c set name_ja = f.correct, aliases = array_replace(c.aliases, f.wrong, f.correct), search_text = replace(c.search_text, f.wrong, f.correct), updated_at = now()
    from fix_name f where c.id = f.card_id and c.name_ja = f.wrong;
  get diagnostics v_rows = row_count;
  if v_rows <> 2 then raise exception '日文名改到 % 筆，應為 2', v_rows; end if;
  -- 作品列的觸發器只補空的，不會蓋掉舊名字
  update public.tcg_canonical_cards k set name_ja = f.correct, aliases = array_remove(k.aliases, f.wrong), updated_at = now()
    from fix_name f where k.id = f.card_id and k.name_ja = f.wrong;
end $$;
commit;
