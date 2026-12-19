-- 搜尋排序（2026-12-20）：原本「名稱開頭相符」一律排第 1 階，於是搜「魯夫」時事件卡「魯夫，你還能戰鬥嗎？當然!!!」
-- 排在角色卡「蒙其・D・魯夫」前面。改成：名稱「結尾」相符（姓・名的名，如 蒙其d魯夫）也算第 1 階；
-- 開頭相符但名稱比關鍵字長超過 4 字（多半是句子型事件卡）降為第 2 階「包含」。
-- 正式庫實際在用的是 6 參數版（20261121 的 7 參數版沒有套用），直接改正式庫的定義，只換這一段比對條件。
do $mig$
declare
  d text;
  old_expr constant text := 'when left(f.name, length(nd.needle)) = nd.needle then 1';
  new_expr constant text := 'when right(f.name, length(nd.needle)) = nd.needle or (left(f.name, length(nd.needle)) = nd.needle and length(f.name) <= length(nd.needle) + 4) then 1';
begin
  d := pg_get_functiondef('public.search_cards_ranked(text[],text[],integer,text,integer,text[])'::regprocedure);
  if position(new_expr in d) > 0 then return; end if;
  if (length(d) - length(replace(d, old_expr, ''))) / length(old_expr) <> 1 then
    raise exception 'search_cards_ranked: 找不到唯一的開頭比對條件，未修改';
  end if;
  execute replace(d, old_expr, new_expr);
end
$mig$;

notify pgrst, 'reload schema';
