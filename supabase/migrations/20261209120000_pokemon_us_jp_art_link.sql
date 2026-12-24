-- CardScope: link US Pokemon illustration-rare cards (AR/SAR) to their Japanese canonical by
-- same rarity class + same normalized illustrator + same Pokemon (ADR 0062).
-- Up to 100 rows per call, dry run, replay changes nothing, audit in private.catalog_jp_tw_link_audit.

alter table private.catalog_jp_tw_link_audit drop constraint if exists catalog_jp_tw_link_audit_rule_check;
alter table private.catalog_jp_tw_link_audit add constraint catalog_jp_tw_link_audit_rule_check
  check (rule in ('adr-0015', 'adr-0024', 'adr-0062'));

-- ADR 0062 illustrator key: NFKC, lower case, keep only a-z0-9, kana and CJK.
create or replace function private.illustrator_key(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(
    lower(normalize(coalesce(p_value, ''), NFKC)),
    E'[^a-z0-9\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff]',
    '',
    'g'
  )
$$;

-- p_plan: { "version": 1, "rule": "adr-0062", "rows": [ { "usCardId": "...", "jpCardId": "...", "canonicalId": "...", "illustrator": "...", "artistSource": "..." } ] }
create or replace function private.link_pokemon_us_jp_art(
  p_plan jsonb,
  p_actor text,
  p_dry_run boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
set lock_timeout = '5s'
set statement_timeout = '60s'
as $$
declare
  v_rows jsonb := p_plan->'rows';
  v_digest text := md5(p_plan::text);
  v_count integer;
  v_ids text[];
  v_bad text;
  v_links integer;
  v_before jsonb;
  v_after jsonb;
  v_result jsonb;
begin
  if p_actor is null or btrim(p_actor) = '' then
    raise exception 'US-JP art link requires an actor';
  end if;
  if (p_plan->>'version') is distinct from '1' or (p_plan->>'rule') is distinct from 'adr-0062' or jsonb_typeof(v_rows) <> 'array' then
    raise exception 'US-JP art link plan must be version 1, rule adr-0062, with a rows array';
  end if;
  v_count := jsonb_array_length(v_rows);
  if v_count < 1 or v_count > 100 then
    raise exception 'US-JP art link takes 1 to 100 rows, got %', v_count;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cardscope:pokemon-us-jp-art-link', 0));

  create temporary table us_jp_art_link_plan on commit drop as
  select
    r->>'usCardId' us_id,
    r->>'jpCardId' jp_id,
    r->>'canonicalId' canonical_id,
    nullif(btrim(r->>'illustrator'), '') illustrator,
    nullif(btrim(r->>'artistSource'), '') artist_source
  from jsonb_array_elements(v_rows) r;

  if (select count(distinct us_id) from us_jp_art_link_plan) <> v_count
     or (select count(distinct canonical_id) from us_jp_art_link_plan) <> v_count then
    raise exception 'US-JP art link plan repeats a card or canonical';
  end if;

  select string_agg(coalesce(x.us_id, '?') || ':' || x.reason, ', ') into v_bad
  from (
    select pl.us_id,
      case
        when u.id is null or j.id is null then 'missing'
        when u.game_id <> 'pokemon' or j.game_id <> 'pokemon'
             or u.source is distinct from 'pokemontcg'
             or not exists (select 1 from public.tcg_printings up where up.card_id = u.id and up.region = 'US')
             or exists (select 1 from public.tcg_printings up where up.card_id = u.id and up.region is distinct from 'US') then 'us-source'
        when not exists (select 1 from public.tcg_printings jp where jp.card_id = j.id and jp.region = 'JP') then 'jp-printing'
        when pl.canonical_id is distinct from j.canonical_id then 'canonical-mismatch'
        when coalesce(u.metadata->>'normalizedRarityCode', '') not in ('AR', 'SAR')
             or not exists (
               select 1 from public.tcg_printings jp
               where jp.card_id = j.id and jp.region = 'JP'
                 and jp.rarity_code = u.metadata->>'normalizedRarityCode'
             ) then 'rarity'
        when private.illustrator_key(pl.illustrator) = '' then 'illustrator-missing'
        when private.illustrator_key(j.metadata->'art'->>'illustrator') <> ''
             and private.illustrator_key(j.metadata->'art'->>'illustrator') is distinct from private.illustrator_key(pl.illustrator) then 'illustrator-mismatch'
        when u.canonical_id = pl.canonical_id then null
        when u.canonical_id is distinct from u.id then 'us-already-linked'
        when exists (select 1 from public.tcg_cards o where o.canonical_id = u.id and o.id <> u.id) then 'us-canonical-shared'
      end reason
    from us_jp_art_link_plan pl
    left join public.tcg_cards u on u.id = pl.us_id
    left join public.tcg_cards j on j.id = pl.jp_id
  ) x
  where x.reason is not null;
  if v_bad is not null then
    raise exception 'US-JP art link rejected rows: %', v_bad;
  end if;

  select array_agg(us_id order by us_id) into v_ids from us_jp_art_link_plan;
  select count(*) filter (where u.canonical_id is distinct from pl.canonical_id) into v_links
  from us_jp_art_link_plan pl join public.tcg_cards u on u.id = pl.us_id;

  v_before := (select jsonb_agg(jsonb_build_object('id', u.id, 'canonical_id', u.canonical_id) order by u.id)
    from public.tcg_cards u where u.id = any(v_ids));

  begin
    update public.tcg_cards u
    set canonical_id = pl.canonical_id,
      metadata = coalesce(u.metadata, '{}'::jsonb) || jsonb_build_object(
        'linkedCardId', pl.jp_id,
        'linkBasis', 'same-art-illustrator',
        'linkRule', 'adr-0062',
        'art', (case when jsonb_typeof(u.metadata->'art') = 'object' then u.metadata->'art' else '{}'::jsonb end)
          || jsonb_build_object('illustrator', pl.illustrator, 'illustratorSource', pl.artist_source)
      ),
      updated_at = now()
    from us_jp_art_link_plan pl
    where u.id = pl.us_id and u.canonical_id is distinct from pl.canonical_id;

    v_after := (select jsonb_agg(jsonb_build_object('id', u.id, 'canonical_id', u.canonical_id) order by u.id)
      from public.tcg_cards u where u.id = any(v_ids));

    if exists (select 1 from us_jp_art_link_plan pl join public.tcg_cards u on u.id = pl.us_id where u.canonical_id is distinct from pl.canonical_id) then
      raise exception 'US-JP art link did not reach the planned state';
    end if;

    insert into private.catalog_jp_tw_link_audit (game_id, rule, actor, plan_digest, replay, row_count, card_ids, plan, before_snapshot, after_snapshot)
    values ('pokemon', 'adr-0062', p_actor, v_digest, v_links = 0, v_count, v_ids, p_plan, v_before, v_after);

    v_result := jsonb_build_object('dryRun', p_dry_run, 'planDigest', v_digest, 'replay', v_links = 0, 'rows', v_count, 'links', v_links);
    if p_dry_run then
      raise exception using errcode = 'CU062', message = 'US-JP art link dry run rolled back';
    end if;
  exception when sqlstate 'CU062' then
    null;
  end;
  drop table if exists us_jp_art_link_plan;
  return v_result;
end;
$$;

revoke all on function private.link_pokemon_us_jp_art(jsonb, text, boolean) from public, anon, authenticated;
grant execute on function private.link_pokemon_us_jp_art(jsonb, text, boolean) to service_role;
revoke all on function private.illustrator_key(text) from public, anon, authenticated;

comment on function private.link_pokemon_us_jp_art(jsonb, text, boolean) is
  'Link US Pokemon illustration-rare cards (AR/SAR) to their Japanese canonical by rarity class, illustrator and Pokemon identity (ADR 0062); p_dry_run rolls back.';
