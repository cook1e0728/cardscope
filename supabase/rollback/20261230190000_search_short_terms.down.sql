-- 復原 20261230190000_search_short_terms.sql（主庫與第二庫共用，第二庫加 --db ip2）。可重複執行。

begin;
set local lock_timeout = '3s';

do $mig$
declare
  f constant regprocedure := 'public.search_cards_ranked(text[],text[],integer,text,integer,text[])'::regprocedure;
  d text := pg_get_functiondef(f);
  old_sql constant text := replace($sql$from (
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
  new_sql constant text := replace($sql$from public.tcg_cards k where k.search_text ilike pattern
        and (p_region$sql$, chr(13), '');
begin
  if position(new_sql in d) > 0 then return; end if;
  if (length(d) - length(replace(d, old_sql, ''))) / length(old_sql) <> 1 then
    raise exception 'search_cards_ranked: 找不到要復原的文字備援條件，未修改';
  end if;
  execute replace(d, old_sql, new_sql);
end
$mig$;

alter function public.search_cards_ranked(text[],text[],integer,text,integer,text[]) reset synchronize_seqscans;

commit;

notify pgrst, 'reload schema';
