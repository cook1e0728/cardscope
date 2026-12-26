-- Rollback for 20261226120000_ip2_fix_dragonball_html_entities.sql:
-- Re-encodes ' -> &#039; and " -> &quot; only on the 63 Dragon Ball FW cards
-- observed with leftover entities before the fix.

create or replace function pg_temp._encode_html_entities_20261226(p_text text)
 returns text
 language sql
 immutable
as $function$
  select case
    when p_text is null then null
    else replace(replace(p_text, '"', '&quot;'), '''', '&#039;')
  end;
$function$;

update public.tcg_cards c
set
  name_ja = pg_temp._encode_html_entities_20261226(c.name_ja),
  name_en = pg_temp._encode_html_entities_20261226(c.name_en),
  aliases = coalesce(
    (select array_agg(pg_temp._encode_html_entities_20261226(a) order by ord)
     from unnest(c.aliases) with ordinality as u(a, ord)),
    c.aliases
  ),
  search_text = pg_temp._encode_html_entities_20261226(c.search_text),
  updated_at = now()
where c.game_id = 'dragonball-fw'
  and c.id = any(array[
    'dragonball-fw-fb01-102',
    'dragonball-fw-fb01-134',
    'dragonball-fw-fb01-134-p1',
    'dragonball-fw-fb03-023',
    'dragonball-fw-fb03-023-p1',
    'dragonball-fw-fb03-023-p2',
    'dragonball-fw-fb03-101',
    'dragonball-fw-fb03-101-p1',
    'dragonball-fw-fb04-100',
    'dragonball-fw-fb04-100-p1',
    'dragonball-fw-fb04-102',
    'dragonball-fw-fb05-070',
    'dragonball-fw-fb05-070-p1',
    'dragonball-fw-fb05-092',
    'dragonball-fw-fb05-092-p1',
    'dragonball-fw-fb06-024',
    'dragonball-fw-fb06-024-p1',
    'dragonball-fw-fb06-024-p2',
    'dragonball-fw-fb06-024-p3',
    'dragonball-fw-fb06-093',
    'dragonball-fw-fb06-093-p1',
    'dragonball-fw-fb06-115',
    'dragonball-fw-fb06-115-p1',
    'dragonball-fw-fb06-115-p2',
    'dragonball-fw-fb06-115-p3',
    'dragonball-fw-fb07-048',
    'dragonball-fw-fb07-072',
    'dragonball-fw-fb07-072-p1',
    'dragonball-fw-fb07-096',
    'dragonball-fw-fb07-096-p1',
    'dragonball-fw-fb08-119',
    'dragonball-fw-fb09-071',
    'dragonball-fw-fb09-071-p1',
    'dragonball-fw-fb09-095',
    'dragonball-fw-fb09-095-p1',
    'dragonball-fw-fb10-022',
    'dragonball-fw-fb10-022-p1',
    'dragonball-fw-fb10-046',
    'dragonball-fw-fb10-046-p1',
    'dragonball-fw-fb10-094',
    'dragonball-fw-fb10-094-p1',
    'dragonball-fw-fb10-118',
    'dragonball-fw-fb10-118-p1',
    'dragonball-fw-fb10-119',
    'dragonball-fw-fb10-119-p1',
    'dragonball-fw-fb10-120',
    'dragonball-fw-fb10-120-p1',
    'dragonball-fw-fb11-114',
    'dragonball-fw-fb11-114-p1',
    'dragonball-fw-fb11-115',
    'dragonball-fw-fb11-115-p1',
    'dragonball-fw-fb11-115-p2',
    'dragonball-fw-fb12-072',
    'dragonball-fw-fb12-092',
    'dragonball-fw-fb12-092-p1',
    'dragonball-fw-fb12-096',
    'dragonball-fw-fb12-096-p1',
    'dragonball-fw-fp-111',
    'dragonball-fw-fs07-11',
    'dragonball-fw-fs09-18',
    'dragonball-fw-fs09-18-p1',
    'dragonball-fw-sb01-014',
    'dragonball-fw-sb01-014-p1'
  ]);
