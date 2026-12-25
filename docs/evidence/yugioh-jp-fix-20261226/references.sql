with ids as (
  select array['yugioh-ygoprodeck-74733322','yugioh-ygoprodeck-48739627','yugioh-ygoprodeck-48152161','yugioh-ygoprodeck-64998567','yugioh-ygoprodeck-101402101','yugioh-ygoprodeck-52245126'] as cards,
         array[13000,45395,63965,64911,64912,64035,63223,63224,49781,49857]::bigint[] as printings
), cols as (
  -- rows 是空的：那張表太大，JSON 欄位沒有掃。唯讀：列出這個資料庫裡每一個能指到卡片或印刷的欄位，各有幾列用到上面的 ID。兩個庫都跑，用法見 README。
  select c.table_name, c.column_name, c.data_type, c.udt_name, c.data_type = 'jsonb' and k.reltuples >= 20000 as skipped
  from information_schema.columns c
  join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
  join pg_class k on k.oid = format('%I.%I', c.table_schema, c.table_name)::regclass
  where c.table_schema = 'public' and (
    c.column_name ~ '(card_ids?|canonical_id|printing_ids?|target_key|card_identity|comparison_key)$'
    or (c.table_name in ('tcg_cards', 'tcg_printings', 'tcg_canonical_cards') and c.column_name = 'id')
    or (c.data_type = 'jsonb' and c.table_name !~ '^tcg_'))
)
select table_name, column_name,
  case when not skipped then substring(query_to_xml(format('select count(*) as n from public.%I where %s', table_name, case
    when data_type = 'jsonb' then format('%I::text ~ %L', column_name, '(' || array_to_string(cards, '|') || ')\M|[Pp]rinting[A-Za-z_]*": *"?(' || array_to_string(printings, '|') || ')\M')
    when column_name ~ '(target_key|card_identity|comparison_key)$' then format('%I::text ~ %L', column_name, '(' || array_to_string(cards, '|') || ')\M')
    when udt_name = '_text' then format('%I && %L::text[]', column_name, cards || printings::text[])
    when udt_name in ('_int8', '_int4') then format('%I::bigint[] && %L::bigint[]', column_name, printings)
    when data_type in ('bigint', 'integer') then format('%I = any(%L::bigint[])', column_name, printings)
    else format('%I = any(%L::text[])', column_name, cards || printings::text[]) end), false, true, '')::text from '<n>([0-9]+)</n>')::int end as rows
from cols, ids
order by rows desc nulls first, table_name, column_name;
