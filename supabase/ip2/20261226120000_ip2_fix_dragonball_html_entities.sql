-- Decode leftover HTML character entities (such as &#039; and &quot;, including
-- double-encoded &amp;#039; / &amp;quot;) on Dragon Ball Super Card Game Fusion World cards.
-- Updates card names, aliases (sync_tcg_canonical_from_card trigger mirrors canonical cards),
-- and search_text (no trigger maintains search_text).

create or replace function pg_temp._decode_html_entities_20261226(p_text text)
 returns text
 language plpgsql
 immutable
as $function$
declare
  v text := p_text;
  v_prev text;
  v_m text[];
  v_code integer;
  v_step integer := 0;
begin
  if v is null or position('&' in v) = 0 then
    return v;
  end if;
  while v_step < 3 loop
    v_prev := v;
    v := replace(v, '&amp;', '&');
    v := replace(v, '&quot;', '"');
    v := replace(v, '&apos;', '''');
    v := replace(v, '&lt;', '<');
    v := replace(v, '&gt;', '>');
    v := replace(v, '&nbsp;', ' ');
    loop
      v_m := regexp_match(v, '&#0*([0-9]{1,7});');
      exit when v_m is null;
      v_code := v_m[1]::integer;
      exit when v_code <= 0 or v_code > 1114111;
      v := regexp_replace(v, '&#0*' || v_m[1] || ';', chr(v_code));
    end loop;
    loop
      v_m := regexp_match(v, '&#x0*([0-9a-fA-F]{1,6});');
      exit when v_m is null;
      v_code := ('x' || lpad(v_m[1], 8, '0'))::bit(32)::integer;
      exit when v_code <= 0 or v_code > 1114111;
      v := regexp_replace(v, '&#x0*' || v_m[1] || ';', chr(v_code), 'i');
    end loop;
    exit when v = v_prev;
    v_step := v_step + 1;
  end loop;
  return v;
end;
$function$;

update public.tcg_cards c
set
  name_zh = pg_temp._decode_html_entities_20261226(c.name_zh),
  name_ja = pg_temp._decode_html_entities_20261226(c.name_ja),
  name_en = pg_temp._decode_html_entities_20261226(c.name_en),
  name_ko = pg_temp._decode_html_entities_20261226(c.name_ko),
  aliases = coalesce(
    (select array_agg(pg_temp._decode_html_entities_20261226(a) order by ord)
     from unnest(c.aliases) with ordinality as u(a, ord)),
    c.aliases
  ),
  search_text = pg_temp._decode_html_entities_20261226(c.search_text),
  updated_at = now()
where c.game_id = 'dragonball-fw'
  and (
    coalesce(c.name_zh, '') ~ '&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);'
    or coalesce(c.name_ja, '') ~ '&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);'
    or coalesce(c.name_en, '') ~ '&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);'
    or coalesce(c.name_ko, '') ~ '&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);'
    or coalesce(c.search_text, '') ~ '&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);'
    or exists (
      select 1 from unnest(coalesce(c.aliases, '{}'::text[])) as a
      where a ~ '&(amp|quot|apos|lt|gt|nbsp|#\d+|#x[0-9a-fA-F]+);'
    )
  );
