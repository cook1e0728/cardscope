-- 復原 supabase/migrations/20261227223000_fix_dragonball_html_entities.sql：從備份表逐欄還原成改前的原文，更新時間也還原。可重複執行。
-- 上線後又被改過的欄位（例如後來補的中文名）和它的更新時間不動。備份表留著，確認後再手動刪。
-- 套用：不加 --db，避開每小時 :25 與 :38～:43。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

update public.tcg_cards c set
  name_zh = case when c.name_zh is not distinct from b.after->>'name_zh' then b.before->>'name_zh' else c.name_zh end,
  name_ja = case when c.name_ja is not distinct from b.after->>'name_ja' then b.before->>'name_ja' else c.name_ja end,
  name_en = case when c.name_en is not distinct from b.after->>'name_en' then b.before->>'name_en' else c.name_en end,
  name_ko = case when c.name_ko is not distinct from b.after->>'name_ko' then b.before->>'name_ko' else c.name_ko end,
  aliases = case when to_jsonb(c.aliases) = b.after->'aliases' then array(select x.v from jsonb_array_elements_text(b.before->'aliases') with ordinality x(v, n) order by x.n) else c.aliases end,
  search_text = case when c.search_text is not distinct from b.after->>'search_text' then b.before->>'search_text' else c.search_text end,
  updated_at = case when c.updated_at = (b.after->>'updated_at')::timestamptz then (b.before->>'updated_at')::timestamptz else c.updated_at end
from public.dragonball_html_entities_backup b
where b.id = c.id and b.after is not null;

commit;

select public.browse_refresh_keys('dragonball-fw');
