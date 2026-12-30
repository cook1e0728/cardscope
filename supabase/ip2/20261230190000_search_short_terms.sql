-- 搜尋一、兩個字、又沒有卡名符合時（例如在主庫找「青眼」），文字備援改成直接掃表。回傳內容與順序不變。可重複執行。
-- 兩庫各套一次，內容相同（supabase/migrations 與 supabase/ip2 各一份）。
-- 只改六參數版的這一段；四參數版只在六參數版不存在時才用，沒有改。
-- 復原：supabase/rollback/20261230190000_search_short_terms.down.sql
-- 量測、內容比對與上線順序：docs/evidence/db-efficiency-5-20261230/README.md
-- 套用：node --env-file=.env.local scripts/run-sql.mjs supabase/ip2/20261230190000_search_short_terms.sql --db ip2，避開每小時 :24～:27、:38～:43 與 23:37～00:30。

begin;
set local lock_timeout = '3s';

do $mig$
declare
  f constant regprocedure := 'public.search_cards_ranked(text[],text[],integer,text,integer,text[])'::regprocedure;
  d text := pg_get_functiondef(f);
  old_sql constant text := replace($sql$from public.tcg_cards k where k.search_text ilike pattern
        and (p_region$sql$, chr(13), '');
  new_sql constant text := replace($sql$from (
        -- 一、兩個字的樣式沒有 trigram 可用，走索引要讀完整個 GIN 再逐張複核；`|| ''` 讓它直接掃表。
        -- `ctid >= '(0,0)'`：表超過記憶體的四分之一（7,168 頁，現在 7,003）時，一般掃表每次都會從磁碟重讀；這樣寫才會留在記憶體。
        -- 假名、漢字、韓文、數字沒有大小寫，用 like 結果和 ilike 相同，快約 4 倍。
        select t.id from public.tcg_cards t where pattern !~ '^%[^%_\\]{1,2}%$' and t.search_text ilike pattern
        union all
        select t.id from public.tcg_cards t where pattern ~ '^%[0-9\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]{1,2}%$' and t.ctid >= '(0,0)' and (t.search_text || '') like pattern
        union all
        select t.id from public.tcg_cards t where pattern ~ '^%[^%_\\]{1,2}%$' and pattern !~ '^%[0-9\u3040-\u30ff\u3400-\u9fff\uac00-\ud7a3]{1,2}%$' and t.ctid >= '(0,0)' and (t.search_text || '') ilike pattern
      ) k
        where (p_region$sql$, chr(13), '');
begin
  if position(new_sql in d) > 0 then return; end if;
  if (length(d) - length(replace(d, old_sql, ''))) / length(old_sql) <> 1 then
    raise exception 'search_cards_ranked: 找不到唯一的文字備援條件，未修改';
  end if;
  execute replace(d, old_sql, new_sql);
end
$mig$;

-- 沒有卡名符合時只取表裡最前面的 100 張。整張表掃描可能從中間開始，關掉才會每次都是同一批。
alter function public.search_cards_ranked(text[],text[],integer,text,integer,text[]) set synchronize_seqscans = off;

commit;

notify pgrst, 'reload schema';
