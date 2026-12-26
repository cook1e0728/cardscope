// 本機 PGlite 上的小型 PostgREST 替身：只支援同步與卡片頁用到的寫法，遇到沒看過的就丟錯，不默默略過。
const literal = value => `'${String(value).replace(/'/g, "''")}'`;
const name = value => { if (!/^\w+$/.test(value)) throw new Error(`REST_NAME:${value}`); return `"${value}"`; };
const inList = text => [...text.matchAll(/"((?:[^"\\]|\\.)*)"|([^,()]+)/g)].map(m => literal(m[1] === undefined ? m[2] : m[1].replace(/\\(.)/g, '$1')));

function where(column, filter) {
  const [, not, op, value] = filter.match(/^(not\.)?(\w+)\.([\s\S]*)$/) || [], compare = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' }[op];
  const sql = compare ? `${name(column)} ${compare} ${literal(value)}` : op === 'is' && value === 'null' ? `${name(column)} is null` : op === 'like' ? `${name(column)} like ${literal(value.replaceAll('*', '%'))}` : op === 'in' ? `${name(column)}::text in (${inList(value).join(',') || 'null'})` : null;
  if (!sql) throw new Error(`REST_FILTER:${column}=${filter}`);
  return not ? `not (${sql})` : sql;
}

export function pgliteRest(pg) {
  return async (path, { method = 'GET', headers = {}, body } = {}) => {
    const url = new URL(path, 'http://rest'), table = url.pathname.slice(1), params = url.searchParams, data = body ? JSON.parse(body) : null;
    if (table.startsWith('rpc/')) {
      const args = Object.entries(data || {}).map(([key, value]) => `${name(key)} => ${value === null ? 'null' : Array.isArray(value) ? `array[${value.map(literal).join(',')}]::text[]` : typeof value === 'object' ? `${literal(JSON.stringify(value))}::jsonb` : literal(value)}`);
      const result = await pg.query(`select * from public.${name(table.slice(4))}(${args.join(', ')})`), single = result.fields.length === 1 && result.fields[0].name === table.slice(4);
      return single ? result.rows[0]?.[table.slice(4)] ?? null : result.rows;
    }
    const filters = [...params].filter(([key]) => !['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)).map(([key, value]) => where(key, value)), when = filters.length ? ` where ${filters.join(' and ')}` : '';
    if (method === 'GET') {
      const columns = (params.get('select') || '*').split(',').map(item => { if (item === '*') return '*'; const [alias, column] = item.includes(':') ? item.split(':') : [item, item]; return `${name(column)} as ${name(alias)}`; });
      const order = (params.get('order') || '').split(',').filter(Boolean).map(item => { const [column, ...rest] = item.split('.'); return `${name(column)} ${rest.includes('desc') ? 'desc' : 'asc'}${rest.includes('nullslast') ? ' nulls last' : ''}`; });
      const rows = await pg.query(`select to_jsonb(t) v from (select ${columns.join(', ')} from public.${name(table)}${when}${order.length ? ` order by ${order.join(', ')}` : ''} limit ${Number(params.get('limit')) || 1000} offset ${Number(params.get('offset')) || 0}) t`);
      return rows.rows.map(row => row.v);
    }
    const first = Array.isArray(data) ? data[0] : data, keys = Object.keys(first || {}), columns = keys.map(name).join(', ');
    if (method === 'PATCH') { await pg.query(`update public.${name(table)} t set ${keys.map(key => `${name(key)} = n.${name(key)}`).join(', ')} from jsonb_populate_record(null::public.${name(table)}, $1) n${when.replace(/"(\w+)"/g, 't."$1"')}`, [JSON.stringify(data)]); return null; }
    if (method !== 'POST') throw new Error(`REST_METHOD:${method}`);
    const conflict = (params.get('on_conflict') || '').split(',').filter(Boolean).map(name), merge = /merge-duplicates/.test(headers.Prefer || '');
    await pg.query(`insert into public.${name(table)} (${columns}) select ${columns} from jsonb_populate_recordset(null::public.${name(table)}, $1)${conflict.length ? ` on conflict (${conflict.join(', ')}) do ${merge ? `update set ${keys.map(key => `${name(key)} = excluded.${name(key)}`).join(', ')}` : 'nothing'}` : ''}`, [JSON.stringify(data)]);
    return null;
  };
}
