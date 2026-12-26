-- 七龍珠卡名裡沒解開的 HTML 字元（&#039;、&quot;）改回 ' 和 "（主庫，2026-12-27）。2026-12-26 用公開 API 數過：63 張，只有這兩種。可重複執行。
-- 七龍珠的資料在主庫（providers/supabase-client.mjs 的 SECOND_DB_GAMES 只有遊戲王與 UNION ARENA）。
-- 復原：supabase/rollback/20261227223000_fix_dragonball_html_entities.down.sql，用下面的備份表逐欄還原。
-- 套用：node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261227223000_fix_dragonball_html_entities.sql，避開每小時 :25 與 :38～:43。
-- 確認沒問題、不會再退回之後，可以刪備份表：drop table public.dragonball_html_entities_backup;

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

-- 原文裡本來就有 ' 和 " 的卡，反向取代還原不回來，所以存改前、改後的值，更新時間也存。只有伺服器讀得到。
create table if not exists public.dragonball_html_entities_backup (id text primary key, before jsonb not null, after jsonb);
alter table public.dragonball_html_entities_backup enable row level security;
revoke all on public.dragonball_html_entities_backup from public, anon, authenticated;

-- after 是空的才代表這一列等著改；已經改好的列重跑不會動。改好後又被同步寫回沒解開的字元，就再改一次；
-- 這時只重存套用後被改過的欄位，其他欄位留著第一次存的原文。
insert into public.dragonball_html_entities_backup as b (id, before)
select c.id, jsonb_build_object('name_zh', c.name_zh, 'name_ja', c.name_ja, 'name_en', c.name_en, 'name_ko', c.name_ko, 'aliases', c.aliases, 'search_text', c.search_text, 'updated_at', c.updated_at)
from public.tcg_cards c
where c.game_id = 'dragonball-fw' and concat_ws(' ', c.name_zh, c.name_ja, c.name_en, c.name_ko, c.search_text, array_to_string(c.aliases, ' ')) ~ '&(amp|quot|#039);'
on conflict (id) do update set after = null, before = (
  select jsonb_object_agg(v.key, case when b.after->v.key = v.value then b.before->v.key else v.value end) from jsonb_each(excluded.before) v);

-- 先解 &amp;，重複編碼的（&amp;#039;）才會一次解完。
create or replace function pg_temp.decoded(t text) returns text language sql immutable as $f$ select replace(replace(replace(t, '&amp;', '&'), '&quot;', '"'), '&#039;', '''') $f$;

update public.tcg_cards c set
  name_zh = pg_temp.decoded(c.name_zh), name_ja = pg_temp.decoded(c.name_ja), name_en = pg_temp.decoded(c.name_en), name_ko = pg_temp.decoded(c.name_ko),
  aliases = coalesce((select array_agg(pg_temp.decoded(a.v) order by a.n) from unnest(c.aliases) with ordinality a(v, n)), c.aliases),
  search_text = pg_temp.decoded(c.search_text), updated_at = now()
from public.dragonball_html_entities_backup b
where b.id = c.id and b.after is null;

update public.dragonball_html_entities_backup b
set after = jsonb_build_object('name_zh', c.name_zh, 'name_ja', c.name_ja, 'name_en', c.name_en, 'name_ko', c.name_ko, 'aliases', c.aliases, 'search_text', c.search_text, 'updated_at', c.updated_at)
from public.tcg_cards c where c.id = b.id and b.after is null;

commit;

-- 卡名變了，七龍珠的瀏覽索引會標成過期；馬上重建，不必等 :25。
select public.browse_refresh_keys('dragonball-fw');
